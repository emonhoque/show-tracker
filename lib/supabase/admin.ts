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
 *
 * `auditActorId` names the signed-in member whose request caused a write, so
 * the audit log (MIG-039) records them instead of "System". It grants nothing.
 * Pass only the ID of the verified session. The database reads the header from
 * secret-key requests alone, so a browser cannot use it to name anyone.
 */
export function createSupabaseAdminClient({ auditActorId }: { auditActorId?: string } = {}) {
  const { url, secretKey } = getSupabaseServerEnv()
  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
    ...(auditActorId ? { global: { headers: { 'x-audit-actor': auditActorId } } } : {}),
  })
}
