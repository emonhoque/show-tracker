import type { SupabaseClient } from '@supabase/supabase-js'
import { appYear, showYear, showYearSpan } from '@/lib/show-calendar'
import { VENUE_PLACE_EMBED, type VenuePlace } from '@/lib/place-label'
import { LINEUP_COLUMNS, OWN_PICKS, readAll, logStatisticsError, type JoinedPicks, type StatisticsLineupRow } from '@/lib/statistics-read'
import { LIFECYCLE_COLUMNS, type LifecycleStatus } from '@/lib/show-lifecycle'
import { LINEUP_LINKS, type withCurrentLineupArtists } from '@/lib/show-read'
import type { FestivalCost, ShowCost } from '@/lib/costs'
import { festivalsInPeriod, groupFestivalCosts, type FestivalGroup } from '@/lib/festival-costs'

/**
 * Reads behind My Shows and the spending summary (B-43, B-44). Everything is the signed-in member's own,
 * through their session client: RSVPs and expenses are filtered by their id and also by RLS.
 *
 * A show is in a member's year when its date at its venue falls in that calendar year and the member either
 * has a Going RSVP for it or has recorded an expense on it (regardless of RSVP). A Maybe, a Not Going or
 * no RSVP without an expense is not listed. Expenses are never gated by RSVP, so removing a RSVP or
 * attendance leaves a show with expenses here, and removing its last expense (with no Going RSVP) removes
 * it. `statusByShow` carries the member's answer to each listed show and to each day of the festivals, so a show with expenses is
 * labelled correctly and a festival's expenses know whether a day of it was attended.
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
  lifecycle_status: LifecycleStatus | null
  rescheduled_from: string | null
  time_local: string
  venue: string
  city: string
  venue_place: VenuePlace | null
  venue_time_zone: string | null
  poster_url: string | null
  show_artists: Array<{ artist: string; position: string; image_url?: string }> | null
  /** Only when asked for (`people`): everyone's answers, and the linked artists' current identity. */
  people?: MemberShowRsvp[]
  lineup_links?: Parameters<typeof withCurrentLineupArtists>[0][number]['lineup_links']
  /** Only when asked for (`lineups`), for the spending summary's cost per artist: the lineup and the member's own artist selection. */
  lineup?: StatisticsLineupRow[] | null
  picks?: JoinedPicks
}
type OwnAnswer = Array<{ status: string }> | null
/** A show as it is read: with the member's own answer and expenses, which are answered apart from it. */
type Zone = { time_zone: string | null } | null
type FoundRow = MemberShowRow & { zone: Zone; mine: OwnAnswer; going?: unknown; costs: ShowCost[] | null }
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
  const year = param ? Number(param) : appYear(now)
  return Number.isInteger(year) && year >= 1900 && year <= 2100 ? year : null
}

/**
 * The `or` filter for what can be a show of one year (a day further at each end: the caller keeps the ones dated in it, `showYear`), with everything from `upcomingFrom` on when it is given: one open-ended stretch when the
 * two meet, and two for a year already over. Empty for every year.
 */
export function periodFilter(year: number | 'all', upcomingFrom?: Date): string {
  if (year === 'all') return ''
  const { start: from, end: until } = showYearSpan(year)
  const stretches = !upcomingFrom ? [[from, until]]
    : until > upcomingFrom ? [[from < upcomingFrom ? from : upcomingFrom]]
    : [[from, until], [upcomingFrom]]
  return stretches.map(([start, end]) => (end ? `and(date_time.gte.${start.toISOString()},date_time.lt.${end.toISOString()})` : `date_time.gte.${start.toISOString()}`)).join(',')
}

/**
 * With `upcomingFrom`, the same history also answers which of the member's shows start from then on, whatever the year (FT-0374: My
 * Shows lists every upcoming show). They are returned apart, in `beyond`, so the year's own figures never count another year's show.
 *
 * The shows are found by the member's own Going answers and own expenses, in the database, each once and with those answers and
 * expenses, so nothing waits for a list of ids and a long history asks no more than a short one. `people` adds what the My Shows
 * cards draw (see MemberShowRow).
 */
