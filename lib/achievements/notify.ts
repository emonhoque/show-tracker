import 'server-only'

import type { SupabaseClient } from '@supabase/supabase-js'
import { notificationItems, toAwards, type AwardRow, type NotificationItem } from '@/lib/achievements/present'
import { logStatisticsError } from '@/lib/statistics-read'
import { enrichEarnedSecretArtwork } from '@/lib/badges'
import { recordAchievementNotifications } from '@/lib/notifications/consumers/achievements'

// ---------------------------------------------------------------------------
// Unlock notifications (MAINT-12 §10, R-13). public.claim_badge_notifications() (MIG-040) delivers the signed-in
// member's unseen awards exactly once across tabs and devices and moves their watermark past them in the same
// transaction. Only awards written by the version 1 evaluator outside a backfill are ever unseen, so history, imports
// and administrative backfills never celebrate. The payload is display fields only.
// ---------------------------------------------------------------------------

interface ClaimedRow {
  badge_key: string
  scope_year: number | null
  unlocked_at: string
  achieved_on?: string
  secret_kind?: 'artist' | 'merch'
  secret_name?: string
  secret_image_url?: string
}

export interface ClaimResult {
  /** One consolidated celebration: the highest new tier per track, most prestigious first. */
  items: NotificationItem[]
  /** `key|year` of every award delivered by this claim (the Badges page marks them New). */
  ids: string[]
}

const EMPTY: ClaimResult = { items: [], ids: [] }

/**
 * Claims the caller's unseen awards with their own session. A failure is logged and delivers nothing. With `userId`, what was
 * claimed is also recorded in the member's Notification Center (lib/notifications/consumers/achievements.ts).
 */
export async function claimNotifications(supabase: SupabaseClient, { includeArtwork = true, userId }: { includeArtwork?: boolean; userId?: string } = {}): Promise<ClaimResult> {
  const { data, error } = await supabase.rpc('claim_badge_notifications')
  if (error) {
    logStatisticsError('badge notifications', error)
    return EMPTY
  }
  const rows: ClaimedRow[] = Array.isArray(data?.items) ? data.items : []
  if (!rows.length) return EMPTY
  const projected = rows.map((row): AwardRow => ({
    badge_key: row.badge_key,
    scope_year: row.scope_year ?? null,
    unlocked_at: row.unlocked_at,
    metadata: { v: 1, achievedOn: row.achieved_on ?? null },
    secret_kind: row.secret_kind ?? null,
    secret_name: row.secret_name ?? null,
    secret_description: '',
    secret_image_url: row.secret_image_url ?? null,
  }))
  const awards = toAwards(includeArtwork ? await enrichEarnedSecretArtwork(supabase, projected) : projected)
  const items = notificationItems(awards)
  if (userId) await recordAchievementNotifications(supabase, userId, items)
  return { items, ids: awards.map((award) => award.id) }
}
