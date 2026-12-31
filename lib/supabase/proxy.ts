import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { limitedFetch } from './database-limit'
import { getSupabasePublicEnv } from './env'
import { assertV2SupabaseEnv, isDemoMode } from './project-guard'
import { CRON_PATH_PREFIX, isGuestOnlyRequest, isPublicPath, isUiKitPath } from './public-paths'
import { sessionCookieOptions } from './session-cookie'
import { sessionNotChecked, sessionRenewal } from './session-renewal'
import { calendarFeedPath } from '@/lib/calendar-subscription'
import { isForAnotherMember, OTHER_MEMBER_HEADER, OTHER_MEMBER_TEXT } from '@/lib/page-member'
import { heldReply } from '@/lib/auth/refusal'
import { HELD_PATHS, isLeaving, isSuspension, type HeldState } from '@/lib/account-state'
import { fetchAppearancePreferences } from '@/lib/auth/appearance'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { appearanceCookie, appearanceCookieName, parseAppearanceCookie } from '@/lib/theme-registry'
import {
  PROFILE_SETUP_PATH, USERNAME_GATE_COOKIE, USERNAME_ONBOARDING_PATH, isProfileSetupComplete, isUsernameGatedRequest,
  usernameGateCookie, usernameGateValue,
} from '@/lib/username-gate'

/** A member whose account is planned to be deleted may still download their own data (app/api/profile/export). */
const EXPORT_PATH = '/api/profile/export'

/**
 * Refreshes the Supabase session cookie and enforces authentication.
 * Identity is verified with getClaims() (JWT signature check), never read
 * from unverified cookie contents.
 */
