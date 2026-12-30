import 'server-only'
import { AsyncLocalStorage } from 'node:async_hooks'
import { cache } from 'react'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { isAuthRetryableFetchError, type User } from '@supabase/supabase-js'
import { limitedFetch } from './database-limit'
import { getSupabasePublicEnv } from './env'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { assertV2SupabaseEnv, isDemoMode } from './project-guard'
import { sessionCookieOptions } from './session-cookie'
import { couldNotCheck, markHeld, markUnchecked } from '@/lib/supabase/unchecked'
import { isLeaving, isSuspension } from '@/lib/account-state'

/**
 * Per-request Supabase client acting as the signed-in user.
 * All user-facing reads/writes go through this client so RLS applies.
 * Create a new client for every request; never share one across requests.
 */
/** `heading`: headers for the Data API and the file store only, never for Auth, for the one reader that needs them (lib/accounts/export.server.ts). */
export async function createSupabaseServerClient(heading?: Readonly<Record<string, string>>) {
  assertV2SupabaseEnv('public')
  const cookieStore = await cookies()
  const { url, publishableKey } = getSupabasePublicEnv()

  return createServerClient(url, publishableKey, {
    // Demo Mode (TD-01b): Supabase is answered in-process from the visitor's private synthetic database.
    global: { fetch: isDemoMode() ? demoFetch : heading ? withHeading(heading) : limitedFetch },
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // The proxy refreshes the session on the next request.
        }
      },
    },
  })
}

