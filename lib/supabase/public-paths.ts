/**
 * Paths reachable without a session.
 * - /auth/*      sign-in, sign-up, password recovery, OAuth/email callbacks
 * - /api/cron/*  trusted scheduled jobs; each route verifies CRON_SECRET itself
 */
const PUBLIC_PATH_PREFIXES = ['/auth/', '/api/cron/']

/**
 * The development-only UI Kit (app/dev/ui-kit) renders synthetic data and no
 * private information, so under `next dev` it is reachable without signing in.
 * NODE_ENV is "production" in every build and deployment (including Vercel
 * Preview), where this is never public and the page itself returns 404.
 */
const DEV_ONLY_PUBLIC_ROOT = '/dev/ui-kit'

export function isPublicPath(pathname: string): boolean {
  // The kit page and its responsive preview frames (/dev/ui-kit/frame/<name>).
  if (
    process.env.NODE_ENV === 'development' &&
    (pathname === DEV_ONLY_PUBLIC_ROOT || pathname.startsWith(`${DEV_ONLY_PUBLIC_ROOT}/`))
  ) return true
  return pathname === '/auth' || PUBLIC_PATH_PREFIXES.some((p) => pathname.startsWith(p))
}
