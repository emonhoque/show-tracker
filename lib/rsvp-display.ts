import 'server-only'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { formatNameForDisplay } from '@/lib/validation'
import type { MemberIdentity, RSVPSummary } from '@/lib/types'
import type { TicketStatus } from '@/lib/tickets'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readChunks } from '@/lib/statistics-read'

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
export async function fetchRsvpMemberIdentities(supabase: SupabaseClient, rows: RawRsvpRow[]) {
  const userIds = Array.from(
    new Set(rows.map((r) => r.user_id).filter((id): id is string => !!id)),
  )
  const profiles = new Map<string, { display_name: string; avatar_url?: string | null; username?: string | null }>()
  if (userIds.length === 0) return profiles

  // Only these columns are ever read: no email, role, or preference fields. The username builds the member link.
  // In chunks, so a show with hundreds of answers never makes one oversized query string; the chunks run side by side.
  await readChunks(userIds, async (ids) => {
    const { data } = await supabase
      .from('profiles')
      .select('id, display_name, avatar_url, username')
      .in('id', ids)
      .overrideTypes<Array<{ id: string; display_name: string; avatar_url?: string | null; username?: string | null }>, { merge: false }>()

    data?.forEach((profile) => profiles.set(profile.id, profile))
  })
  return profiles
}

export function summarizeRsvps(
  rows: RawRsvpRow[],
  profiles: Awaited<ReturnType<typeof fetchRsvpMemberIdentities>>,
  viewerId: string,
  ticketStatuses?: ReadonlyMap<string, TicketStatus>,
  /** This show's guest counts by member (FT-0315); shown for Going members only. */
  guestCounts?: ReadonlyMap<string, number>,
) {
  const rsvps: RSVPSummary = { going: [], maybe: [], not_going: [] }
  let myStatus: RawRsvpRow['status'] | null = null

  for (const row of rows) {
    const profile = row.user_id ? profiles.get(row.user_id) : undefined
    const identity: MemberIdentity = {
      userId: row.user_id,
      displayName: row.user_id ? profile?.display_name ?? 'Member' : formatNameForDisplay(row.name ?? 'Unknown'),
      // Members can write their own row directly, so untrusted hosts never reach other members (L-01).
      avatarUrl: trustedAvatarUrl(profile?.avatar_url),
      ...(row.user_id ? { username: profile?.username ?? null } : {}),
    }
    // Ticket status is community-visible for Going and Maybe only; it belongs to the member, not the RSVP row.
    const ticketStatus = row.user_id && row.status !== 'not_going' ? ticketStatuses?.get(row.user_id) : undefined
    if (ticketStatus) identity.ticketStatus = ticketStatus
    const guests = row.user_id && row.status === 'going' ? guestCounts?.get(row.user_id) : undefined
    if (guests) identity.guests = guests
    if (Object.hasOwn(rsvps, row.status)) rsvps[row.status].push(identity)
    if (row.user_id === viewerId) myStatus = row.status
  }

  return { rsvps, myStatus }
}

/** Legacy rows (pre-V2, unclaimed) show their original name; V2 rows show the profile. */
export function rsvpDisplayName(row: RawRsvpRow, profileNames: Map<string, string>): string {
  if (row.user_id) {
    return profileNames.get(row.user_id) ?? 'Member'
  }
  return formatNameForDisplay(row.name ?? 'Unknown')
}