const withHeading = (heading: Readonly<Record<string, string>>): typeof fetch => (input, init) => {
  if (!/^\/(rest|storage)\/v1\//.test(new URL(input instanceof Request ? input.url : String(input)).pathname)) return limitedFetch(input, init)
  const headers = new Headers(init?.headers)
  for (const [name, value] of Object.entries(heading)) headers.set(name, value)
  return limitedFetch(input, { ...init, headers })
}

/** Demo Mode only: loads the demo adapter on first use, so no other deployment ever imports it. */
const demoFetch: typeof fetch = async (input, init) => (await import('@/lib/demo/supabase.server')).demoServerFetch(input, init)

/** Whether this request's Auth check could not be made (lib/supabase/unchecked.ts). For a reader that has no client of its own. */
export const memberCheckFailed = async (): Promise<boolean> => couldNotCheck(await memberClient())

/**
 * Returns the user verified by the Supabase Auth server, or null.
 * Use this (never a caller-supplied id) as the source of identity.
 * Within one page render the check is made once and shared by everything that asks; every request makes its own.
 */
export async function getAuthenticatedUser(): Promise<{
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>
  user: User | null
}> {
  const { supabase, user } = await verifiedSession()
  return { supabase, user }
}

type MemberClient = ReturnType<typeof createSupabaseServerClient>

/**
 * For a route that answers one request with several reads (app/api/page-answers): they share one client and one Auth check, as the reads
 * of a page render do. It lasts for that one call and is never seen by another request.
 */
const oneRequest = new AsyncLocalStorage<{ client?: MemberClient; verified?: ReturnType<typeof verify> }>()
export const sharingSession = <T>(run: () => T): T => oneRequest.run({}, run)

/** One client and one Auth check per render (React's request cache). Outside a render, as in a route handler, it caches nothing. */
const clientOfRender = cache(() => createSupabaseServerClient())
const memberClient = (): MemberClient => {
  const shared = oneRequest.getStore()
  return shared ? shared.client ??= createSupabaseServerClient() : clientOfRender()
}
const verifiedSession = async () => verifiedSessionOf(await memberClient())

/**
 * Whose session this request carries, by its own signed token (getClaims), without asking the Auth server; null without an ordinary member
 * session. Only for saying whose page this is, so a device never mixes two members: whatever is read for the page is checked by its own reader.
 */
export async function claimedMemberId(): Promise<string | null> {
  return (await claimedMember())?.userId ?? null
}

type ClaimedMember = { supabase: MemberSession['supabase']; userId: string }

/** The same with the client that member's own reads go through, shared with everything else of the render. */
export async function claimedMember(): Promise<ClaimedMember | null> {
  const member = await claimedMemberOrUnchecked()
  return member === 'unchecked' ? null : member
}

/**
 * As claimedMember, and says when nobody could tell whose session it is. Both facts come from one client: outside a render every call has a client of its
 * own, so asking memberCheckFailed() afterwards would ask one that never tried.
 */
export async function claimedMemberOrUnchecked(): Promise<ClaimedMember | 'unchecked' | null> {
  const supabase = await memberClient()
  const { data, error } = await supabase.auth.getClaims()
  if (error && isNoAnswer(error)) markUnchecked(supabase)
  if (isSuspension(error)) markHeld(supabase, 'suspended')
  const claims = data?.claims
  if (isLeaving(claims)) { markHeld(supabase, 'leaving'); return null }
  if (claims?.sub && claims.is_anonymous !== true && hasPrimaryCredential(claims)) return { supabase, userId: claims.sub }
  return couldNotCheck(supabase) ? 'unchecked' : null
}

export type MemberAnswer<T> = { supabase: MemberSession['supabase'] } & ({ user: User; value: T } | { user: null })

export interface MemberSession {
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>
  user: { id: string }
}

/**
 * Runs a member's own reads beside the Auth server's check of the same session, and hands over what they found only when the check
 * has passed; `user` is null, and there is no value, without a verified member session. The reads begin only for a token whose signature and expiry are
 * valid here (getClaims) and that came from an ordinary sign-in; the database checks the same token again under row-level security.
 * Never for writes, the secret key or other services: those wait for the check (getAuthenticatedUser).
 */
export async function readAsMember<T>(read: (session: MemberSession) => Promise<T>): Promise<MemberAnswer<T>> {
  const supabase = await memberClient()
  const checking = verifiedSessionOf(supabase)
  checking.catch(() => {}) // awaited below
  const { data, error } = await supabase.auth.getClaims()
  const claims = data?.claims
  if (error && isNoAnswer(error)) markUnchecked(supabase)
  if (isSuspension(error)) markHeld(supabase, 'suspended')
  if (isLeaving(claims)) markHeld(supabase, 'leaving')
  if (!claims?.sub || claims.is_anonymous === true || !hasPrimaryCredential(claims) || isLeaving(claims)) return { supabase, user: null }
  const reading = read({ supabase, user: { id: claims.sub } })
  reading.catch(() => {}) // awaited below, and only for a verified member
  const { user } = await checking
  if (!user || user.id !== claims.sub) return { supabase, user: null }
  return { supabase, user, value: await reading }
}

/**
 * As getAuthenticatedUser, and also says whether the Auth server could not answer (an outage or a timeout reaching it), so
 * a caller can tell "no session" from "could not check". `unavailable` never grants anything: the user is null either way.
 * The offline copy (FT-0275) uses it to delete a device's copy only when the session is really gone.
 */
export async function readAuthenticatedUser(): Promise<{
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>
  user: User | null
  unavailable: boolean
}> {
  return verify(await createSupabaseServerClient())
}

/** The Auth check of one client, once per render however many readers wait for it. */
const verifiedOfRender = cache((supabase: MemberSession['supabase']) => verify(supabase))
const verifiedSessionOf = (supabase: MemberSession['supabase']) => {
  const shared = oneRequest.getStore()
  return shared ? shared.verified ??= verify(supabase) : verifiedOfRender(supabase)
}

/** An outage, a timeout or "too many requests" (lib/supabase/session-renewal.ts): the Auth server said nothing about the session. */
const isNoAnswer = (error: { status?: number }) => isAuthRetryableFetchError(error) || error.status === 429 || (error.status ?? 0) >= 500

async function verify(supabase: MemberSession['supabase']) {
  const { data, error } = await supabase.auth.getUser()
  if (error) {
    const unavailable = isNoAnswer(error)
    if (unavailable) markUnchecked(supabase)
    if (isSuspension(error)) markHeld(supabase, 'suspended')
    return { supabase, user: null, unavailable }
  }
  if (!data.user || data.user.is_anonymous) return { supabase, user: null, unavailable: false }
  // Only an ordinary sign-in counts (AUTH-D02). A session created by an email link, such as a password recovery
  // session, is verified by the Auth server but is not a member session, so no caller ever sees it as one.
  const { data: claims } = await supabase.auth.getClaims()
  if (claims?.claims.sub !== data.user.id || !hasPrimaryCredential(claims.claims)) return { supabase, user: null, unavailable: false }
  // Planned to be deleted: signed in, but only for the page of that state (lib/accounts/holder.server.ts). The database refuses the rest as well.
  if (isLeaving(data.user)) { markHeld(supabase, 'leaving'); return { supabase, user: null, unavailable: false } }
  return { supabase, user: data.user, unavailable: false }
}
