import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { trustedAvatarUrl } from '@/lib/avatar-url'
import { AUDIENCES, AVAILABLE_FEATURES, type AvailableFeature, type AvailableToRow } from '@/lib/feature-access'
import type { FeatureAdmin } from '@/lib/feature-admin'

/** Every feature with who has it, for full administrators (public.admin_features asks again). What this version does not know is left out. */
export async function readFeatures(db: SupabaseClient): Promise<{ members: number; /** Names the state these features are in; a change is only made on the newest. */ revision: string; features: FeatureAdmin[]; /** What the caller sees before members do. */ previews: AvailableFeature[] }> {
  const { data, error } = await db.rpc('admin_features')
  if (error || !data) throw error ?? new Error('No answer about the features')
  const { members, revision, features, previews } = data as { members: number; revision: string; features: FeatureAdmin[]; previews?: string[] }
  return {
    members, revision, previews: AVAILABLE_FEATURES.filter((id) => previews?.includes(id)),
    features: AVAILABLE_FEATURES.flatMap((id) => features.filter((row) => row.feature === id && AUDIENCES.includes(row.audience)))
      .map((row) => ({ ...row, selected: row.selected.map((member) => ({ ...member, avatar_url: trustedAvatarUrl(member.avatar_url) })) })),
  }
}

/** The one line on a feature's own page: who has it. Null when it cannot be read. */
export async function readAvailableTo(db: SupabaseClient, feature: AvailableFeature): Promise<AvailableToRow | null> {
  try {
    const row = (await readFeatures(db)).features.find((one) => one.feature === feature)
    return row ? { audience: row.audience, selected: row.selected.length } : null
  } catch { return null }
}
