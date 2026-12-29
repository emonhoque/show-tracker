import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { limitedFetch } from './database-limit'
import { getSupabaseServerEnv, isDemoMode } from './project-guard'

/**
 * Secret-key client (modern `sb_secret_` key; replaces the legacy service
 * role key). Bypasses RLS.
 *
 * Allowed only for trusted server operations:
 *   - cron jobs (after CRON_SECRET verification)
 *   - Spotify catalog writes (artists, releases)
 *   - what Spotify answered about a favorite artist, song or album (music_references, lib/music-picks.server.ts)
 *   - badge evaluation and backfill
 *   - administrator operations (after an admin check)
 *   - aggregate-only community analytics (never return other users' rows)
 *   - the calendar feed route's one service-only function, which validates a stored credential digest (FT-0053)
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
    global: {
      ...(auditActorId ? { headers: { 'x-audit-actor': auditActorId } } : {}),
      // Demo Mode (TD-01b): answered in-process from the visitor's private synthetic database.
      fetch: isDemoMode() ? demoFetch : limitedFetch,
    },
  })
}

/** Demo Mode only: loads the demo adapter on first use, so no other deployment ever imports it. */
const demoFetch: typeof fetch = async (input, init) => (await import('@/lib/demo/supabase.server')).demoServerFetch(input, init)
