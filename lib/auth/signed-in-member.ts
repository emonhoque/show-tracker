import 'server-only'
import { cache } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { createSupabaseServerClient } from '@/lib/supabase/server'

/**
 * The member whose session this request carries, by the signed token the proxy has just refreshed and checked, for what the application
 * shell reads through that member's own row-level security. Checked once per render: everything that asks shares the answer.
 */
export const signedInMember = cache(async (): Promise<{ supabase: SupabaseClient; userId: string } | null> => {
  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub || claims.is_anonymous === true || !hasPrimaryCredential(claims)) return null
  return { supabase, userId: claims.sub }
})
