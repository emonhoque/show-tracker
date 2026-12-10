import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fetchProfile } from '@/lib/dashboard/queries'
import { readIntroductionStatus, type IntroductionStatus } from '@/lib/introduction'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { createSupabaseServerClient } from '@/lib/supabase/server'

export interface AccountIdentity {
  displayName: string | null
  avatarUrl: string | null
}

export interface AccountShell {
  member: AccountIdentity | null
  /** The one-time introduction (MAINT-16); null without a session. */
  introduction: IntroductionStatus | null
}

async function signedInMember(): Promise<{ supabase: SupabaseClient; userId: string } | null> {
  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub || claims.is_anonymous === true || !hasPrimaryCredential(claims)) return null
  return { supabase, userId: claims.sub }
}

/**
 * The signed-in member's own name and photo for the account menu, or null without a session.
 * Identity is the verified session's `sub` (the proxy has already refreshed and checked it); the read is the
 * member's own profile row under RLS. A failed read yields the same fallback avatar as a missing profile.
 */
export async function getAccountIdentity(): Promise<AccountIdentity | null> {
  try {
    const session = await signedInMember()
    return session ? await fetchProfile(session.supabase, session.userId) : null
  } catch {
    return null
  }
}

/**
 * Everything the application shell needs about the signed-in account, from one verified session: the identity above
 * and the one-time introduction status, read in parallel. Each read fails on its own (identity null, status unknown).
 */
export async function getAccountShell(): Promise<AccountShell> {
  try {
    const session = await signedInMember()
    if (!session) return { member: null, introduction: null }
    const [member, introduction] = await Promise.all([
      fetchProfile(session.supabase, session.userId).catch(() => null),
      readIntroductionStatus(session.supabase, session.userId),
    ])
    return { member, introduction }
  } catch {
    return { member: null, introduction: null }
  }
}
