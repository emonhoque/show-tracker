/**
 * Paths reachable without a session.
 * - /auth/*      sign-in, sign-up, password recovery, OAuth/email callbacks
 * - /api/cron/*  trusted scheduled jobs; each route verifies CRON_SECRET itself
 * - /api/badges/backfill  operator job, this exact path only; it verifies CRON_SECRET itself
 */
const PUBLIC_PATH_PREFIXES = ['/auth/', '/api/cron/']
const SECRET_AUTHENTICATED_PATHS = new Set(['/api/badges/backfill'])

/**
 * The development-only UI Kit (app/dev/ui-kit) renders synthetic data and no
 * private information, so under `next dev` it is reachable without signing in.
 * NODE_ENV is "production" in every build and deployment (including Vercel
 * Preview), where the proxy and the pages return 404.
 */
export const UI_KIT_ROOT = '/dev/ui-kit'

export function isUiKitPath(pathname: string): boolean {
  return pathname === UI_KIT_ROOT || pathname.startsWith(`${UI_KIT_ROOT}/`)
}

export function isPublicPath(pathname: string): boolean {
  if (isUiKitPath(pathname)) return process.env.NODE_ENV === 'development'
  return pathname === '/auth' || SECRET_AUTHENTICATED_PATHS.has(pathname) || PUBLIC_PATH_PREFIXES.some((p) => pathname.startsWith(p))
}

/** An invitation link's token, as the signup action accepts it. */
const INVITATION_TOKEN = /^[a-f0-9]{64}$/

/**
 * Pages a signed-in member is sent Home from (MAINT-15, DEC-273): sign-in, and sign-up without an invitation token. An
 * invitation link stays reachable, so one opened where another account is signed in is not lost. Forgot password,
 * reset password, email confirmation, the callbacks and onboarding are never guest-only: a signed-in member uses
 * forgot password to change a password. Page requests only: the forms on these pages post back to them.
 */
export function isGuestOnlyRequest(method: string, url: { pathname: string; searchParams: URLSearchParams }): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false
  if (url.pathname === '/auth/login') return true
  return url.pathname === '/auth/signup' && !INVITATION_TOKEN.test(url.searchParams.get('token') ?? '')
}
