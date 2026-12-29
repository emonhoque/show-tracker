/**
 * Paths reachable without a session.
 * - /auth/*      sign-in, sign-up, password recovery, OAuth/email callbacks
 * - /api/cron/*  trusted scheduled jobs; each route verifies CRON_SECRET itself
 * - /api/badges/backfill  operator job, this exact path only; it verifies CRON_SECRET itself
 * - /api/health, /api/health/database  for an outside monitor (HEALTH_PATHS), these exact paths only
 * - /privacy, /terms  the privacy policy and terms of service, these exact paths only (LEGAL_PATHS)
 */
export const CRON_PATH_PREFIX = '/api/cron/'
/**
 * What an availability monitor asks (app/api/health), these exact paths only: "ok" or not, once the owner turned them on, else
 * nothing is there. They are answered without looking at a session.
 */
const HEALTH_PATHS = new Set(['/api/health', '/api/health/database'])
export const isHealthPath = (pathname: string): boolean => HEALTH_PATHS.has(pathname)
const PUBLIC_PATH_PREFIXES = ['/auth/', CRON_PATH_PREFIX]
const SECRET_AUTHENTICATED_PATHS = new Set(['/api/badges/backfill'])

/**
 * The privacy policy and terms of service (app/(legal)). Anyone reads them without signing in or an invitation, including
 * the identity providers that review the application. They hold no member data.
 */
export const LEGAL_PATHS: readonly string[] = ['/privacy', '/terms']

export function isLegalPath(pathname: string): boolean {
  return LEGAL_PATHS.includes(pathname)
}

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
  return pathname === '/auth' || SECRET_AUTHENTICATED_PATHS.has(pathname) || isLegalPath(pathname) || isHealthPath(pathname)
    || PUBLIC_PATH_PREFIXES.some((p) => pathname.startsWith(p))
}

/**
 * Pages a signed-in member is sent Home from (MAINT-15, DEC-273): sign-in and sign-up, an invitation link included
 * (DR-496: it offered a member who is already in to join and to sign in). The link is only not shown, never used: the
 * account is unchanged, and after signing out the same link opens. Forgot password, reset password, email confirmation,
 * the callbacks and onboarding are never guest-only: a signed-in member uses forgot password to change a password. Page
 * requests only: the forms on these pages post back to them.
 */
export function isGuestOnlyRequest(method: string, url: { pathname: string }): boolean {
  if (method !== 'GET' && method !== 'HEAD') return false
  return url.pathname === '/auth/login' || url.pathname === '/auth/signup'
}
