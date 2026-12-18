import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { memberPath } from '@/lib/entities'
import { readIntroductionStatus, type IntroductionStatus } from '@/lib/introduction'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { readCompanionNav } from '@/lib/companion/read.server'
import type { CompanionNavEvent } from '@/lib/companion/navigation'

export interface AccountIdentity {
  displayName: string | null
  avatarUrl: string | null
  /** The member's own community profile (what other members see), by username when set. Null when it could not be read. */
  profileHref?: string | null
}

export interface AccountShell {
  member: AccountIdentity | null
  /** The one-time introduction (MAINT-16); null without a session. */
  introduction: IntroductionStatus | null
  /** Companions whose window is open or opens within a day (FT-0172, FT-0174); empty without a session. */
  companion: CompanionNavEvent[]
  /** When the shell was read (epoch ms): the server's clock for the first, hydration-safe companion decision. */
  readAt: number
}

async function signedInMember(): Promise<{ supabase: SupabaseClient; userId: string } | null> {
  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub || claims.is_anonymous === true || !hasPrimaryCredential(claims)) return null
  return { supabase, userId: claims.sub }
}

/** The member's own profile row under RLS: name, photo and the address of their community profile. A failed read throws. */
async function readAccountIdentity(supabase: SupabaseClient, userId: string): Promise<AccountIdentity> {
  const { data, error } = await supabase.from('profiles').select('display_name, avatar_url, username').eq('id', userId).maybeSingle()
  if (error) throw new Error(error.message)
  return {
    displayName: typeof data?.display_name === 'string' && data.display_name.trim() ? data.display_name.trim() : null,
    avatarUrl: typeof data?.avatar_url === 'string' && data.avatar_url ? data.avatar_url : null,
    profileHref: data ? memberPath({ userId, username: typeof data.username === 'string' ? data.username : null }) : null,
  }
}

/**
 * The signed-in member's own name and photo for the account menu, or null without a session.
 * Identity is the verified session's `sub` (the proxy has already refreshed and checked it); the read is the
 * member's own profile row under RLS. A failed read yields the same fallback avatar as a missing profile.
 */
export async function getAccountIdentity(): Promise<AccountIdentity | null> {
  try {
    const session = await signedInMember()
    return session ? await readAccountIdentity(session.supabase, session.userId) : null
  } catch {
    return null
  }
}

/**
 * Everything the application shell needs about the signed-in account, from one verified session: the identity above,
 * the one-time introduction status and the companions for the conditional navigation entry, read in parallel. Each read
 * fails on its own (identity null, status unknown, no companion).
 */
export async function getAccountShell(): Promise<AccountShell> {
  const readAt = Date.now()
  try {
    const session = await signedInMember()
    if (!session) return { member: null, introduction: null, companion: [], readAt }
    const [member, introduction, companion] = await Promise.all([
      readAccountIdentity(session.supabase, session.userId).catch(() => null),
      readIntroductionStatus(session.supabase, session.userId),
      readCompanionNav(session.supabase, session.userId, new Date(readAt)),
    ])
    return { member, introduction, companion, readAt }
  } catch {
    return { member: null, introduction: null, companion: [], readAt }
  }
}
