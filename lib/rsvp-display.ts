import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'

export interface RawRsvpRow {
  name: string | null
  status: 'going' | 'maybe' | 'not_going'
  user_id: string | null
}

/**
 * V2 RSVPs carry user_id, not name (RLS grants withhold `name` from
 * authenticated writers — see MIG-006). Resolve display names for a batch
 * of rows with one profiles lookup instead of one per row.
 */
export async function fetchProfileDisplayNames(
  supabase: SupabaseClient,
  rows: RawRsvpRow[],
): Promise<Map<string, string>> {
  const userIds = Array.from(
    new Set(rows.map((r) => r.user_id).filter((id): id is string => !!id)),
  )
  if (userIds.length === 0) return new Map()

  const { data } = await supabase
    .from('profiles')
    .select('id, display_name')
    .in('id', userIds)

  const map = new Map<string, string>()
  data?.forEach((p: { id: string; display_name: string }) => map.set(p.id, p.display_name))
  return map
}

/** Legacy rows (pre-V2, unclaimed) show their original name; V2 rows show the profile. */
export function rsvpDisplayName(row: RawRsvpRow, profileNames: Map<string, string>): string {
  if (row.user_id) {
    return profileNames.get(row.user_id) ?? 'Member'
  }
  return row.name ?? 'Unknown'
}
