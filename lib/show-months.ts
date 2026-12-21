// FT-0356: month-and-year headings on the Shows lists. A heading is derived, never stored: it is printed before the first
// item of each run of the same month in the order the list already has, so the sort direction is respected without a
// second sort and a page that continues a month never repeats its heading (the whole rendered list is read each time).
// The month is the one the card itself shows: the show's day in the venue's own zone, else the one show zone.

import { toZonedTime } from 'date-fns-tz'
import { BOSTON_TZ } from '@/lib/time'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export interface MonthOfShow { date_time: string; venue_time_zone?: string | null }

/** The heading text ("January 2027") for a show, or null when its date cannot be read (it then gets no heading). */
export function showMonthLabel(show: MonthOfShow): string | null {
  const instant = new Date(show.date_time)
  if (Number.isNaN(instant.getTime())) return null
  const local = toZonedTime(instant, isCalendarTimeZone(show.venue_time_zone) ? show.venue_time_zone : BOSTON_TZ)
  return `${MONTHS[local.getMonth()]} ${local.getFullYear()}`
}

/**
 * For each item, the heading to print before it, or null. A heading is printed where the month changes from the previous
 * item that has a month; an item with no readable date never starts or breaks a run.
 */
export function monthHeadings<T>(items: readonly T[], monthOf: (item: T) => string | null): (string | null)[] {
  let current: string | null = null
  return items.map(item => {
    const label = monthOf(item)
    if (label === null || label === current) return null
    current = label
    return label
  })
}
