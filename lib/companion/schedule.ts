import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { z } from 'zod'
import { SHOW_TIME_ZONE, showDay } from '@/lib/show-calendar'

/*
 * A show's published timetable (FT-0171): doors, sets and other timed entries (public.show_schedule_items). Pure helpers
 * shared by the routes, Concert Day Mode and Festival Mode. Times are read and entered in the show time zone, like every
 * other show time. Nothing here invents a time: a show without entries has no timetable, and an entry without an end has
 * no end.
 */

export const SCHEDULE_KINDS = ['doors', 'set', 'other'] as const
export type ScheduleKind = (typeof SCHEDULE_KINDS)[number]
export const SCHEDULE_KIND_LABELS: Record<ScheduleKind, string> = { doors: 'Doors', set: 'Set', other: 'Other' }

export const SCHEDULE_MAX_ITEMS = 300
export const SCHEDULE_LABEL_MAX = 200
export const SCHEDULE_STAGE_MAX = 80
export const DAY_OF_DETAILS_MAX = 2000

export interface ScheduleItem {
  id: string
  show_id: string
  kind: ScheduleKind
  label: string
  entry_id: string | null
  stage: string | null
  starts_at: string
  ends_at: string | null
}

/** A lineup entry as the timetable editor offers it (public.show_lineup). */
export interface LineupEntry { id: string; slot: number; billed_name: string; billing: string | null }

const time = (value: string) => new Date(value).getTime()

/** Time order; doors first among equal starts, then by stage and name, so every surface lists the same order. */
export function sortSchedule<T extends Pick<ScheduleItem, 'kind' | 'starts_at' | 'stage' | 'label'>>(items: readonly T[]): T[] {
  const kindRank = (kind: ScheduleKind) => (kind === 'doors' ? 0 : 1)
  return [...items].sort((a, b) => time(a.starts_at) - time(b.starts_at) || kindRank(a.kind) - kindRank(b.kind)
    || (a.stage ?? '').localeCompare(b.stage ?? '') || a.label.localeCompare(b.label))
}

/** Stages in the order their first entry starts; empty when nothing names a stage. */
export function stagesOf(items: readonly Pick<ScheduleItem, 'kind' | 'starts_at' | 'stage' | 'label'>[]): string[] {
  const stages: string[] = []
  for (const item of sortSchedule(items)) if (item.stage && !stages.includes(item.stage)) stages.push(item.stage)
  return stages
}

/**
 * When a performance ends: its published end, else the start of the next entry on its stage, else an hour after its start
 * (V2.1.3: shared by the live board and the timeline indicator so every surface agrees on when a set is over).
 */
export function performanceEnd<T extends Pick<ScheduleItem, 'kind' | 'starts_at' | 'ends_at' | 'stage'>>(performances: readonly T[], item: T): number {
  return knownEnd(performances, item) ?? time(item.starts_at) + 3_600_000
}

/**
 * When a performance is known to end: its published end, else the start of the next entry on its stage (a timetable printed with
 * start times only), else null: the last set of a stage with no end is not guessed at, so no countdown is shown for it.
 */
export function knownEnd<T extends Pick<ScheduleItem, 'kind' | 'starts_at' | 'ends_at' | 'stage'>>(performances: readonly T[], item: T): number | null {
  if (item.ends_at) return time(item.ends_at)
  const following = performances
    .filter((other) => other !== item && other.kind !== 'doors' && (other.stage ?? '') === (item.stage ?? '') && time(other.starts_at) > time(item.starts_at))
    .sort((a, b) => time(a.starts_at) - time(b.starts_at))[0]
  return following ? time(following.starts_at) : null
}

/**
 * What is on now and what comes next, among sets and other entries (doors are a moment, not a performance). An entry
 * without an end is "on" until the next entry on its stage starts; without one, it is never shown as on after an hour.
 */
export function nowAndNext<T extends ScheduleItem>(items: readonly T[], now: Date = new Date()): { current: T[]; next: T[] } {
  const at = now.getTime()
  const performances = sortSchedule(items.filter((item) => item.kind !== 'doors'))
  const endOf = (item: T) => performanceEnd(performances, item)
  const current = performances.filter((item) => time(item.starts_at) <= at && at < endOf(item))
  const upcoming = performances.filter((item) => time(item.starts_at) > at)
  const firstStart = upcoming.length ? time(upcoming[0].starts_at) : null
  return { current, next: firstStart === null ? [] : upcoming.filter((item) => time(item.starts_at) === firstStart) }
}

/**
 * Overlaps among the sets a member plans to see: deterministic warnings inside one member's own plan (FESTIVAL-MODE §4).
 * Overlapping plans stay allowed. Two sets overlap when one starts before the other ends; a set without an end overlaps
 * only a set that is on when it starts.
 */