export async function updateSession(request: NextRequest): Promise<NextResponse> {
  // Refuse every request if the deployment is configured for V1.
  assertV2SupabaseEnv('public')
  const { pathname, search } = request.nextUrl

  // The personal calendar feed (FT-0053) is called by the calendar gateway, which cannot hold a session. This one exact
  // path skips the session; the route then requires the member's calendar credential in the Authorization header and
  // reads nothing else. Every other calendar route needs a session.
  if (pathname === calendarFeedPath) return NextResponse.next({ request })

  // Scheduled jobs (576 calls a day) hold no session either: each route verifies its own secret and answers 401 without it.
  if (pathname.startsWith(CRON_PATH_PREFIX)) return NextResponse.next({ request })

  // Synthetic previews have no session dependency and are absent in production.
  if (isUiKitPath(pathname)) {
    if (isPublicPath(pathname)) return NextResponse.next({ request })
    return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, no-store' } })
  }

  const { url, publishableKey } = getSupabasePublicEnv()
  let response = NextResponse.next({ request })
  // A renewal has a limit of its own; whatever else this asks ends as on the server's other clients.
  const renewal = sessionRenewal(limitedFetch)

  const supabase = createServerClient(url, publishableKey, {
    // Demo Mode (TD-01b): sessions are verified in-process; the demo adapter is loaded only there.
    global: { fetch: isDemoMode() ? (await import('@/lib/demo/proxy-fetch')).demoProxyFetch(request) : renewal.fetch },
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet, headers) {
        // Auth did not say this session is over, so its cookies stay (lib/supabase/session-renewal.ts).
        if (renewal.unavailable) return
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options))
        // No-cache headers supplied by @supabase/ssr whenever auth cookies change.
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value))
      },
    },
  })

  // Do not run code between client creation and getClaims().
  const { data, error } = await supabase.auth.getClaims()
  const claims = data?.claims
  // An ordinary member session is a password or OAuth sign-in. A session an email link created (password recovery,
  // confirmation, magic link) is not one, whatever else it holds, so it reaches nothing here (AUTH-D02).
  const isAuthenticated = Boolean(claims?.sub) && claims?.is_anonymous !== true && hasPrimaryCredential(claims)

  if (!isAuthenticated && !isPublicPath(pathname)) {
    // Nobody is let in, but only an answer from Auth says that a member is signed out.
    if (renewal.unavailable || isAuthRetryableFetchError(error)) return sessionNotChecked(pathname)
    // A session that could not be renewed because its member is suspended: they are told, instead of asked to sign in again.
    if (isSuspension(error)) return withCookies(pathname.startsWith('/api/') ? heldReply('suspended') : toHeld(request, 'suspended'), response)
    if (pathname.startsWith('/api/')) {
      return withCookies(NextResponse.json({ error: 'Unauthorized' }, { status: 401 }), response)
    }
    const loginUrl = request.nextUrl.clone()
    loginUrl.pathname = '/auth/login'
    loginUrl.search = ''
    loginUrl.searchParams.set('next', `${pathname}${search}`)
    const redirect = withCookies(NextResponse.redirect(loginUrl), response)
    if (request.cookies.has(appearanceCookieName)) redirect.cookies.delete(appearanceCookieName)
    return redirect
  }

  // The page that asks was made for the member who was signed in here before: nothing of it runs as this one (DR-554). A renewed session
  // is still stored. Before everything below, so that no page or step of this member's answers it either.
  if (isAuthenticated && claims?.sub && isForAnotherMember(request.headers, claims.sub)) {
    return withCookies(NextResponse.json({ error: OTHER_MEMBER_TEXT, code: 'other_member' }, { status: 412, headers: { [OTHER_MEMBER_HEADER]: '1' } }), response)
  }

  // Planned to be deleted: one page and what it asks for, nothing else. The database refuses this account everything as well.
  if (isAuthenticated && isLeaving(claims) && pathname !== EXPORT_PATH && (!isPublicPath(pathname) || isGuestOnlyRequest(request.method, request.nextUrl))) {
    return withCookies(pathname.startsWith('/api/') ? heldReply('leaving') : toHeld(request, 'leaving'), response)
  }

  const guestOnly = isGuestOnlyRequest(request.method, request.nextUrl)
  if (guestOnly && isSuspension(error)) return withCookies(toHeld(request, 'suspended'), response)

  // Guest-only pages (DEC-273): a signed-in member goes Home, before anything renders. The destination is fixed, so a
  // `next` parameter is never followed. Confirmed with the Auth server, not only the token: a revoked session can still
  // hold a valid token, and sending it Home would loop with Home, which sends it back to sign in.
  if (isAuthenticated && guestOnly) {
    const { data: current, error: refused } = await supabase.auth.getUser()
    if (isSuspension(refused)) return withCookies(toHeld(request, 'suspended'), response)
    if (current.user && !current.user.is_anonymous) {
      const home = request.nextUrl.clone()
      home.pathname = '/'
      home.search = ''
      return withCookies(NextResponse.redirect(home), response)
    }
  }

  // Onboarding (MAINT-01, B-63): a member who has not finished profile setup, or has no username, finishes that first.
  if (isAuthenticated && claims?.sub && isUsernameGatedRequest(request.method, pathname)) {
    const gate = await checkUsernameGate(request, response, supabase, claims.sub, claims.user_metadata as Record<string, unknown> | undefined)
    if (gate.redirect) {
      const onboarding = request.nextUrl.clone()
      onboarding.pathname = gate.redirect === 'setup' ? PROFILE_SETUP_PATH : USERNAME_ONBOARDING_PATH
      onboarding.search = ''
      onboarding.searchParams.set('next', `${pathname}${search}`)
      return withCookies(NextResponse.redirect(onboarding), response)
    }
    response = gate.response
  }

  // Pages only: API routes neither render the document nor need the appearance cookie.
  if (!pathname.startsWith('/api/')) {
    response = await syncAppearanceCookie(request, response, supabase, isAuthenticated ? claims?.sub : undefined)
  }

  // Authenticated API responses are user-specific: never cache them.
  if (pathname.startsWith('/api/')) {
    response.headers.set('Cache-Control', 'private, no-store')
  }

  return response
}

