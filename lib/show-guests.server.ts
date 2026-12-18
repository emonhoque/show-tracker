import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { idChunks, readAll } from '@/lib/statistics-read'

/** Guest counts of the Going members of some shows, by show and then member (FT-0315). */
export type ShowGuestCounts = ReadonlyMap<string, ReadonlyMap<string, number>>

/**
 * Reads the guest counts under the member's own session (members read each other's counts, as they read RSVPs). Guests are an extra:
 * a failed read, or a database that has not been given the table yet, shows the shows without them and never fails the page.
 */
export async function readShowGuests(db: SupabaseClient, showIds: readonly string[]): Promise<ShowGuestCounts> {
  const counts = new Map<string, Map<string, number>>()
  try {
    for (const ids of idChunks([...new Set(showIds)])) {
      const rows = await readAll<{ show_id: string; user_id: string; guests: number }>((from, to) => db.from('rsvp_guests')
        .select('show_id, user_id, guests', { count: 'exact' }).in('show_id', ids).order('show_id').order('user_id').range(from, to),
      (row) => `${row.show_id}:${row.user_id}`)
      for (const row of rows) {
        const byMember = counts.get(row.show_id) ?? new Map<string, number>()
        byMember.set(row.user_id, row.guests)
        counts.set(row.show_id, byMember)
      }
    }
  } catch (error) {
    console.error('Guest counts could not be read:', error instanceof Error ? error.message : 'unknown')
    return new Map()
  }
  return counts
}
