import type { NextRequest } from 'next/server'

/**
 * The origin the browser used to reach this request, for redirects built in the email-link routes.
 *
 * Behind a reverse proxy, `next dev` reports its bind address in `request.nextUrl.origin` (for example
 * `https://localhost:3100`), so a redirect from `/auth/confirm` would leave the proxied development hostname (B-132).
 * Outside production, and only for a host listed in NEXT_DEV_ALLOWED_ORIGINS (the same per-machine list that admits
 * that host to the development server), the forwarded host is used. In production, and for any other host, the result
 * is exactly `request.nextUrl.origin`, so production behaviour does not change.
 */
export function publicOrigin(request: NextRequest, env: Record<string, string | undefined> = process.env): string {
  const fallback = request.nextUrl.origin
  if (env.NODE_ENV === 'production') return fallback
  const allowed = (env.NEXT_DEV_ALLOWED_ORIGINS ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean)
  const host = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim().toLowerCase()
  if (!host || !allowed.includes(host)) return fallback
  const protocol = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim() === 'http' ? 'http' : 'https'
  return `${protocol}://${host}`
}
