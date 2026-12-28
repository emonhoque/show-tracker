import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { remembered } from '@/lib/remembered'

/**
 * Two clocks, kept apart (FT-0404, DEC-956):
 *
 *   the date of a concert is its date at the venue, wherever it is printed or counted: `showDay`, `showYear`, `showMonth`, `showWeekday`.
 *   They ask for the venue's zone, so a caller cannot forget it; without a valid one the day is New York's.
 *   the application's own time ("today", "this year so far", when a goal has ended) is New York's: `appDay`, `appYear`, `appMonth`.
 *
 * Conversion is explicit and `Intl`-based, so a result never depends on the server's configured time zone (`TZ`) or on UTC. Stored
 * timestamps are never changed; this module only reads them.
 */
export const SHOW_TIME_ZONE = 'America/New_York'

/** An instant with its own offset, as the database and `toISOString` write it. Anything else is left to date-fns-tz, which reads it in the zone. */
const INSTANT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/
const DAY_FORMAT = new Intl.DateTimeFormat('en-US', { timeZone: SHOW_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

const dayAtVenue = remembered((key) => { const [zone, value] = key.split(' '); return formatInTimeZone(value, zone, 'yyyy-MM-dd') })
const dayAt = (zone: string, value: string) => dayAtVenue(`${zone} ${value}`)

const dayOf = remembered((value) => {
  if (!INSTANT.test(value)) return formatInTimeZone(value, SHOW_TIME_ZONE, 'yyyy-MM-dd')
  const [month, day, year] = DAY_FORMAT.format(new Date(value)).split('/')
  return `${year}-${month}-${day}`
})

/** The application's calendar date at an instant, `yyyy-MM-dd` (New York). For "today" and for when something was recorded, never for a concert. */
export const appDay = (value: Date | string) => dayOf(typeof value === 'string' ? value : value.toISOString())

/** The zone a show's clock is read in: its venue's, or Eastern when the venue has none (one rule for the show, its timetable, imports and exports). */
export const zoneOfShow = (venueZone?: string | null): string => (isCalendarTimeZone(venueZone) ? venueZone : SHOW_TIME_ZONE)
/** That clock in words: "New York time". For administrators, where two zones with one short name have to be told apart. */
export const clockName = (venueZone?: string | null): string => `${zoneOfShow(venueZone).split('/').at(-1)!.replaceAll('_', ' ')} time`

type Zone = string | null | undefined

/** The date of a concert, `yyyy-MM-dd`: the day at its venue, or New York's when the venue has no valid zone or the show has no venue record. */
export const showDay = (value: Date | string, venueZone: Zone) =>
  (isCalendarTimeZone(venueZone) && venueZone !== SHOW_TIME_ZONE ? dayAt(venueZone, typeof value === 'string' ? value : value.toISOString()) : appDay(value))

const yearOf = (day: string) => Number(day.slice(0, 4))
const monthOf = (day: string) => Number(day.slice(5, 7)) - 1

/** The year, and the month from 0 (January) to 11 (December), a concert counts in. */
export const showYear = (value: Date | string, venueZone: Zone) => yearOf(showDay(value, venueZone))
export const showMonth = (value: Date | string, venueZone: Zone) => monthOf(showDay(value, venueZone))

/** The application's year and month at an instant. */
export const appYear = (value: Date | string) => yearOf(appDay(value))
export const appMonth = (value: Date | string) => monthOf(appDay(value))

/** Weekday of a concert, 0 (Sunday) to 6 (Saturday). */
export const showWeekday = (value: Date | string, venueZone: Zone) => new Date(`${showDay(value, venueZone)}T00:00:00Z`).getUTCDay()

const DAY_MS = 86_400_000
/**
 * The instants between which a concert dated in these calendar days can start, wherever its venue is: New York's midnights, one day further
 * at each end. A read asks the database for this span and then keeps the shows whose own date is inside.
 */
const spanAround = (firstDay: string, dayAfterLast: string) => ({
  start: new Date(fromZonedTime(`${firstDay}T00:00:00`, SHOW_TIME_ZONE).getTime() - DAY_MS),
  end: new Date(fromZonedTime(`${dayAfterLast}T00:00:00`, SHOW_TIME_ZONE).getTime() + DAY_MS),
})
/** The span to read for the concerts of one year. */
export const showYearSpan = (year: number) => spanAround(`${year}-01-01`, `${year + 1}-01-01`)

// ---- Month view (Phase 5B, DEC-130) ---------------------------------------------------------------------
// Everything below works on calendar dates written `yyyy-MM-dd` (and months `yyyy-MM`). Date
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

/** The application's month at an instant, `yyyy-MM`. */
export const appMonthOf = (value: Date | string) => appDay(value).slice(0, 7)

/** The month `delta` months from `month`. */
export function shiftMonth(month: string, delta: number): string {
  const parsed = parseMonth(month)
  if (!parsed) throw new RangeError('Invalid month')
  const index = parsed.year * 12 + (parsed.month - 1) + delta
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, '0')}`
}

/** The span to read for the concerts of one month (see `showYearSpan`). */
export function showMonthSpan(month: string): { start: Date; end: Date } {
  if (!parseMonth(month)) throw new RangeError('Invalid month')
  return spanAround(`${month}-01`, `${shiftMonth(month, 1)}-01`)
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

/** Shows by the day at their venue, each day in start order (then id). Each performance appears on its own day. */
export function groupShowsByDay<T extends { id: string; date_time: string; venue_time_zone?: string | null }>(shows: readonly T[]): Map<string, T[]> {
  const byDay = new Map<string, T[]>()
  for (const show of shows) {
    const day = showDay(show.date_time, show.venue_time_zone)
    byDay.set(day, [...(byDay.get(day) ?? []), show])
  }
  for (const list of byDay.values()) {
    list.sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
  }
  return byDay
}

// ---- Week view (FT-0054) ---------------------------------------------------------------------------------
// The same Sunday-first weeks and dates as the month grid.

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

