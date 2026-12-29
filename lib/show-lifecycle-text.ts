// The words for a show that was postponed, cancelled or moved (V2.3.4, FT-0293), in one place: lists, pages, notifications and exports say the
// same. What the states mean is lib/show-lifecycle.ts. Pure and client-safe.

import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { goesAhead, wasRescheduled, type LifecycleStatus, type RescheduledShow, type ShowLifecycle } from '@/lib/show-lifecycle'
import { formatUserTime } from '@/lib/time'

type Dated = RescheduledShow & { venue_time_zone?: string | null }

export const STATUS_LABELS: Record<LifecycleStatus, string> = { postponed: 'Postponed', cancelled: 'Cancelled' }

const day = (value: string, zone?: string | null) => formatUserTime(value, '', isCalendarTimeZone(zone) ? zone : null)

/** The word on a badge, or null for a show that goes ahead as first announced. "New date" is for a show still to come. */
export function statusLabel(show: RescheduledShow, ahead = true): string | null {
  if (show.lifecycle_status) return STATUS_LABELS[show.lifecycle_status]
  return ahead && wasRescheduled(show) ? 'New date' : null
}

/** What stands where the date of a show stands, when the date is not one to go by. Null when it is. */
export function dateInstead(show: Dated): string | null {
  if (goesAhead(show)) return null
  const planned = `was ${day(show.date_time, show.venue_time_zone)}`
  return show.lifecycle_status === 'postponed' ? `New date to be announced, ${planned}` : `W${planned.slice(1)}`
}

/** One sentence for the show's own page and the day-of pages. Null when there is nothing to say. */
export function statusSentence(show: Dated): string | null {
  const planned = day(show.date_time, show.venue_time_zone)
  if (show.lifecycle_status === 'postponed') return `This show was planned for ${planned}. The new date is not known yet. Your answer, ticket and expenses are kept.`
  if (show.lifecycle_status === 'cancelled') return `This show was planned for ${planned} and does not take place. Your answer, ticket and expenses are kept.`
  return wasRescheduled(show) ? `Moved from ${day(show.rescheduled_from!, show.venue_time_zone)}.` : null
}

type Status = Pick<ShowLifecycle, 'lifecycle_status'>

/** How many shows take (or took) place, and how many do not. A cancelled or postponed show is never one of the shows counted. */
export interface ShowCounts { shows: number; cancelled?: number; postponed?: number }

export function showCounts(shows: readonly Status[]): Required<ShowCounts> {
  const of = (status: LifecycleStatus) => shows.filter((show) => show.lifecycle_status === status).length
  return { shows: shows.filter(goesAhead).length, cancelled: of('cancelled'), postponed: of('postponed') }
}

/** "1 cancelled, 2 postponed", or an empty text. */
export const offWords = ({ cancelled = 0, postponed = 0 }: Partial<ShowCounts>) =>
  [cancelled > 0 && `${cancelled} cancelled`, postponed > 0 && `${postponed} postponed`].filter(Boolean).join(', ')

/** "1 cancelled, 2 postponed" among these shows, or an empty text. */
export const offDates = (shows: readonly Status[]): string => offWords(showCounts(shows))

/** "9 shows, 1 cancelled": every count of shows in words, so that a list and its number say the same (FT-0293). "0 shows" only when there is none at all. */
export function countWords(counts: ShowCounts, unit = 'show'): string {
  const off = offWords(counts)
  return [(counts.shows > 0 || !off) && `${counts.shows} ${unit}${counts.shows === 1 ? '' : 's'}`, off].filter(Boolean).join(', ')
}
