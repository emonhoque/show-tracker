import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeSearchText } from '@/lib/search'
import { matchesMyRsvp, matchesShowSearch, type PastRsvpFilter, type SearchableShow } from '@/lib/show-list-filters'
import { countMonths, type MonthCount } from '@/lib/show-months'
import { goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'
import { readAll } from '@/lib/statistics-read'
import type { Show } from '@/lib/types'

/**
 * The ids of the past shows a member may see that match a search and their own answer, in list order (FT-0345).
 * It reads only what the search needs (title, venue, city, billed artists) from the shows the member's session can
 * already read, so the search never reaches further than the list does today; the page of full rows is read by id after.
 * The match is the page's own rule (`matchesShowSearch`): accent- and case-insensitive text in the title, venue, city or an artist.
 */
export async function matchingPastShowIds(
  supabase: SupabaseClient,
  userId: string,
  { search, rsvp, sort, now }: { search: string; rsvp: PastRsvpFilter; sort: 'soonest' | 'latest'; now: string },
): Promise<string[]> {
  const query = normalizeSearchText(search)
  const rows = await readAll<SearchableShow & { id: string; lifecycle_status: LifecycleStatus | null }>((from, to) => supabase
    .from('shows')
    .select('id, title, venue, city, show_artists, lifecycle_status', { count: 'exact' })
    .lt('date_time', now)
    .or(NOT_POSTPONED)
    .order('date_time', { ascending: sort === 'soonest' })
    .order('id', { ascending: true })
    .range(from, to), (row) => row.id)

  let answers: Map<string, string> | null = null
  if (rsvp !== 'all') {
    const mine = await readAll<{ id: string; show_id: string; status: string }>((from, to) => supabase
      .from('rsvps')
      .select('id, show_id, status', { count: 'exact' })
      .eq('user_id', userId)
      .order('id')
      .range(from, to), (row) => row.id)
    answers = new Map(mine.map((row) => [row.show_id, row.status]))
  }
  return rows
    .filter((show) => matchesShowSearch(show, query))
    .filter((show) => answers === null || (rsvp === 'none' ? !answers.has(show.id) && goesAhead(show) : answers.get(show.id) === rsvp && (rsvp !== 'going' || goesAhead(show))))
    .map((show) => show.id)
}

/** The answers that are about having been there: "Going", and none yet, which can only be given for a show that took place (FT-0293). */
const TOOK_PLACE: ReadonlySet<PastRsvpFilter> = new Set(['going', 'none'])

/** The past list of the database: a postponed show has not passed, whatever its old date. (A plain `neq` would also drop every show without a status.) */
export const NOT_POSTPONED = 'lifecycle_status.is.null,lifecycle_status.neq.postponed'

/** The function is not in this database (the application was deployed before the migration, or the migration was rolled back). */
const FUNCTION_MISSING = new Set(['PGRST202', '42883'])

/**
 * One page of a narrowed Past list and the total number of matches (WS-P, MIG-098). The database function applies the same rule,
 * the member's answer filter, the order and the page in one call, so the cost no longer grows with every past show and each
 * search is one round trip instead of two reads per 500 shows. Where the function is not there (the migration is not applied
 * yet), the previous method runs unchanged: every match is read and the page is cut here. Any other error is thrown.
 */
export async function pastShowPage(
  supabase: SupabaseClient,
  userId: string,
  { search, rsvp, sort, now, offset, limit }: { search: string; rsvp: PastRsvpFilter; sort: 'soonest' | 'latest'; now: string; offset: number; limit: number },
): Promise<{ ids: string[]; total: number }> {
  const { data, error } = await supabase.rpc('search_past_show_ids', { p_search: search, p_rsvp: rsvp, p_sort: sort, p_now: now, p_offset: offset, p_limit: limit })
  if (!error) {
    const rows = (data ?? []) as { id: string; total: number | string }[]
    // An empty page past the end carries no total: the page is empty either way, and the total is read again from page one by the list.
    if (rows.length > 0) return { ids: rows.map((row) => row.id), total: Number(rows[0].total) }
    if (offset === 0) return { ids: [], total: 0 }
    const first = await supabase.rpc('search_past_show_ids', { p_search: search, p_rsvp: rsvp, p_sort: sort, p_now: now, p_offset: 0, p_limit: 1 })
    if (first.error) throw first.error
    return { ids: [], total: Number((first.data as { total: number | string }[] | null)?.[0]?.total ?? 0) }
  }
  if (!FUNCTION_MISSING.has(error.code ?? '')) throw error
  const all = await matchingPastShowIds(supabase, userId, { search, rsvp, sort, now })
  return { ids: all.slice(offset, offset + limit), total: all.length }
}

/** The ids one search_past_show_ids call returns at most when every match is wanted. */
const MATCH_PAGE = 1000

/**
 * What every month of the Past list holds, for the same search and answer filter as the list (V2.2): how many shows, and how
 * many the member went to. The headings and the month index need the whole history, so this reads it, but only a date, the
 * venue's zone (the month is the one the card shows) and the member's own answer per show: no titles, lineups or other members.
 */
export async function pastShowMonths(
  supabase: SupabaseClient,
  userId: string,
  { search, rsvp, now }: { search: string; rsvp: PastRsvpFilter; now: string },
): Promise<MonthCount[]> {
  const matches = async () => {
    const ids = new Set<string>()
    for (let total = 1; ids.size < total;) {
      const found = await pastShowPage(supabase, userId, { search, rsvp, sort: 'latest', now, offset: ids.size, limit: MATCH_PAGE })
      if (found.ids.length === 0) break
      for (const id of found.ids) ids.add(id)
      total = found.total
    }
    return ids
  }
  type Row = { id: string; date_time: string; lifecycle_status: LifecycleStatus | null; venue_zone: { time_zone: string | null } | null; rsvps: { status: Show['myStatus'] }[] }
  const [rows, matching] = await Promise.all([
    readAll<Row>((from, to) => supabase
      .from('shows')
      .select('id, date_time, lifecycle_status, venue_zone:venues(time_zone), rsvps(status)', { count: 'exact' })
      .eq('rsvps.user_id', userId)
      .lt('date_time', now)
      .or(NOT_POSTPONED)
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null; count: number | null }>, (row) => row.id),
    search ? matches() : null,
  ])
  return countMonths(rows
    .map((row) => ({ id: row.id, date_time: row.date_time, lifecycle_status: row.lifecycle_status, venue_time_zone: row.venue_zone?.time_zone ?? null, myStatus: row.rsvps[0]?.status ?? null }))
    .filter((show) => (matching ? matching.has(show.id) : matchesMyRsvp(show, rsvp) && (!TOOK_PLACE.has(rsvp) || goesAhead(show)))))
}
