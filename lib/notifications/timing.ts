import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import type { ReminderLead } from '@/lib/notifications/categories'

/*
 * When a notification may be pushed, and when a show reminder is due. Pure: every answer is computed from the instant, the
 * member's own settings and the show's start, never stored. Quiet hours hold a push, never the in-app history: the entry is
 * in the Notification Center at once and the device is told when quiet hours end. A time-critical notification (urgent)
 * ignores them.
 */

export interface QuietHours {
  enabled: boolean
  /** 'HH:MM', 24-hour, in `timezone`. */
  start: string
  end: string
  timezone: string
}

export const DEFAULT_TIME_ZONE = 'America/New_York'

/** True when the runtime knows the zone. The database only checks the shape of the name. */
export function isValidTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || !zone) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/

/** 'HH:MM' or 'HH:MM:SS' (Postgres `time`) to minutes since midnight, or null. */
export function clockMinutes(value: string): number | null {
  const match = HH_MM.exec(value)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

function localMinutes(at: Date, timeZone: string): number {
  const [hours, minutes] = formatInTimeZone(at, timeZone, 'HH:mm').split(':').map(Number)
  return hours * 60 + minutes
}

/** True when `at` falls inside the member's quiet hours (the span may cross midnight). */
export function isQuiet(at: Date, quiet: QuietHours): boolean {
  if (!quiet.enabled) return false
  const start = clockMinutes(quiet.start)
  const end = clockMinutes(quiet.end)
  if (start === null || end === null || start === end || !isValidTimeZone(quiet.timezone)) return false
  const now = localMinutes(at, quiet.timezone)
  return start < end ? now >= start && now < end : now >= start || now < end
}

/**
 * The first instant at or after `at` when a push may be sent: `at` itself outside quiet hours or when urgent, otherwise the
 * moment they end. Found by stepping, so a daylight-saving change inside the span cannot land it early or a day late.
 */
export function pushableAt(at: Date, quiet: QuietHours, urgent = false): Date {
  if (urgent || !isQuiet(at, quiet)) return at
  const start = clockMinutes(quiet.start)!
  const end = clockMinutes(quiet.end)!
  const now = localMinutes(at, quiet.timezone)
  // The end of the span is a wall-clock time: today's when the span began today and ends later today, or after midnight;
  // tomorrow's when it began this evening and crosses midnight. Resolving it through the zone keeps it exact on a
  // daylight-saving day, when the number of hours between now and then is not the difference of the clock readings.
  const day = formatInTimeZone(at, quiet.timezone, 'yyyy-MM-dd')
  const endsTomorrow = start > end && now >= start
  const clock = `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`
  let candidate = atLocal(endsTomorrow ? addDays(day, 1) : day, clock, quiet.timezone)
  if (!(candidate.getTime() > at.getTime())) candidate = new Date(at.getTime() + 60_000)
  // A wall-clock time that does not exist that day (skipped by a clock change) can land inside the span: step past it.
  for (let steps = 0; steps < 300 && isQuiet(candidate, quiet); steps += 1) candidate = new Date(candidate.getTime() + 5 * 60_000)
  return candidate
}

const addDays = (day: string, days: number) => {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10)
}

/** The instant of a local wall-clock time on a calendar day in a zone. */
export const atLocal = (day: string, clock: string, timeZone: string) => fromZonedTime(`${day}T${clock}:00`, timeZone)

/**
 * When a show reminder is due: "the evening before" is 6:00 PM on the calendar day before the show, "the morning of" is
 * 9:00 AM on the show's day (or two hours before an earlier start), both in the member's zone. Null for no reminders.
 */
export function reminderDue(showStart: Date, lead: ReminderLead, timeZone: string): Date | null {
  if (lead === 'off') return null
  const zone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE
  const day = formatInTimeZone(showStart, zone, 'yyyy-MM-dd')
  if (lead === 'evening_before') return atLocal(addDays(day, -1), '18:00', zone)
  const morning = atLocal(day, '09:00', zone)
  const early = new Date(showStart.getTime() - 2 * 3_600_000)
  return morning < early ? morning : early
}

export type ReminderDecision =
  | { send: true; visibleAt: Date }
  | { send: false; reason: 'off' | 'show_started' | 'too_late' | 'just_decided' | 'not_yet' }

/**
 * Whether to create a show reminder now, and when it becomes visible.
 *
 *  - Not before it is due: the job creates a reminder only inside a look-ahead (`horizonHours`), and the entry stays
 *    invisible until its time, so a later move of the show can withdraw it.
 *  - A reminder whose time has passed is still sent late (the job may have been down) while at least an hour remains,
 *    unless the member answered Going after that time: they just decided, and being told the evening before would be noise.
 */
export function decideReminder(options: {
  now: Date
  showStart: Date
  lead: ReminderLead
  timeZone: string
  rsvpUpdatedAt: Date | null
  horizonHours?: number
}): ReminderDecision {
  const { now, showStart, lead, timeZone, rsvpUpdatedAt, horizonHours = 48 } = options
  const due = reminderDue(showStart, lead, timeZone)
  if (!due) return { send: false, reason: 'off' }
  if (showStart <= now) return { send: false, reason: 'show_started' }
  if (due.getTime() - now.getTime() > horizonHours * 3_600_000) return { send: false, reason: 'not_yet' }
  if (due > now) return { send: true, visibleAt: due }
  if (rsvpUpdatedAt && rsvpUpdatedAt > due) return { send: false, reason: 'just_decided' }
  if (showStart.getTime() - now.getTime() < 3_600_000) return { send: false, reason: 'too_late' }
  return { send: true, visibleAt: now }
}
