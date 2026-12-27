import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { remembered } from '@/lib/remembered'

/**
 * The one calendar for show statistics: America/New_York (DEC-117 follow-up, B-42 and B-44).
 *
 * Years, months and weekdays of a show are read from its stored instant in this zone, with explicit
 * `Intl`-based conversion, so a result never depends on the server's configured time zone (`TZ`) or
 * on UTC. Stored timestamps are never changed; this module only reads them.
 */
export const SHOW_TIME_ZONE = 'America/New_York'

/** An instant with its own offset, as the database and `toISOString` write it. Anything else is left to date-fns-tz, which reads it in the zone. */
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/
const DAY_FORMAT = new Intl.DateTimeFormat('en-US', { timeZone: SHOW_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

const dayOf = remembered((value) => {
  if (!INSTANT.test(value)) return formatInTimeZone(value, SHOW_TIME_ZONE, 'yyyy-MM-dd')
  const [month, day, year] = DAY_FORMAT.format(new Date(value)).split('/')
  return `${year}-${month}-${day}`
})

/** Calendar date of an instant in the show time zone, `yyyy-MM-dd`. */
export const showDay = (value: Date | string) => dayOf(typeof value === 'string' ? value : value.toISOString())

/** The zone a show's clock is read in: its venue's, or Eastern when the venue has none (one rule for the show, its timetable, imports and exports). */
export const zoneOfShow = (venueZone?: string | null): string => (isCalendarTimeZone(venueZone) ? venueZone : SHOW_TIME_ZONE)

/**
 * The day to print for a show: the venue's own day when the venue has a zone, `yyyy-MM-dd`. Only for reading. Everything that
 * counts (years, badges, goals, the order of stamps) uses `showDay`.
 */
export const venueDay = (value: Date | string, venueZone?: string | null) =>
  (isCalendarTimeZone(venueZone) && venueZone !== SHOW_TIME_ZONE ? formatInTimeZone(value, venueZone, 'yyyy-MM-dd') : showDay(value))

/** Calendar year of an instant in the show time zone. */
export const showYear = (value: Date | string) => Number(showDay(value).slice(0, 4))

/** Calendar month of an instant in the show time zone, 0 (January) to 11 (December). */
export const showMonth = (value: Date | string) => Number(showDay(value).slice(5, 7)) - 1

/** Weekday of an instant in the show time zone, 0 (Sunday) to 6 (Saturday). */
export function showWeekday(value: Date | string): number {
  const [year, month, day] = showDay(value).split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay()
}

/**
 * The instants that bound a show-time-zone calendar year: `start` is midnight January 1 and `end`
 * is midnight January 1 of the next year (exclusive). Daylight saving makes both offsets differ
 * from the summer one; the conversion handles it.
 */
export function showYearBounds(year: number): { start: Date; end: Date } {
  return {
    start: fromZonedTime(`${year}-01-01T00:00:00`, SHOW_TIME_ZONE),
    end: fromZonedTime(`${year + 1}-01-01T00:00:00`, SHOW_TIME_ZONE),
  }
}

// ---- Month view (Phase 5B, DEC-130) ---------------------------------------------------------------------
// Everything below works on show-time-zone calendar dates written `yyyy-MM-dd` (and months `yyyy-MM`). Date
// arithmetic on those strings uses UTC only to count days, so it never depends on the server or browser zone.

/** `yyyy-MM`, years 2000 to 2100: the range the month view and its API accept. */
export function parseMonth(value: string | null | undefined): { year: number; month: number } | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value ?? '')
  if (!match) return null
  const year = Number(match[1])
  return year >= 2000 && year <= 2100 ? { year, month: Number(match[2]) } : null
}

/** A real calendar day, `yyyy-MM-dd`. */
export function isCalendarDay(value: string | null | undefined): value is string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? '')
  if (!match || !parseMonth(`${match[1]}-${match[2]}`)) return false
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
  return date.toISOString().slice(0, 10) === value
}

/** The show-time-zone month an instant falls in, `yyyy-MM`. */
export const showMonthOf = (value: Date | string) => showDay(value).slice(0, 7)

/** The month `delta` months from `month`. */
export function shiftMonth(month: string, delta: number): string {
  const parsed = parseMonth(month)
  if (!parsed) throw new RangeError('Invalid month')
  const index = parsed.year * 12 + (parsed.month - 1) + delta
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** Midnight at the start of `month` and of the next month (exclusive), as instants, in the show time zone. */
export function monthBounds(month: string): { start: Date; end: Date } {
  const parsed = parseMonth(month)
  if (!parsed) throw new RangeError('Invalid month')
  return {
    start: fromZonedTime(`${month}-01T00:00:00`, SHOW_TIME_ZONE),
    end: fromZonedTime(`${shiftMonth(month, 1)}-01T00:00:00`, SHOW_TIME_ZONE),
  }
}

/** The days of `month` as Sunday-first weeks; `null` pads the days of neighbouring months. */
export function monthGrid(month: string): Array<Array<string | null>> {
  const parsed = parseMonth(month)
  if (!parsed) throw new RangeError('Invalid month')
  const days = new Date(Date.UTC(parsed.year, parsed.month, 0)).getUTCDate()
  const lead = new Date(Date.UTC(parsed.year, parsed.month - 1, 1)).getUTCDay()
  const cells: Array<string | null> = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: days }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`),
  ]
  while (cells.length % 7 !== 0) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, week) => cells.slice(week * 7, week * 7 + 7))
}

/** Shows by show-time-zone day, each day in start order (then id). Each performance appears on its own day. */
export function groupShowsByDay<T extends { id: string; date_time: string }>(shows: readonly T[]): Map<string, T[]> {
  const byDay = new Map<string, T[]>()
  for (const show of shows) {
    const day = showDay(show.date_time)
    byDay.set(day, [...(byDay.get(day) ?? []), show])
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
  }
  return byDay
}

// ---- Week view (FT-0054) ---------------------------------------------------------------------------------
// The same Sunday-first weeks and show-time-zone dates as the month grid.

/** The day `delta` days from `day` (both `yyyy-MM-dd`). */
export function shiftDay(day: string, delta: number): string {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date + delta)).toISOString().slice(0, 10)
}

/** The seven days, Sunday first, of the week that contains `day`. */
export function weekDays(day: string): string[] {
  const [year, month, date] = day.split('-').map(Number)
  const start = -new Date(Date.UTC(year, month - 1, date)).getUTCDay()
  return Array.from({ length: 7 }, (_, index) => shiftDay(day, start + index))
}

/** The distinct months a list of days falls in, in order, limited to the months the calendar can show. */
export function monthsOfDays(days: readonly string[]): string[] {
  return [...new Set(days.map((day) => day.slice(0, 7)))].filter((month) => parseMonth(month))
}

/** Where the calendar reads one month (`yyyy-MM`). */
export const monthListUrl = (month: string) => `/api/shows/month?month=${month}`

/** The months the calendar needs for its address: the month shown, or the one or two that the week covers. */
export function calendarMonths(month: string, day: string | null, week: boolean, today: string): string[] {
  return week ? monthsOfDays(weekDays(weekAnchor(month, day, today))) : [month]
}

/** The day a week view opens on: the chosen day, else today when it is in `month`, else the first of `month`. */
export function weekAnchor(month: string, day: string | null, today: string): string {
  if (day && isCalendarDay(day)) return day
  return today.startsWith(month) ? today : `${month}-01`
}

