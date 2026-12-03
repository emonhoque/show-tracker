import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Applies administrator-approved historical identity claims for the signed-in
 * user (database function public.claim_my_legacy_identities, MIG-013).
 * Idempotent and transactional in the database; safe to call on every
 * sign-in. Failure never blocks sign-in.
 */
export async function claimLegacyIdentities(supabase: SupabaseClient): Promise<void> {
  const { error } = await supabase.rpc('claim_my_legacy_identities')
  if (error) {
    console.error('Legacy identity claim failed:', error.code ?? 'unknown')
  }
}