export function overlapsOf<T extends Pick<ScheduleItem, 'id' | 'starts_at' | 'ends_at'>>(items: readonly T[]): Map<string, string[]> {
  const result = new Map<string, string[]>()
  const span = (item: T) => [time(item.starts_at), item.ends_at ? time(item.ends_at) : time(item.starts_at)] as const
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const [aStart, aEnd] = span(items[i])
      const [bStart, bEnd] = span(items[j])
      const overlap = (aStart <= bStart && bStart < Math.max(aEnd, aStart + 1)) || (bStart <= aStart && aStart < Math.max(bEnd, bStart + 1))
      if (!overlap) continue
      result.set(items[i].id, [...(result.get(items[i].id) ?? []), items[j].id])
      result.set(items[j].id, [...(result.get(items[j].id) ?? []), items[i].id])
    }
  }
  return result
}

/**
 * Consecutive planned sets on different stages, with the minutes between the end of one and the start of the next (null
 * when the first has no end). Information for the member's own plan only; nothing is sent (reminders wait for FT-0226).
 */
export function stageChanges<T extends Pick<ScheduleItem, 'id' | 'kind' | 'stage' | 'starts_at' | 'ends_at' | 'label'>>(items: readonly T[]): Array<{ from: T; to: T; minutes: number | null }> {
  const sorted = sortSchedule(items)
  const changes: Array<{ from: T; to: T; minutes: number | null }> = []
  for (let i = 1; i < sorted.length; i++) {
    const [from, to] = [sorted[i - 1], sorted[i]]
    if (!from.stage || !to.stage || from.stage === to.stage) continue
    changes.push({ from, to, minutes: from.ends_at ? Math.round((time(to.starts_at) - time(from.ends_at)) / 60_000) : null })
  }
  return changes
}

/** The day-of text as separate lines: the organizer's own lines, none added and none dropped but blanks. */
export const detailLines = (details: string | null | undefined) => (details ?? '').split('\n').map((line) => line.trim()).filter(Boolean)

/** "8:30 PM" in the show time zone. */
export const clockOf = (value: string) => formatInTimeZone(value, SHOW_TIME_ZONE, 'h:mm a')

// ---- Editor ------------------------------------------------------------------------------------------------------------

/** The calendar days an entry may be on, as the editor offers them: the day before the show, its day and the next day. */
export function editorDays(showStart: string): string[] {
  const day = showDay(showStart)
  const [year, month, date] = day.split('-').map(Number)
  return [-1, 0, 1].map((offset) => new Date(Date.UTC(year, month - 1, date + offset)).toISOString().slice(0, 10))
}

/** An instant as the editor shows it: show-time-zone day and 24-hour time. */
export function toEditorTime(value: string): { day: string; time: string } {
  return { day: formatInTimeZone(value, SHOW_TIME_ZONE, 'yyyy-MM-dd'), time: formatInTimeZone(value, SHOW_TIME_ZONE, 'HH:mm') }
}

/** The instant for a show-time-zone day and `HH:mm`, or null when either is malformed. */
export function fromEditorTime(day: string, clock: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) return null
  const instant = fromZonedTime(`${day}T${clock}:00`, SHOW_TIME_ZONE)
  return Number.isNaN(instant.getTime()) ? null : instant.toISOString()
}

/**
 * The end instant for an entry whose end clock is given on the editor's start day: an end at or before the start is on
 * the next day (a set from 11:30 PM to 1:00 AM).
 */
export function endAfter(startIso: string, day: string, clock: string): string | null {
  const end = fromEditorTime(day, clock)
  if (!end) return null
  if (time(end) > time(startIso)) return end
  // The same clock on the next calendar day, not 24 hours later: a night when the clocks change is 23 or 25 hours long.
  const [year, month, date] = day.split('-').map(Number)
  return fromEditorTime(new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10), clock)
}

const trimmed = (max: number) => z.string().trim().min(1).max(max)

export const scheduleItemInput = z.strictObject({
  id: z.uuid().optional(),
  kind: z.enum(SCHEDULE_KINDS),
  label: trimmed(SCHEDULE_LABEL_MAX),
  entry_id: z.uuid().nullable().optional(),
  stage: z.string().trim().max(SCHEDULE_STAGE_MAX).nullable().optional().transform((value) => value || null),
  starts_at: z.iso.datetime({ offset: true }),
  ends_at: z.iso.datetime({ offset: true }).nullable().optional(),
}).refine((item) => !item.ends_at || time(item.ends_at) > time(item.starts_at), { message: 'An end time must be after its start.', path: ['ends_at'] })
  .refine((item) => !item.entry_id || item.kind === 'set', { message: 'Only a set can name a lineup artist.', path: ['entry_id'] })

export const scheduleSaveInput = z.strictObject({
  items: z.array(scheduleItemInput).max(SCHEDULE_MAX_ITEMS),
  known_ids: z.array(z.uuid()).max(SCHEDULE_MAX_ITEMS).default([]),
})

export const dayOfDetailsInput = z.strictObject({
  details: z.string().max(DAY_OF_DETAILS_MAX * 2).nullable().transform((value) => value?.trim() || null)
    .refine((value) => value === null || value.length <= DAY_OF_DETAILS_MAX, { message: `Day-of information can be at most ${DAY_OF_DETAILS_MAX.toLocaleString('en-US')} characters.` }),
  auto_tab: z.boolean(),
})
