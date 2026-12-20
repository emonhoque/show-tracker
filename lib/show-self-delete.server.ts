import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { idChunks } from '@/lib/statistics-read'
import type { ShowSelfDelete } from '@/lib/show-self-delete'

/**
 * Which of these shows the signed-in member added, may still delete themselves, and whether another member's records now
 * block it (public.my_show_self_delete_windows, MIG-088). The answer lists only the caller's own shows; any other show is
 * absent. A failure, or a database that does not have the function yet, means no control: it is never fatal for a read.
 */
export async function readSelfDeleteWindows(supabase: SupabaseClient, showIds: readonly string[]): Promise<Map<string, ShowSelfDelete>> {
  const windows = new Map<string, ShowSelfDelete>()
  if (showIds.length === 0) return windows
  try {
    for (const chunk of idChunks([...new Set(showIds)])) {
      const { data, error } = await supabase.rpc('my_show_self_delete_windows', { p_show_ids: chunk })
      if (error || !Array.isArray(data)) return windows
      for (const row of data as { show_id: string; deletable_until: string; blocked: boolean }[]) {
        windows.set(row.show_id, { until: row.deletable_until, blocked: row.blocked === true })
      }
    }
  } catch {
    return new Map()
  }
  return windows
}
