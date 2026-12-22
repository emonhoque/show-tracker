// FT-0197: the earlier year's own figures for the year-over-year line, computed by the same calculation as the Recap
// (buildRecap) on the member's own session. Only the shows the member attended are read further (their lineups, venues and
// artists), so the extra work is small, and it rides inside the existing /api/recap response (no second request).
// A year still running is compared with the same stretch of the earlier year; a finished year with the whole earlier year.

import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { buildRecap, showAttendees, type RecapArtistRow, type RecapShowRow, type RecapVenueRow } from '@/lib/recap-stats'
import type { RecapComparison } from '@/lib/recap-comparison'
import { SHOW_TIME_ZONE, showYear, showYearBounds } from '@/lib/show-calendar'
import { idChunks, readAll, readLineups, readOverrides, readShowRsvps, rsvpsByShow } from '@/lib/statistics-read'

/** The same Eastern calendar moment in another year (29 February becomes 28 February). */
export function sameMomentInYear(now: Date, year: number): Date {
  const [monthDay, clock] = formatInTimeZone(now, SHOW_TIME_ZONE, 'MM-dd HH:mm:ss').split(' ')
  const day = monthDay === '02-29' ? '02-28' : monthDay
  return fromZonedTime(`${year}-${day}T${clock}`, SHOW_TIME_ZONE)
}

export async function readRecapComparison(db: SupabaseClient, userId: string, year: number, now: Date): Promise<RecapComparison | null> {
  const currentYear = showYear(now)
  const previous = year - 1
  if (previous < 1900 || year > currentYear) return null
  const partial = year === currentYear
  const bounds = showYearBounds(previous)
  const asOf = partial ? sameMomentInYear(now, previous) : now
  const end = bounds.end < asOf ? bounds.end : asOf

  const shows = await readAll<RecapShowRow>((from, to) => db.from('shows')
    .select('id, title, date_time, venue, city, venue_id, show_artists, poster_url, series:show_series(type)', { count: 'exact' })
    .gte('date_time', bounds.start.toISOString()).lt('date_time', end.toISOString()).order('date_time').order('id').range(from, to), (row) => row.id)
  // No show of the earlier year in the catalog, or none the member attended, is zero recorded attendance (a member may also have
  // imported earlier history later): it is told apart from "unavailable", which stays null (a year that cannot be compared, a failed read).
  const none: RecapComparison = { year: previous, partial, shows: 0, artists: 0, venues: 0, perMonth: 0 }
  if (shows.length === 0) return none
  const byShow = rsvpsByShow(await readShowRsvps(db, shows.map((show) => show.id)))
  for (const show of shows) {
    show.rsvps = byShow.get(show.id) ?? []
    const series = Array.isArray(show.series) ? show.series[0] : show.series
    show.festival = series?.type === 'festival'
  }
  const mine = shows.filter((show) => showAttendees(show, asOf).includes(userId))
  if (mine.length === 0) return none

  const ids = mine.map((show) => show.id)
  const [lineup, overrides] = await Promise.all([readLineups(db, ids), readOverrides(db, ids)])
  const venues = new Map<string, RecapVenueRow>()
  for (const chunk of idChunks([...new Set(mine.flatMap((show) => show.venue_id ? [show.venue_id] : []))])) {
    for (const row of await readAll<RecapVenueRow>((from, to) => db.from('venues').select('id, name, city, image_url', { count: 'exact' }).in('id', chunk).order('id').range(from, to), (row) => row.id)) venues.set(row.id, row)
  }
  const artists = new Map<string, RecapArtistRow>()
  for (const chunk of idChunks([...new Set(lineup.flatMap((row) => row.artist_id ? [row.artist_id] : []))])) {
    for (const row of await readAll<RecapArtistRow>((from, to) => db.from('artists').select('id, artist_name, disambiguation, image_url', { count: 'exact' }).in('id', chunk).order('id').range(from, to), (row) => row.id)) artists.set(row.id, row)
  }
  const recap = buildRecap({ year: previous, viewerId: userId, now: asOf, shows: mine, lineup, overrides, artists, venues, members: new Map() })
  return {
    year: previous, partial,
    shows: recap.personal.totalShows, artists: recap.personal.artists.unique.total, venues: recap.personal.venues.unique.total,
    perMonth: recap.personal.avgPerMonth,
  }
}
