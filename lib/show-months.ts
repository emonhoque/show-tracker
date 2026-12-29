// FT-0356: month-and-year headings on the Shows lists. A heading is derived, never stored: it is printed before the first
// item of each run of the same month in the order the list already has, so the sort direction is respected without a
// second sort and a page that continues a month never repeats its heading (the whole rendered list is read each time).
// The month is the one the card itself shows: the show's day in the venue's own zone, else the one show zone.

import { BOSTON_TZ, zoned } from '@/lib/time'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'
import { countWords } from '@/lib/show-lifecycle-text'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export interface MonthOfShow { date_time: string; venue_time_zone?: string | null; lifecycle_status?: LifecycleStatus | null }

/** The month a show is in ("2027-01"), or null when its date cannot be read. */
export function showMonthKey(show: MonthOfShow): string | null {
  const instant = new Date(show.date_time)
  if (Number.isNaN(instant.getTime())) return null
  const local = zoned(instant, isCalendarTimeZone(show.venue_time_zone) ? show.venue_time_zone : BOSTON_TZ)
  return `${local.getFullYear()}-${String(local.getMonth() + 1).padStart(2, '0')}`
}

/** "January 2027" for "2027-01". */
export const monthLabel = (month: string) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`

/**
 * For each item, the month to head it with (its key, or its label), or null. A heading is printed where the month changes from the previous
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

// ---- What each month holds (V2.2) --------------------------------------------------------------------------------
// The count is of shows, one per date, the way the page's own total counts them: a tour stop or a festival day counts in
// the month it happens, also when its group card stands under another month. "Mine" are the member's own Going answers,
// which on a past show means attended (the attendance definition everywhere else). A cancelled show stands in its month and is counted
// apart: it is none of its shows, and nobody is or was at it.

export interface MonthCount { month: string; shows: number; mine: number; cancelled?: number }

type Answer = 'going' | 'maybe' | 'not_going' | null
type CountedShow = MonthOfShow & { myStatus?: Answer }

const byMonth = (counts: Map<string, MonthCount>, latestFirst: boolean) => [...counts.values()].filter(({ shows, cancelled }) => shows > 0 || (cancelled ?? 0) > 0)
  .sort((a, b) => (a.month < b.month ? -1 : 1) * (latestFirst ? -1 : 1))

function tally(counts: Map<string, MonthCount>, month: string, shows: number, mine: number, cancelled = 0) {
  const current = counts.get(month) ?? { month, shows: 0, mine: 0 }
  const off = (current.cancelled ?? 0) + cancelled
  counts.set(month, { month, shows: current.shows + shows, mine: current.mine + mine, ...(off > 0 ? { cancelled: off } : {}) })
}

/** The months of these shows, each with its counts, in the list's direction. */
export function countMonths(shows: readonly CountedShow[], latestFirst = false): MonthCount[] {
  const counts = new Map<string, MonthCount>()
  for (const show of shows) {
    const month = showMonthKey(show)
    if (month && goesAhead(show)) tally(counts, month, 1, show.myStatus === 'going' ? 1 : 0)
    else if (month && show.lifecycle_status === 'cancelled') tally(counts, month, 0, 0, 1)
  }
  return byMonth(counts, latestFirst)
}

/** "3 shows, 1 cancelled, you’re going to 2": the count beside a month's heading. The member's part is left out where it is none. */
export function monthSummary({ mine, ...counts }: MonthCount, past: boolean): string {
  return `${countWords(counts)}${mine > 0 ? `, ${past ? 'you went' : 'you’re going'} to ${mine}` : ''}`
}

/**
 * Counts read from the server, kept true to what the member has answered since: `answered` holds each loaded show's answer
 * when the counts were read. Without a change the counts are returned as they came, in the list's direction.
 */
export function monthsAfterAnswers<T extends CountedShow & { id: string }>(
  months: readonly MonthCount[], shows: readonly T[], answered: ReadonlyMap<string, Answer>, matches: (show: T) => boolean, latestFirst: boolean,
): MonthCount[] {
  const counts = new Map(months.map((count) => [count.month, count]))
  for (const show of shows) {
    const before = answered.get(show.id), now = show.myStatus ?? null
    if (before === undefined || before === now) continue
    const month = showMonthKey(show)
    if (!month) continue
    if (!goesAhead(show)) continue
    const was = matches({ ...show, myStatus: before }), is = matches(show)
    tally(counts, month, Number(is) - Number(was), Number(is && now === 'going') - Number(was && before === 'going'))
  }
  return byMonth(counts, latestFirst)
}
