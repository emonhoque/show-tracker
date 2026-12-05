import 'server-only'
import { fetchProfile } from '@/lib/dashboard/queries'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export interface AccountIdentity {
  displayName: string | null
  avatarUrl: string | null
}

/**
 * The signed-in member's own name and photo for the account menu, or null without a session.
 * Identity is the verified session's `sub` (the proxy has already refreshed and checked it); the read is the
 * member's own profile row under RLS. A failed read yields the same fallback avatar as a missing profile.
 */
export async function getAccountIdentity(): Promise<AccountIdentity | null> {
  try {
    const supabase = await createSupabaseServerClient()
    const { data } = await supabase.auth.getClaims()
    const claims = data?.claims
    if (!claims?.sub || claims.is_anonymous === true) return null
    return await fetchProfile(supabase, claims.sub)
  } catch {
    return null
  }
}
