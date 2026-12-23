import type { SupabaseClient } from '@supabase/supabase-js'
import { showYear, showYearBounds } from '@/lib/show-calendar'
import { VENUE_PLACE_EMBED, type VenuePlace } from '@/lib/place-label'
import { LINEUP_COLUMNS, readAll, logStatisticsError, type StatisticsLineupRow } from '@/lib/statistics-read'
import { LINEUP_LINKS, type withCurrentLineupArtists } from '@/lib/show-read'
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
  /** Only when asked for (`people`): everyone's answers, and the linked artists' current identity. */
  people?: MemberShowRsvp[]
  lineup_links?: Parameters<typeof withCurrentLineupArtists>[0][number]['lineup_links']
  /** Only when asked for (`lineups`), for the spending summary's cost per artist. */
  lineup?: StatisticsLineupRow[] | null
}
export interface MemberShowRsvp { id: string; name: string | null; status: 'going' | 'maybe' | 'not_going'; user_id: string | null; updated_at: string }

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
 *
 * The shows are found by the member's own Going answers and own expenses, in the database, so nothing waits for a list of ids and a
 * long history asks no more than a short one. `people` adds what the My Shows cards draw (see MemberShowRow).
 */
export async function fetchMemberYear(db: SupabaseClient, userId: string, year: number | 'all', { upcomingFrom, people = false, lineups = false }: { upcomingFrom?: Date; people?: boolean; lineups?: boolean } = {}): Promise<MemberYear> {
  try {
    const bounds = year === 'all' ? null : showYearBounds(year)
    const columns = `id, title, date_time, time_local, venue, city, poster_url, show_artists, ${VENUE_PLACE_EMBED}${people ? `, people:rsvps(id, name, status, user_id, updated_at), ${LINEUP_LINKS}` : ''}${lineups ? `, lineup:show_lineup(${LINEUP_COLUMNS})` : ''}`
    const read = (mine: 'going' | 'costed', start: Date | null, end: Date | null) =>
      readAll<MemberShowRow>((from, to) => {
        const found = db.from('shows')
        let query = mine === 'going'
          ? found.select(`${columns}, going:rsvps!inner(status)`, { count: 'exact' }).eq('going.user_id', userId).eq('going.status', 'going')
          : found.select(`${columns}, costed:show_costs!inner(id)`, { count: 'exact' }).eq('costed.user_id', userId)
        if (start) query = query.gte('date_time', start.toISOString())
        if (end) query = query.lt('date_time', end.toISOString())
        return query.order('date_time').order('id').range(from, to) as unknown as PromiseLike<{ data: MemberShowRow[] | null; error: { message: string } | null; count: number | null }>
      }, (row) => row.id)
    // The year and what is still to come are one open-ended read when they meet, and two only for a year already over.
    const ranges: Array<[Date | null, Date | null]> = !bounds ? [[null, null]]
      : !upcomingFrom ? [[bounds.start, bounds.end]]
      : bounds.end > upcomingFrom ? [[bounds.start < upcomingFrom ? bounds.start : upcomingFrom, null]]
      : [[bounds.start, bounds.end], [upcomingFrom, null]]
    const [rsvps, costs, festivalCosts, found] = await Promise.all([
      readAll<{ show_id: string; status: string }>((from, to) => db.from('rsvps').select('show_id, status', { count: 'exact' }).eq('user_id', userId).order('show_id').range(from, to), (row) => row.show_id),
      readAll<ShowCost>((from, to) => db.from('show_costs').select('*', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id),
      readAll<FestivalCostRow>((from, to) => db.from('festival_costs').select('*, series:show_series(id, slug, name, days:shows(id, date_time))', { count: 'exact' }).eq('user_id', userId).is('series.days.recycled_at', null).order('id').range(from, to), (row) => row.id),
      Promise.all(ranges.flatMap(([start, end]) => [read('going', start, end), read('costed', start, end)])),
    ])
    const festivals = festivalsInPeriod(groupFestivals(festivalCosts), year)
    const statusByShow = new Map<string, string>(rsvps.map((r) => [r.show_id, r.status]))
    const allCosts = costs
    // A Going show with expenses is found twice; the joins that found it are not part of the row.
    const rows = [...new Map(found.flat().map((row) => {
      const { going: _going, costed: _costed, ...show } = row as MemberShowRow & { going?: unknown; costed?: unknown }
      void _going; void _costed
      return [show.id, show as MemberShowRow] as const
    })).values()]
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

type FestivalCostRow = FestivalCost & { series: { id: string; slug: string | null; name: string; days: Array<{ id: string; date_time: string }> | null } | null }

/** The member's festival-wide expenses with their festivals and every live day of each (the festival's year is its first day's). */
function groupFestivals(rows: readonly FestivalCostRow[]): FestivalGroup[] {
  const series = new Map(rows.flatMap((row) => (row.series ? [[row.series_id, { id: row.series.id, slug: row.series.slug, name: row.series.name }] as const] : [])))
  const days = new Map(rows.flatMap((row) => (row.series?.days?.length ? [[row.series_id, row.series.days] as const] : [])))
  return groupFestivalCosts(rows.map(({ series: _series, ...cost }) => { void _series; return cost as FestivalCost }), series, days)
}
