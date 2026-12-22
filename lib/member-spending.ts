import type { SupabaseClient } from '@supabase/supabase-js'
import { showYear, showYearBounds } from '@/lib/show-calendar'
import { VENUE_PLACE_EMBED, type VenuePlace } from '@/lib/place-label'
import { idChunks, readAll, logStatisticsError } from '@/lib/statistics-read'
import type { FestivalCost, ShowCost } from '@/lib/costs'
import { festivalsInPeriod, groupFestivalCosts, type FestivalGroup } from '@/lib/festival-costs'

/**
 * Reads behind My Shows and the spending summary (B-43, B-44). Everything is the signed-in member's own,
 * through their session client: RSVPs and expenses are filtered by their id and also by RLS.
 *
 * A show is in a member's year when its start falls in that Eastern calendar year and the member either
 * has a Going RSVP for it or has recorded an expense on it (regardless of RSVP). A Maybe, a Not Going or
 * no RSVP without an expense is not listed. Expenses are never gated by RSVP, so removing a RSVP or
 * attendance leaves a show with expenses here, and removing its last expense (with no Going RSVP) removes
 * it. `statusByShow` still carries every RSVP status so a listed show with expenses is labelled correctly.
 * Annual attribution is by the show's date (no transaction dates). All time (MAINT-14) is every such show whatever
 * its date, later years included.
 *
 * Festival-wide expenses (FT-0097) are read here too, once each, as `festivals`: the member's festival expenses grouped by festival, for
 * the festivals whose first day is in the period (lib/festival-costs.ts). They are never merged into `costs`, which stays the day
 * expenses, and they never put a show in the list.
 */

export interface MemberShowRow {
  id: string
  title: string
  date_time: string
  time_local: string
  venue: string
  city: string
  venue_place: VenuePlace | null
  poster_url: string | null
  show_artists: Array<{ artist: string; position: string; image_url?: string }> | null
}

export type MemberYear =
  | {
      ok: true; shows: MemberShowRow[]; statusByShow: Map<string, string>; costs: ShowCost[]; festivals: FestivalGroup[]
      /** Only when asked for (`upcomingFrom`): the member's shows still to come outside the year, soonest first, with their expenses. */
      beyond: { shows: MemberShowRow[]; costs: ShowCost[] }
    }
  | { ok: false; message: string }

/**
 * Eastern calendar year for the request: the `year` parameter, or the current Eastern year. The bounds only reject
 * malformed input; no recorded year is excluded (MAINT-14).
 */
export function requestedYear(param: string | null, now: Date): number | null {
  const year = param ? Number(param) : showYear(now)
  return Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null
}

/**
 * With `upcomingFrom`, the same history also answers which of the member's shows start from then on, whatever the year (FT-0374: My
 * Shows lists every upcoming show). They are returned apart, in `beyond`, so the year's own figures never count another year's show.
 */
export async function fetchMemberYear(db: SupabaseClient, userId: string, year: number | 'all', upcomingFrom?: Date): Promise<MemberYear> {
  try {
    const [rsvps, costs, festivalCosts] = await Promise.all([
      readAll<{ show_id: string; status: string }>((from, to) => db.from('rsvps').select('show_id, status', { count: 'exact' }).eq('user_id', userId).order('show_id').range(from, to), (row) => row.show_id),
      readAll<ShowCost>((from, to) => db.from('show_costs').select('*', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id),
      readAll<FestivalCost>((from, to) => db.from('festival_costs').select('*', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id),
    ])
    const festivals = festivalsInPeriod(await readFestivals(db, festivalCosts), year)
    const statusByShow = new Map<string, string>(rsvps.map((r) => [r.show_id, r.status]))
    const allCosts = costs
    const goingIds = [...statusByShow].filter(([, status]) => status === 'going').map(([showId]) => showId)
    const showIds = [...new Set([...goingIds, ...allCosts.map((c) => c.show_id)])]
    if (showIds.length === 0) return { ok: true, shows: [], statusByShow, costs: [], festivals, beyond: { shows: [], costs: [] } }

    const bounds = year === 'all' ? null : showYearBounds(year)
    const read = (ids: string[], start: Date | null, end: Date | null) =>
      readAll<MemberShowRow>((from, to) => {
        let query = db.from('shows').select(`id, title, date_time, time_local, venue, city, poster_url, show_artists, ${VENUE_PLACE_EMBED}`, { count: 'exact' }).in('id', ids)
        if (start) query = query.gte('date_time', start.toISOString())
        if (end) query = query.lt('date_time', end.toISOString())
        return query.order('date_time').order('id').range(from, to) as unknown as PromiseLike<{ data: MemberShowRow[] | null; error: { message: string } | null; count: number | null }>
      }, (row) => row.id)
    // The year and what is still to come are one open-ended read when they meet, and two only for a year already over.
    const ranges: Array<[Date | null, Date | null]> = !bounds ? [[null, null]]
      : !upcomingFrom ? [[bounds.start, bounds.end]]
      : bounds.end > upcomingFrom ? [[bounds.start < upcomingFrom ? bounds.start : upcomingFrom, null]]
      : [[bounds.start, bounds.end], [upcomingFrom, null]]
    const rows: MemberShowRow[] = []
    for (const ids of idChunks(showIds)) rows.push(...(await Promise.all(ranges.map(([start, end]) => read(ids, start, end)))).flat())
    rows.sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
    const isInYear = (show: MemberShowRow) => !bounds || (Date.parse(show.date_time) >= bounds.start.getTime() && Date.parse(show.date_time) < bounds.end.getTime())
    const costsOf = (shows: MemberShowRow[]) => {
      const listed = new Set(shows.map((show) => show.id))
      return allCosts.filter((cost) => listed.has(cost.show_id))
    }
    const shows = rows.filter(isInYear)
    const beyond = rows.filter((show) => !isInYear(show))
    return { ok: true, shows, statusByShow, costs: costsOf(shows), festivals, beyond: { shows: beyond, costs: costsOf(beyond) } }
  } catch (error) {
    logStatisticsError('spending history', error)
    return { ok: false, message: 'Could not load complete spending history' }
  }
}

/** The member's festival-wide expenses with their festivals and every live day of each (the festival's year is its first day's). */
async function readFestivals(db: SupabaseClient, costs: FestivalCost[]): Promise<FestivalGroup[]> {
  if (costs.length === 0) return []
  const seriesIds = [...new Set(costs.map((cost) => cost.series_id))]
  const series = new Map<string, { id: string; slug: string | null; name: string }>()
  const days = new Map<string, Array<{ id: string; date_time: string }>>()
  for (const ids of idChunks(seriesIds)) {
    for (const row of await readAll<{ id: string; slug: string | null; name: string }>((from, to) => db.from('show_series').select('id, slug, name', { count: 'exact' }).in('id', ids).order('id').range(from, to), (row) => row.id)) {
      series.set(row.id, row)
    }
    for (const row of await readAll<{ id: string; series_id: string; date_time: string }>((from, to) => db.from('shows').select('id, series_id, date_time', { count: 'exact' }).in('series_id', ids).is('recycled_at', null).order('id').range(from, to), (row) => row.id)) {
      const list = days.get(row.series_id)
      if (list) list.push({ id: row.id, date_time: row.date_time })
      else days.set(row.series_id, [{ id: row.id, date_time: row.date_time }])
    }
  }
  return groupFestivalCosts(costs, series, days)
}
