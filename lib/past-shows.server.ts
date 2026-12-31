import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { matchesMyRsvp, type PastRsvpFilter } from '@/lib/show-list-filters'
import { countMonths, type MonthCount } from '@/lib/show-months'
import { goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'
import { readAll } from '@/lib/statistics-read'
import type { Show } from '@/lib/types'

/** The answers that are about having been there: "Going", and none yet, which can only be given for a show that took place (FT-0293). */
const TOOK_PLACE: ReadonlySet<PastRsvpFilter> = new Set(['going', 'none'])

/** The past list of the database: a postponed show has not passed, whatever its old date. (A plain `neq` would also drop every show without a status.) */
export const NOT_POSTPONED = 'lifecycle_status.is.null,lifecycle_status.neq.postponed'

/**
 * One page of a narrowed Past list and the total number of matches (WS-P, MIG-098). The database function applies the same rule,
 * the member's answer filter, the order and the page in one call, so the cost no longer grows with every past show and each
 * search is one round trip instead of two reads per 500 shows.
 */
export async function pastShowPage(
  supabase: SupabaseClient,
  userId: string,
  { search, rsvp, sort, now, offset, limit }: { search: string; rsvp: PastRsvpFilter; sort: 'soonest' | 'latest'; now: string; offset: number; limit: number },
): Promise<{ ids: string[]; total: number }> {
  const { data, error } = await supabase.rpc('search_past_show_ids', { p_search: search, p_rsvp: rsvp, p_sort: sort, p_now: now, p_offset: offset, p_limit: limit })
  if (error) throw error
  const rows = (data ?? []) as { id: string; total: number | string }[]
  // An empty page past the end carries no total: the page is empty either way, and the total is read again from page one by the list.
  if (rows.length > 0) return { ids: rows.map((row) => row.id), total: Number(rows[0].total) }
  if (offset === 0) return { ids: [], total: 0 }
  const first = await supabase.rpc('search_past_show_ids', { p_search: search, p_rsvp: rsvp, p_sort: sort, p_now: now, p_offset: 0, p_limit: 1 })
  if (first.error) throw first.error
  return { ids: [], total: Number((first.data as { total: number | string }[] | null)?.[0]?.total ?? 0) }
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
