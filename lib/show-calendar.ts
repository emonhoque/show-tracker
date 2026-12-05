import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'

/**
 * The one calendar for show statistics: America/New_York (DEC-117 follow-up, B-42 and B-44).
 *
 * Years, months and weekdays of a show are read from its stored instant in this zone, with explicit
 * `Intl`-based conversion, so a result never depends on the server's configured time zone (`TZ`) or
 * on UTC. Stored timestamps are never changed; this module only reads them.
 */
export const SHOW_TIME_ZONE = 'America/New_York'

/** Calendar date of an instant in the show time zone, `yyyy-MM-dd`. */
export const showDay = (value: Date | string) => formatInTimeZone(value, SHOW_TIME_ZONE, 'yyyy-MM-dd')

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
