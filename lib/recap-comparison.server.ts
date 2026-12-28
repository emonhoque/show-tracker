// FT-0197: the earlier year's own figures for the year-over-year line, computed by the same calculation as the Recap
// (buildRecap) on the member's own session. Only the shows the member attended are read further (their lineups, venues and
// artists), so the extra work is small, and it rides inside the existing /api/recap response (no second request).
// A year still running is compared with the same stretch of the earlier year; a finished year with the whole earlier year.

import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { buildRecap } from '@/lib/recap-stats'
import { RECAP_SHOW_COLUMNS, splitRecapShows, type JoinedRecapShow } from '@/lib/recap-read'
import type { RecapComparison } from '@/lib/recap-comparison'
import { SHOW_TIME_ZONE, appYear, showYear, showYearSpan } from '@/lib/show-calendar'
import { OWN_PICKS, readAll, readOwnOverrides, type JoinedPicks } from '@/lib/statistics-read'

/** The same Eastern calendar moment in another year (29 February becomes 28 February). */
export function sameMomentInYear(now: Date, year: number): Date {
  const [monthDay, clock] = formatInTimeZone(now, SHOW_TIME_ZONE, 'MM-dd HH:mm:ss').split(' ')
  const day = monthDay === '02-29' ? '02-28' : monthDay
  return fromZonedTime(`${year}-${day}T${clock}`, SHOW_TIME_ZONE)
}

export async function readRecapComparison(db: SupabaseClient, userId: string, year: number, now: Date): Promise<RecapComparison | null> {
  const currentYear = appYear(now)
  const previous = year - 1
  if (previous < 1900 || year > currentYear) return null
  const partial = year === currentYear
  const bounds = showYearSpan(previous)
  const asOf = partial ? sameMomentInYear(now, previous) : now
  const end = bounds.end < asOf ? bounds.end : asOf

  type Row = JoinedRecapShow & { mine: unknown; picks: JoinedPicks }
  const reading = readAll<Row>((from, to) => db.from('shows')
    .select(`${RECAP_SHOW_COLUMNS}, mine:rsvps!inner(status), ${OWN_PICKS}`, { count: 'exact' }).eq('mine.user_id', userId).eq('mine.status', 'going').eq('picks.user_id', userId).is('lifecycle_status', null)
    .gte('date_time', bounds.start.toISOString()).lt('date_time', end.toISOString()).order('date_time').order('id').range(from, to)
    .overrideTypes<Row[], { merge: false }>(), (row) => row.id).then((rows) => rows.filter((show) => showYear(show.date_time, show.place?.time_zone) === previous))
  // No show of the earlier year in the catalog, or none the member attended, is zero recorded attendance (a member may also have
  // imported earlier history later): it is told apart from "unavailable", which stays null (a year that cannot be compared, a failed read).
  const [found, own] = await Promise.all([reading, readOwnOverrides(db, userId, reading.then((rows) => rows.map((show) => ({ ...show, lineup: show.lineup ?? [] }))), now)])
  if (found.length === 0) return { year: previous, partial, shows: 0, artists: 0, venues: 0, perMonth: 0 }
  const { shows, lineup, artists, venues } = splitRecapShows(found.map((show) => ({ ...show, rsvps: [{ user_id: userId, name: null, status: 'going' }] })))
  const overrides = new Map([...own].map(([showId, selected]) => [showId, new Map([[userId, selected]])]))
  const recap = buildRecap({ year: previous, viewerId: userId, now: asOf, shows, lineup, overrides, artists, venues, members: new Map() })
  return {
    year: previous, partial,
    shows: recap.personal.totalShows, artists: recap.personal.artists.unique.total, venues: recap.personal.venues.unique.total,
    perMonth: recap.personal.avgPerMonth,
  }
}
