import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { getSupabaseServiceEnv } from './env'
import { assertV2SupabaseEnv } from './project-guard'

/**
 * Service-role client. Bypasses RLS.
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
  assertV2SupabaseEnv()
  const { url, serviceRoleKey } = getSupabaseServiceEnv()
  return createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  })
}