export async function fetchMemberYear(db: SupabaseClient, userId: string, year: number | 'all', { upcomingFrom, people = false, lineups = false }: { upcomingFrom?: Date; people?: boolean; lineups?: boolean } = {}): Promise<MemberYear> {
  try {
    const when = periodFilter(year, upcomingFrom)
    const columns = `id, title, date_time, ${LIFECYCLE_COLUMNS}, time_local, venue, city, poster_url, show_artists, ${VENUE_PLACE_EMBED}, zone:venues(time_zone), mine:rsvps(status), going:rsvps(status), costs:show_costs(*)${people ? `, people:rsvps(id, name, status, user_id, updated_at), ${LINEUP_LINKS}` : ''}${lineups ? `, lineup:show_lineup(${LINEUP_COLUMNS}), ${OWN_PICKS}` : ''}`
    const [festivalCosts, found] = await Promise.all([
      readAll<FestivalCostRow>((from, to) => db.from('festival_costs').select('*, series:show_series(id, slug, name, days:shows(id, date_time, lifecycle_status, zone:venues(time_zone), mine:rsvps(status)))', { count: 'exact' }).eq('user_id', userId).eq('series.days.mine.user_id', userId).is('series.days.recycled_at', null).order('id').range(from, to), (row) => row.id),
      readAll<FoundRow>((from, to) => {
        let query = db.from('shows').select(columns, { count: 'exact' })
          .eq('mine.user_id', userId).eq('going.user_id', userId).eq('going.status', 'going').eq('costs.user_id', userId)
          .or('going.not.is.null,costs.not.is.null')
        if (lineups) query = query.eq('picks.user_id', userId)
        // A postponed show is still to come, whatever its old date.
        if (when) query = query.or(upcomingFrom ? `${when},lifecycle_status.eq.postponed` : when)
        return query.order('date_time').order('id').range(from, to) as unknown as PromiseLike<{ data: FoundRow[] | null; error: { message: string } | null; count: number | null }>
      }, (row) => row.id),
    ])
    const statusByShow = new Map<string, string>([...found, ...festivalCosts.flatMap((row) => row.series?.days ?? [])]
      .flatMap((show) => (show.mine?.[0] ? [[show.id, show.mine[0].status] as const] : [])))
    const festivals = festivalsInPeriod(groupFestivals(festivalCosts), year)
    // In the order of their ids, as they are stored: it decides between two equal amounts.
    const allCosts = found.flatMap((show) => show.costs ?? []).sort((a, b) => (a.id < b.id ? -1 : 1))
    // The joins that found a show and what they carried are not part of its row.
    const rows = found.map(({ mine: _mine, going: _going, costs: _costs, zone, ...show }): MemberShowRow => { void _mine; void _going; void _costs; return { ...show, venue_time_zone: zone?.time_zone ?? null } })
    rows.sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))
    const isInYear = (show: MemberShowRow) => year === 'all' || showYear(show.date_time, show.venue_time_zone) === year
    const costsOf = (shows: MemberShowRow[]) => {
      const listed = new Set(shows.map((show) => show.id))
      return allCosts.filter((cost) => listed.has(cost.show_id))
    }
    const shows = rows.filter(isInYear)
    // Of the days read further than the year, only what is still ahead belongs to the answer.
    const beyond = upcomingFrom ? rows.filter((show) => !isInYear(show) && (Date.parse(show.date_time) >= upcomingFrom.getTime() || show.lifecycle_status === 'postponed')) : []
    return { ok: true, shows, statusByShow, costs: costsOf(shows), festivals, beyond: { shows: beyond, costs: costsOf(beyond) } }
  } catch (error) {
    logStatisticsError('spending history', error)
    return { ok: false, message: 'Could not load complete spending history' }
  }
}

type FestivalCostRow = FestivalCost & { series: { id: string; slug: string | null; name: string; days: Array<{ id: string; date_time: string; lifecycle_status: LifecycleStatus | null; zone: Zone; mine: OwnAnswer }> | null } | null }

/** The member's festival-wide expenses with their festivals and every live day of each (the festival's year is its first day's). */
function groupFestivals(rows: readonly FestivalCostRow[]): FestivalGroup[] {
  const series = new Map(rows.flatMap((row) => (row.series ? [[row.series_id, { id: row.series.id, slug: row.series.slug, name: row.series.name }] as const] : [])))
  const days = new Map(rows.flatMap((row) => (row.series?.days?.length ? [[row.series_id, row.series.days.map(({ id, date_time, lifecycle_status, zone }) => ({ id, date_time, lifecycle_status, venue_time_zone: zone?.time_zone ?? null }))] as const] : [])))
  return groupFestivalCosts(rows.map(({ series: _series, ...cost }) => { void _series; return cost as FestivalCost }), series, days)
}
