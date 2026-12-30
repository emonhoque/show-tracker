import type { Show } from './types'
import { showPlace } from './place-label'
import { isCalendarTimeZone, localCalendarStamp, vtimezoneLines } from './calendar-time-zone'
import { downloadFile } from './download'
import { showEnd, type LifecycleStatus, type TimedEntry } from './show-lifecycle'
import { STATUS_LABELS } from './show-lifecycle-text'

export interface CalendarEvent {
  uid: string
  title: string
  start: Date
  end?: Date
  location: string
  description?: string
  url?: string
  /** The venue's IANA time zone when it is known (FT-0321). Without a valid one the event is written in UTC, as before. */
  timeZone?: string | null
  /** Postponed or cancelled (FT-0293): the same entry, which then says so and leaves the time free. */
  status?: LifecycleStatus | null
}

/** The identifier of a show in every calendar file, so an event is replaced, not duplicated, when it is imported or refreshed again. */
export const showEventUid = (showId: string) => 'show-' + showId

/** How long a calendar entry lasts when the show has no timetable (DEC-908). */
export const CALENDAR_DEFAULT_HOURS = 4

/** What the entry is called: a program that does not show a status still says it in the name. */
export const eventTitle = (title: string, status?: LifecycleStatus | null) => (status ? `${STATUS_LABELS[status]}: ${title}` : title)

/** The end of a show's calendar entry, single or subscribed: the end its timetable gives, else four hours after the start (DEC-908). */
export const calendarEnd = (start: string, timetable: readonly TimedEntry[] = []): Date => new Date(showEnd(start, timetable, CALENDAR_DEFAULT_HOURS))

/** The end of an entry whose length a member chose. */
export const endAfterHours = (start: string, hours: number): Date => new Date(new Date(start).getTime() + hours * 60 * 60 * 1000)

/** The individual export keeps its existing links. */
export function showToCalendarEvent(show: Show, end = calendarEnd(show.date_time), timeZone?: string | null): CalendarEvent & { end: Date } {
  const start = new Date(show.date_time)
  const links = [
    show.ticket_url && 'Tickets: ' + show.ticket_url,
    show.spotify_url && 'Spotify: ' + show.spotify_url,
    show.apple_music_url && 'Apple Music: ' + show.apple_music_url,
    show.google_photos_url && 'Photos: ' + show.google_photos_url,
  ].filter(Boolean)
  const description = [show.notes, links.length && 'Links:\n' + links.join('\n')].filter(Boolean).join('\n\n')

  return {
    uid: showEventUid(show.id),
    title: eventTitle(show.title, show.lifecycle_status),
    status: show.lifecycle_status ?? null,
    start,
    end,
    location: [show.venue, showPlace(show)].filter(Boolean).join(', '),
    description,
    url: show.ticket_url || undefined,
    timeZone: timeZone ?? null,
  }
}

const utcDate = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, '')

export function generateGoogleCalendarUrl(event: CalendarEvent & { end: Date }): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: utcDate(event.start) + '/' + utcDate(event.end),
    location: event.location,
    details: event.description ?? '',
    ...(event.url && { trp: 'true' }),
  })
  return 'https://calendar.google.com/calendar/render?' + params.toString()
}

// Control characters other than a tab and a line break cannot appear in iCalendar text; one in a title would corrupt the file.
const controlCharacters = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g

const escapeText = (text: string) => text
  .replace(controlCharacters, '')
  .replace(/\\/g, '\\\\')
  .replace(/;/g, '\\;')
  .replace(/,/g, '\\,')
  .replace(/\r\n|\r|\n/g, '\\n')

const encoder = new TextEncoder()

/** Fold at 75 UTF-8 bytes without splitting Unicode code points. */
function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line
  let folded = ''
  let bytes = 0
  for (const character of line) {
    const width = encoder.encode(character).length
    if (bytes + width > 75) {
      folded += '\r\n '
      bytes = 1
    }
    folded += character
    bytes += width
  }
  return folded
}

function webUrl(value: string | undefined): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password) return url.href
  } catch {
    return undefined
  }
}

export interface CalendarFeedOptions {
  /** The calendar's display name (X-WR-CALNAME). */
  name: string
  /** How often a subscribing application is asked to refresh, in hours. Applications may ignore it. */
  refreshHours: number
}

/** Shared by the browser download, the single-show export route and the subscription feed (which passes `feed`). */
export function serializeCalendar(events: CalendarEvent[], now = new Date(), feed?: CalendarFeedOptions): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Show Tracker//Calendar//EN']
  if (feed) {
    // PUBLISH marks a read-only feed. Both refresh hints are advisory: Google, Apple and Microsoft each decide their own interval.
    lines.push('CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + escapeText(feed.name),
      'REFRESH-INTERVAL;VALUE=DURATION:PT' + feed.refreshHours + 'H', 'X-PUBLISHED-TTL:PT' + feed.refreshHours + 'H')
  }
  // One VTIMEZONE per zone used, covering the years of the events that use it. An event without a valid zone stays in UTC.
  const zoneYears = new Map<string, [number, number]>()
  for (const event of events) {
    if (!isCalendarTimeZone(event.timeZone)) continue
    const years = [event.start, event.end ?? event.start].map((date) => date.getUTCFullYear())
    const known = zoneYears.get(event.timeZone)
    zoneYears.set(event.timeZone, [Math.min(known?.[0] ?? Infinity, ...years), Math.max(known?.[1] ?? -Infinity, ...years)])
  }
  for (const zone of [...zoneYears.keys()].sort()) lines.push(...vtimezoneLines(zone, zoneYears.get(zone)![0], zoneYears.get(zone)![1]))
  const stamp = (date: Date, zone: string | null | undefined, name: 'DTSTART' | 'DTEND') =>
    isCalendarTimeZone(zone) ? name + ';TZID=' + zone + ':' + localCalendarStamp(zone, date) : name + ':' + utcDate(date)
  for (const event of events) {
    const url = webUrl(event.url)
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + escapeText(event.uid),
      'DTSTAMP:' + utcDate(now),
      stamp(event.start, event.timeZone, 'DTSTART'),
      ...(event.end ? [stamp(event.end, event.timeZone, 'DTEND')] : []),
      // The entry keeps its identifier, so a calendar that already holds it marks it instead of adding one. CANCELLED is the standard's word for
      // both: a postponed show does not take place at the time the entry has, and gets its new one under the same identifier.
      ...(event.status ? ['STATUS:CANCELLED', 'TRANSP:TRANSPARENT'] : []),
      'SUMMARY:' + escapeText(event.title),
      'LOCATION:' + escapeText(event.location),
      ...(event.description ? ['DESCRIPTION:' + escapeText(event.description)] : []),
      ...(url ? ['URL:' + url] : []),
      'END:VEVENT',
    )
  }
  return lines.concat('END:VCALENDAR', '').map(foldLine).join('\r\n')
}

export const downloadICSFile = (content: string, filename: string): void =>
  downloadFile(new Blob([content], { type: 'text/calendar;charset=utf-8' }), filename)

export function validateShowForCalendar(show: Show): { isValid: boolean; errors: string[] } {
  const errors: string[] = []
  if (!show.title?.trim()) errors.push('Show title is required')
  if (!show.date_time || Number.isNaN(new Date(show.date_time).getTime())) errors.push('Invalid show date and time')
  if (!show.venue?.trim()) errors.push('Venue is required')
  if (!show.city?.trim()) errors.push('City is required')
  return { isValid: errors.length === 0, errors }
}