/**
 * Keeps the appearance cookie consistent with the session before the document renders (MAINT-02, SEC-022).
 * - No session: remove any cookie, so a signed-out page never shows a previous member's preferences.
 * - Session user differs from the cookie's user (first login on this device, account switch, stale cookie):
 *   read that member's own preferences once and replace the cookie. The cookie is applied to the request as
 *   well, so the layout that renders this response already sees it.
 * - Otherwise nothing happens (no query). A failed read removes the cookie and the app default renders.
 * Refreshed session cookies already set on `response` are carried over.
 */
async function syncAppearanceCookie(
  request: NextRequest,
  response: NextResponse,
  supabase: Parameters<typeof fetchAppearancePreferences>[0],
  userId: string | undefined,
): Promise<NextResponse> {
  const current = request.cookies.get(appearanceCookieName)?.value
  const parsed = parseAppearanceCookie(current)

  let next: ReturnType<typeof appearanceCookie> | null
  if (userId && parsed?.userId === userId) return response
  if (!userId) {
    if (current === undefined) return response
    next = null
  } else {
    const preferences = await fetchAppearancePreferences(supabase, userId)
    next = preferences ? appearanceCookie(userId, preferences) : null
    if (!next && current === undefined) return response
  }

  if (next) request.cookies.set(next.name, next.value)
  else request.cookies.delete(appearanceCookieName)
  const updated = NextResponse.next({ request })
  response.cookies.getAll().forEach((cookie) => updated.cookies.set(cookie))
  response.headers.forEach((value, key) => {
    // The no-cache headers @supabase/ssr adds when auth cookies change.
    if (['cache-control', 'expires', 'pragma'].includes(key.toLowerCase())) updated.headers.set(key, value)
  })
  if (next) updated.cookies.set(next.name, next.value, next.options)
  else updated.cookies.delete(appearanceCookieName)
  return updated
}

/**
 * Whether the member must finish onboarding first. A cookie keyed to this account short-circuits the check once
 * setup and a username were both seen. Otherwise:
 * - setup: the token's `profile_setup_complete` flag; when the token does not show it, the current user record is
 *   read (a token issued before setup finished is stale). Incomplete redirects to profile setup;
 * - username: `profiles.username` read through the member's own session; none redirects to username onboarding.
 * Both verified sets the cookie. A failed user read, a missing profile row or a failed profile read does not gate (the
 * page shows its own error), so an outage never locks members out of the application.
 */
async function checkUsernameGate(
  request: NextRequest,
  response: NextResponse,
  supabase: ReturnType<typeof createServerClient>,
  userId: string,
  tokenMetadata: Record<string, unknown> | undefined,
): Promise<{ redirect: 'setup' | 'username' } | { redirect: false; response: NextResponse }> {
  if (request.cookies.get(USERNAME_GATE_COOKIE)?.value === usernameGateValue(userId)) return { redirect: false, response }
  if (!isProfileSetupComplete(tokenMetadata)) {
    const { data: current, error: userError } = await supabase.auth.getUser()
    if (userError || current.user?.id !== userId) return { redirect: false, response }
    if (!isProfileSetupComplete(current.user.user_metadata)) return { redirect: 'setup' }
  }
  const { data, error } = await supabase.from('profiles').select('username').eq('id', userId).maybeSingle()
  if (error || !data) return { redirect: false, response }
  if (!data.username) return { redirect: 'username' }
  const cookie = usernameGateCookie(userId)
  response.cookies.set(cookie.name, cookie.value, cookie.options)
  return { redirect: false, response }
}

/** The page for a suspended or leaving member. Both are public and lead nowhere by themselves, so nothing goes round in circles. */
function toHeld(request: NextRequest, state: HeldState): NextResponse {
  const page = request.nextUrl.clone()
  page.pathname = HELD_PATHS[state]
  page.search = ''
  return NextResponse.redirect(page)
}

/** Carry refreshed session cookies and cache headers onto a new response. */
function withCookies(target: NextResponse, source: NextResponse): NextResponse {
  source.cookies.getAll().forEach((cookie) => target.cookies.set(cookie))
  target.headers.set('Cache-Control', 'private, no-store')
  return target
}
