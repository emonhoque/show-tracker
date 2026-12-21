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
