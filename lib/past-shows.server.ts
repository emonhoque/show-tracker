import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { normalizeSearchText } from '@/lib/search'
import { matchesShowSearch, type PastRsvpFilter, type SearchableShow } from '@/lib/show-list-filters'
import { readAll } from '@/lib/statistics-read'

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
  const rows = await readAll<SearchableShow & { id: string }>((from, to) => supabase
    .from('shows')
    .select('id, title, venue, city, show_artists', { count: 'exact' })
    .lt('date_time', now)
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
    .filter((show) => answers === null || (rsvp === 'none' ? !answers.has(show.id) : answers.get(show.id) === rsvp))
    .map((show) => show.id)
}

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
