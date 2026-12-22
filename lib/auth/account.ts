import 'server-only'
import { cache } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { memberPath } from '@/lib/entities'
import { readIntroductionStatus, type IntroductionStatus } from '@/lib/introduction'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { normalizeThemePreferences, type ThemePreferences } from '@/lib/theme-registry'
import { exploreGuidesFor } from '@/lib/explore/load'
import { readExploreEnabled } from '@/lib/explore/enabled.server'
import { readCompanionNav } from '@/lib/companion/read.server'
import type { CompanionNavEvent } from '@/lib/companion/navigation'

export interface AccountIdentity {
  /** The member's own account id: names this device's per-account storage (recently viewed). Never another member's. */
  id: string
  displayName: string | null
  avatarUrl: string | null
  /** The member's own community profile (what other members see), by username when set. Null when it could not be read. */
  profileHref?: string | null
  /** The member's username, shown under the name in the account menu; null until chosen. */
  username?: string | null
  /** The account's saved appearance, from the same profile read (so the browser need not ask again on every load). */
  preferences?: ThemePreferences
}

export interface AccountShell {
  member: AccountIdentity | null
  /** The one-time introduction (MAINT-16); null without a session. */
  introduction: IntroductionStatus | null
  /** Companions whose window is open or opens within a day (FT-0172, FT-0174); empty without a session. */
  companion: CompanionNavEvent[]
  /** When the shell was read (epoch ms): the server's clock for the first, hydration-safe companion decision. */
  readAt: number
  /** Whether the account is an administrator, for drawing controls only (components/account/AccountStatus.tsx); null when unknown. */
  isAdmin: boolean | null
  /** Whether an administrator has made Explore Show Tracker available (off by default; false when unknown or without a session). */
  exploreEnabled: boolean
}

// Checked once per render: the shell and the companion navigation ask in the same render, and one check answers both.
const signedInMember = cache(async (): Promise<{ supabase: SupabaseClient; userId: string } | null> => {
  const supabase = await createSupabaseServerClient()
  const { data } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (!claims?.sub || claims.is_anonymous === true || !hasPrimaryCredential(claims)) return null
  return { supabase, userId: claims.sub }
})

/**
 * Whether Explore Show Tracker is on, read once per render for the signed-in member: the shell, Home and the Explore pages all ask in the same
 * render, and one read answers them all (like readAdminStatus). Unknown counts as off.
 */
export const readExploreEnabledOnce = cache(async (userId: string): Promise<boolean> => {
  // No guide is published at all: Explore cannot be offered, so even the setting is not read (the catalog is a static file).
  if (!exploreGuidesFor(true).guides.length) return false
  const session = await signedInMember()
  return session && session.userId === userId ? readExploreEnabled(session.supabase) : false
})

/** The member's own profile row under RLS: name, photo and the address of their community profile. A failed read throws. */
async function readAccountIdentity(supabase: SupabaseClient, userId: string): Promise<AccountIdentity> {
  const { data, error } = await supabase.from('profiles').select('display_name, avatar_url, username, theme_id, appearance_mode').eq('id', userId).maybeSingle()
  if (error) throw new Error(error.message)
  return {
    id: userId,
    displayName: typeof data?.display_name === 'string' && data.display_name.trim() ? data.display_name.trim() : null,
    avatarUrl: typeof data?.avatar_url === 'string' && data.avatar_url ? data.avatar_url : null,
    username: typeof data?.username === 'string' && data.username ? data.username : null,
    profileHref: data ? memberPath({ userId, username: typeof data.username === 'string' ? data.username : null }) : null,
    ...(data ? { preferences: normalizeThemePreferences(data) } : {}),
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
 * Whether the account is an administrator. app_admins has no authenticated grant, so it is read with the admin client, for this
 * one verified account and this one column (as GET /api/profile does). It only decides which controls are drawn; every
 * administrator route checks again on the server. Any failure is "unknown" (null), and the page then asks the server itself.
 */
export const readAdminStatus = cache(async (userId: string): Promise<boolean | null> => {
  try {
    const { data, error } = await createSupabaseAdminClient().from('app_admins').select('user_id').eq('user_id', userId).maybeSingle()
    return error ? null : Boolean(data)
  } catch {
    return null
  }
})

/**
 * The member's companion navigation entries, read once per request: the shell and the companion hub page ask for the same
 * list in the same render, and this answers both with one read. Without a session, or on a failed read, the list is empty.
 */
export const readSharedCompanionNav = cache(async (): Promise<CompanionNavEvent[]> => {
  try {
    const session = await signedInMember()
    return session ? await readCompanionNav(session.supabase, session.userId, new Date()) : []
  } catch {
    return []
  }
})

/**
 * Everything the application shell needs about the signed-in account, from one verified session: the identity above,
 * the one-time introduction status, the companions for the conditional navigation entry and the administrator status, read in parallel. Each read
 * fails on its own (identity null, status unknown, no companion).
 */
export async function getAccountShell(): Promise<AccountShell> {
  const readAt = Date.now()
  try {
    const session = await signedInMember()
    if (!session) return { member: null, introduction: null, companion: [], readAt, isAdmin: null, exploreEnabled: false }
    const [member, introduction, companion, admin, exploreEnabled] = await Promise.all([
      readAccountIdentity(session.supabase, session.userId).catch(() => null),
      readIntroductionStatus(session.supabase, session.userId),
      readSharedCompanionNav(),
      readAdminStatus(session.userId),
      readExploreEnabledOnce(session.userId),
    ])
    // Row-level security answers the profile read only for an active member (SEC-041 (c)): without that row the status is not used.
    return { member, introduction, companion, readAt, isAdmin: member?.preferences ? admin : null, exploreEnabled }
  } catch {
    return { member: null, introduction: null, companion: [], readAt, isAdmin: null, exploreEnabled: false }
  }
}
