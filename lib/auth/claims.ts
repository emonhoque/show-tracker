import 'server-only'
import { after } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { reconcileHistoricalAchievements } from '@/lib/achievements/reconcile'
import { badgesAreLookedFor } from '@/lib/feature-access.server'

/**
 * Applies administrator-approved historical identity claims for the signed-in
 * user (database function public.claim_my_legacy_identities, MIG-013).
 * Idempotent and transactional in the database; safe to call on every
 * sign-in. Failure never blocks sign-in.
 *
 * A member who owns claimed identities then has their achievements brought up to date with that history (Bundle 2,
 * DEC-358): after the response, so sign-in never waits for it, and best effort, so a failure is only logged. The work is
 * recorded in the database and repeated by the next sign-in or visit to the achievements page until it completes.
 */
export async function claimLegacyIdentities(supabase: SupabaseClient): Promise<void> {
  const { data, error } = await supabase.rpc('claim_my_legacy_identities')
  if (error) {
    console.error('Legacy identity claim failed:', error.code ?? 'unknown')
    return
  }
  if (data?.status !== 'ok' || !(data.identities_owned > 0)) return
  try {
    const { data: auth } = await supabase.auth.getUser()
    // While badges are off the work stays pending, as after a failure; a later sign-in does it.
    if (auth?.user && await badgesAreLookedFor(supabase)) scheduleReconciliation(auth.user.id)
  } catch {
    // The marker keeps the work pending; nothing here may disturb a sign-in.
  }
}

function scheduleReconciliation(userId: string) {
  const run = () => reconcileHistoricalAchievements(userId).then(() => undefined)
  try {
    after(run)
  } catch {
    // Outside a request (a test or a script) there is nothing to wait for the response with.
    void run()
  }
}
