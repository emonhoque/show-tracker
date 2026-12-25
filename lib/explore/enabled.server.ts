import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Whether the administrator has made Explore Show Tracker available (V2.2 release decision; off by default). Read on the caller's own session
 * through a function any signed-in member may call. An unreadable setting counts as off, so Explore never appears by accident.
 */
export async function readExploreEnabled(db: SupabaseClient): Promise<boolean> {
  try {
    const { data, error } = await db.rpc('feature_enabled', { p_feature: 'explore' })
    return !error && data === true
  } catch { return false }
}
