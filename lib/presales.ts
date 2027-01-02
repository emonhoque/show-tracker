import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'

/*
 * Presales members add to a show (FT-0314). Pure helpers shared by the routes and the show page; nothing here reads
 * the database or reaches Discord. The announcement and the reminder are rows of the presale delivery ledger, scheduled by
 * the database functions behind /api/shows/[id]/presales (written in migration 20261217140000_show_presales).
 */

export const PRESALE_TYPES = ['artist', 'fan_club', 'venue', 'card', 'general_sale', 'other'] as const
export type PresaleType = (typeof PRESALE_TYPES)[number]

export const PRESALE_TYPE_LABELS: Record<PresaleType, string> = {
  artist: 'Artist',
  fan_club: 'Fan club',
  venue: 'Venue',
  card: 'Card or sponsor',
  general_sale: 'General sale',
  other: 'Other',
}

/** The bot reminds the group this long before the start. Informational: the database sets the time. */
export const PRESALE_REMINDER_LEAD_MINUTES = 15
/** A presale (or a changed start) must be at least this far away so there is room for the reminder. */
export const PRESALE_MIN_LEAD_MINUTES = 20
export const PRESALE_PROVIDER_MAX = 60

/** What the bot's delivery has reached, as `list_show_presales` reports it. */
export type PresaleReminderState = 'scheduled' | 'delivering' | 'sent' | 'failed' | 'uncertain' | 'not_sent' | 'none' | 'cancelled'

/** The state of the announcement message in Discord (bot contract 4.2); null when there is no message and none is coming. */
export type PresaleAnnouncementState = 'pending' | 'claiming' | 'announced' | 'update_pending' | 'cancel_pending' | 'cancelled' | 'failed' | 'uncertain'

export const ANNOUNCEMENT_STATE_LABELS: Record<PresaleAnnouncementState, string> = {
  pending: 'Announcement waiting to be posted',
  claiming: 'Announcement being posted',
  announced: 'Announced in Discord',
  update_pending: 'Announcement update waiting',
  cancel_pending: 'Announcement being removed',
  cancelled: 'Announcement removed',
  failed: 'Announcement failed',
  uncertain: 'Announcement not confirmed',
}

export interface ShowPresale {
  id: string
  show_id: string
  presale_type: PresaleType
  starts_at: string
  time_zone: string
  provider: string
  link: string | null
  shareable_code: string | null
  cancelled_at: string | null
  can_manage: boolean
  reminder_state: PresaleReminderState
  reminder_at: string | null
  announcement_state: PresaleAnnouncementState | null
}

/** What the presale form holds, as it is sent. */
export interface PresaleDetails { type: string; startsLocal: string; timeZone: string; provider: string; link: string | null; code: string | null }

/**
 * The correction as it is saved: a detail the member left as it was `opened` stays as it is `now`, so nobody's change is undone. The start
 * and its time zone are one detail, as a date and a time are on a show. The same detail changed by two people keeps the last save.
 */
export function withoutUntouched(asked: PresaleDetails & { startsAt: string }, opened: PresaleDetails, now: Pick<ShowPresale, 'presale_type' | 'starts_at' | 'time_zone' | 'provider' | 'link' | 'shareable_code'>) {
  const sameStart = asked.startsLocal === opened.startsLocal && asked.timeZone === opened.timeZone
  return {
    type: asked.type === opened.type ? now.presale_type : asked.type,
    startsAt: sameStart ? now.starts_at : asked.startsAt, timeZone: sameStart ? now.time_zone : asked.timeZone,
    provider: asked.provider === opened.provider.trim() ? now.provider : asked.provider,
    link: asked.link === (opened.link?.trim() || null) ? now.link : asked.link,
    code: asked.code === (opened.code?.trim() || null) ? now.shareable_code : asked.code,
  }
}

export const REMINDER_STATE_LABELS: Record<PresaleReminderState, string> = {
  scheduled: 'Discord reminder scheduled',
  delivering: 'Sending the Discord reminder',
  sent: 'Discord reminder sent',
  failed: 'Discord reminder failed',
  uncertain: 'Discord reminder not confirmed',
  not_sent: 'Discord reminder was not sent',
  none: 'No Discord reminder',
  cancelled: 'Cancelled',
}

const LOCAL_FORMAT = "yyyy-MM-dd'T'HH:mm"

/**
 * The instant for a wall-clock time in an explicit zone (`yyyy-MM-ddTHH:mm`, as a datetime-local field gives it).
 * Null when the text is not a date and time, or when that wall-clock time does not exist in the zone (the hour
 * skipped when clocks go forward). A time that happens twice (clocks going back) is read as the first occurrence.
 */
export function presaleInstant(local: string, timeZone: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null
  try {
    const instant = fromZonedTime(`${local}:00`, timeZone)
    if (Number.isNaN(instant.getTime())) return null
    return formatInTimeZone(instant, timeZone, LOCAL_FORMAT) === local ? instant : null
  } catch {
    return null
  }
}

/** The value a datetime-local field shows for an instant read in the presale's own zone. */
export function presaleLocalValue(startsAt: string, timeZone: string): string {
  return formatInTimeZone(startsAt, timeZone, LOCAL_FORMAT)
}

/** "Fri, Jan 9, 10:00 AM EST": the start in the presale's own zone, with the zone's name so it is never ambiguous. */
export function formatPresaleStart(startsAt: string, timeZone: string): string {
  return formatInTimeZone(startsAt, timeZone, 'EEE, MMM d, yyyy, h:mm a zzz')
}

/** The browser's zone, or UTC where it cannot be read. */
export function defaultPresaleZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}

/** Every zone the browser knows, for the picker; a short fallback where `Intl.supportedValuesOf` is missing. */
export function presaleZoneChoices(current?: string): string[] {
  let zones: string[]
  try {
    zones = Intl.supportedValuesOf('timeZone')
  } catch {
    zones = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'Europe/London', 'Europe/Paris', 'Asia/Tokyo', 'Australia/Sydney']
  }
  const all = new Set(zones)
  all.add('UTC')
  if (current) all.add(current)
  return [...all].sort((a, b) => a.localeCompare(b))
}
