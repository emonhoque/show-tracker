// MAINT-01 onboarding gate (DEC-137). Every member must choose a username. Members who have none (existing accounts
// at deployment, or any account that skipped setup) are sent to /auth/username on their next page request.
//
// This is a navigation step, not an authorization control: it decides which page renders, never what data a request
// may read or write (RLS does that). It reads `profiles.username` through the member's own session, never JWT
// metadata, and remembers a verified answer in an HttpOnly cookie keyed to the account, so each page load does not
// repeat the query. A different account on the same device does not match the cookie and is checked afresh.

export const USERNAME_GATE_COOKIE = 'st-username'
export const USERNAME_ONBOARDING_PATH = '/auth/username'

const VERSION = 'v1'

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
  return true
}
