import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseServerEnv } from './project-guard'

/**
 * Secret-key client (modern `sb_secret_` key; replaces the legacy service
 * role key). Bypasses RLS.
 *
 * Allowed only for trusted server operations:
 *   - cron jobs (after CRON_SECRET verification)
 *   - Spotify catalog writes (artists, releases)
 *   - badge evaluation and backfill
 *   - administrator operations (after an admin check)
 *   - aggregate-only community analytics (never return other users' rows)
 *
 * Never use it to act on behalf of a user, and never derive the target user
 * from request input without first verifying the session.
 */
export function createSupabaseAdminClient() {
  const { url, secretKey } = getSupabaseServerEnv()
  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  })
}
