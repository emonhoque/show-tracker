import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { AUDIENCES, AVAILABLE_FEATURES, type Audience, type AvailableFeature, type FeatureAdmin } from '@/lib/feature-access'

/** Every feature with who has it, for full administrators (public.admin_features asks again). What this version does not know is left out. */
export async function readFeatures(db: SupabaseClient): Promise<{ members: number; features: FeatureAdmin[] }> {
  const { data, error } = await db.rpc('admin_features')
  if (error || !data) throw error ?? new Error('No answer about the features')
  const { members, features } = data as { members: number; features: FeatureAdmin[] }
  return {
    members,
    features: AVAILABLE_FEATURES.flatMap((id) => features.filter((row) => row.feature === id && AUDIENCES.includes(row.audience)))
      .map((row) => ({ ...row, selected: row.selected.map((member) => ({ ...member, avatar_url: trustedAvatarUrl(member.avatar_url) })) })),
  }
}

/** The one line on a feature's own page: who has it. Null when it cannot be read. */
export interface AvailableTo { audience: Audience; selected: number }
export async function readAvailableTo(db: SupabaseClient, feature: AvailableFeature): Promise<AvailableTo | null> {
  try {
    const row = (await readFeatures(db)).features.find((one) => one.feature === feature)
    return row ? { audience: row.audience, selected: row.selected.length } : null
  } catch { return null }
}
