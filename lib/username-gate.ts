// MAINT-01 onboarding gate (DEC-137). Every member must finish profile setup and choose a username. A member whose
// setup is incomplete is sent to /auth/setup-profile (where new accounts also choose their username); a member who
// finished setup but has no username (existing accounts at deployment) is sent to /auth/username. Both apply on the
// next page request, however it is reached: sign-in, a link or a typed URL such as /my-profile/recap (B-63).
//
// This is a navigation step, not an authorization control: it decides which page renders, never what data a request
// may read or write (RLS does that). It reads `profiles.username` through the member's own session, never JWT
// metadata for the username, and remembers a verified answer in an HttpOnly cookie keyed to the account, so each page
// load does not repeat the checks. A different account on the same device does not match the cookie and is checked
// afresh. Setup completion is the `profile_setup_complete` user-metadata flag the sign-in redirect already uses
// (lib/auth/onboarding.ts); a token that does not show it is confirmed against the current user record before any
// redirect, because a token issued before setup finished still carries the old value (no loop).

import { isLegalPath } from '@/lib/supabase/public-paths'

export const USERNAME_GATE_COOKIE = 'st-username'
export const USERNAME_ONBOARDING_PATH = '/auth/username'
export const PROFILE_SETUP_PATH = '/auth/setup-profile'

// v2 (B-63): the cookie now also records finished profile setup, so v1 cookies are checked once more.
const VERSION = 'v2'

/** Whether the account has finished profile setup (the flag the sign-in redirect uses). */
export const isProfileSetupComplete = (metadata: Record<string, unknown> | null | undefined): boolean =>
  metadata?.profile_setup_complete === true

export const usernameGateValue = (userId: string) => `${VERSION}:${userId}`

export function usernameGateCookie(userId: string) {
  return {
    name: USERNAME_GATE_COOKIE,
    value: usernameGateValue(userId),
    options: { httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 30 },
  }
}

/**
 * Whether a request may be sent to username onboarding: page navigations only. API routes (including the ones that
 * finish onboarding), authentication pages (sign-out, callbacks, the onboarding page itself) and non-GET requests
 * (server actions) are never redirected, so there is no loop and signing out always works.
 */
export function isUsernameGatedRequest(method: string, pathname: string): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false
  if (pathname.startsWith('/api/')) return false
  if (pathname === '/auth' || pathname.startsWith('/auth/')) return false
  if (pathname === '/dev' || pathname.startsWith('/dev/')) return false
  if (pathname === '/offline' || pathname === '/manifest.webmanifest') return false
  // The privacy policy and terms of service stay readable while onboarding is unfinished.
  if (isLegalPath(pathname)) return false
  return true
}
