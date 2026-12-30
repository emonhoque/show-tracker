import 'server-only'
import { cache } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { memberPath } from '@/lib/entities'
import { readMyFeatures } from '@/lib/feature-access.server'
import { introductionStatusOf, readIntroductionStatus, type IntroductionStatus } from '@/lib/introduction'
import { readOwnAccount, type OwnAccount } from '@/lib/own-account'
import { featureChoices, NO_PARTS, type FeatureChoices, type StudioParts } from '@/lib/features'
import { linkServices, type LinkServices } from '@/lib/link-services'
import { signedInMember } from '@/lib/auth/signed-in-member'
import { readAdminAccess } from '@/lib/admin-access.server'
import type { AdminAccess } from '@/lib/permissions'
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
  /** What the account may administer, for drawing controls only (components/account/AccountStatus.tsx); null when unknown. */
  access: AdminAccess | null
  /** Whether an administrator has made Explore Show Tracker available (off by default; false when unknown or without a session). */
  exploreEnabled: boolean
  /** The optional features the member shows or hides (FT-0384). Display only: unknown hides nothing. */
  features: FeatureChoices
  /** Whether the Journal is on for this member (MIG-137). */
  journal: boolean
  /** Whether Studio is on for this member, and what is in it for them beside the Journal. */
  studio: boolean
  studioParts: StudioParts
  /** Which music service and maps app come first (FT-0286). Unknown is the starting order. */
  links: LinkServices
}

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

/**
 * The member's own profile and preferences rows, read once per render: the shell's name, photo and introduction status, and Home's
 * greeting, checklist and badge watermark all come from this one answer. Rejects when it cannot be read.
 */
export const readOwnAccountOnce = cache(async (userId: string): Promise<OwnAccount> => {
  const session = await signedInMember()
  if (session?.userId !== userId) throw new Error('No member session')
  return readOwnAccount(session.supabase, userId)
})

/** The member's own profile row under RLS: name, photo and the address of their community profile. A failed read throws. */
async function readAccountIdentity(supabase: SupabaseClient, userId: string): Promise<AccountIdentity> {
  const { data, error } = await supabase.from('profiles').select('display_name, avatar_url, username, theme_id, appearance_mode').eq('id', userId).maybeSingle()
  if (error) throw new Error(error.message)
  return identityOf(userId, data)
}

function identityOf(userId: string, data: Omit<NonNullable<OwnAccount['profile']>, 'bio'> | null): AccountIdentity {
  return {
    id: userId,
    displayName: typeof data?.display_name === 'string' && data.display_name.trim() ? data.display_name.trim() : null,
    avatarUrl: typeof data?.avatar_url === 'string' && data.avatar_url ? data.avatar_url : null,
    username: typeof data?.username === 'string' && data.username ? data.username : null,
    profileHref: data ? memberPath({ userId, username: typeof data.username === 'string' ? data.username : null }) : null,
    ...(data ? { preferences: normalizeThemePreferences(data) } : {}),
  }
}

/** A joined read that failed sooner than this was refused, not waited for: its two halves are then asked for one by one, so that one of them can still answer. */
const REFUSED_MS = 1000

async function readIdentityAndIntroduction(supabase: SupabaseClient, userId: string): Promise<[AccountIdentity | null, IntroductionStatus, FeatureChoices, LinkServices]> {
  const asked = Date.now()
  try {
    const { profile, preferences } = await readOwnAccountOnce(userId)
    return [identityOf(userId, profile), introductionStatusOf(preferences), featureChoices(preferences?.feature_visibility), linkServices(preferences)]
  } catch {
    if (Date.now() - asked > REFUSED_MS) return [null, 'unknown', {}, linkServices(null)]
    return Promise.all([readAccountIdentity(supabase, userId).catch(() => null), readIntroductionStatus(supabase, userId), {}, linkServices(null)])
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
    if (!session) return null
    // The page for a missing address is part of every full load, so this shares the shell's read (readOwnAccountOnce) instead of asking again.
    const [member] = await readIdentityAndIntroduction(session.supabase, session.userId)
    return member
  } catch {
    return null
  }
}

/**
 * What the account may administer, asked on its own session (lib/admin-access.server.ts) once per render. It only decides which controls are drawn;
 * every administrative page, request and database function checks again. Any failure is "unknown" (null), and the page then asks the server itself.
 */
export const readAccessOnce = cache(async (userId: string): Promise<AdminAccess | null> => {
  try {
    const session = await signedInMember()
    return session?.userId === userId ? await readAdminAccess(session.supabase) : null
  } catch {
    return null
  }
})

/** Whether the account is a full administrator; null when unknown. */
export const readAdminStatus = async (userId: string): Promise<boolean | null> => (await readAccessOnce(userId))?.administrator ?? null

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
    if (!session) return { member: null, introduction: null, companion: [], readAt, access: null, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: NO_PARTS, links: linkServices(null) }
    const [[member, introduction, features, links], companion, access, exploreEnabled, on] = await Promise.all([
      readIdentityAndIntroduction(session.supabase, session.userId),
      readSharedCompanionNav(),
      readAccessOnce(session.userId),
      readExploreEnabledOnce(session.userId),
      readMyFeatures(session.supabase),
    ])
    // Row-level security answers the profile read only for an active member (SEC-041 (c)): without that row the status is not used.
    return { member, introduction, companion, readAt, access: member?.preferences ? access : null, exploreEnabled, features, journal: on.journal !== 'off', studio: on.studio !== 'off',
      studioParts: { stubs: on.ticket_stubs !== 'off', festivals: on.dream_festivals !== 'off' }, links }
  } catch {
    return { member: null, introduction: null, companion: [], readAt, access: null, exploreEnabled: false, features: {}, journal: false, studio: false, studioParts: NO_PARTS, links: linkServices(null) }
  }
}
