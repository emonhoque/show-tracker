// Show Tracker calendar gateway (FT-0053, B-85, DEC-224). A Cloudflare Worker, deployed by the owner (README.md).
//
// Why it exists. A calendar application (Google, Apple, Outlook) can only be given a URL: it cannot sign in and cannot send
// a header. The credential of a personal subscription therefore has to be in that URL, and a URL served by the application's
// own host is written, path and query included, to that host's request logs. This gateway moves the credential out of the
// application's URL space. The member's subscription URL points at THIS hostname; the gateway reads the token from its path
// and calls the application's one fixed feed route with the token in an Authorization header. The application never sees,
// serves or logs a URL with the credential in it.
//
// What it does, and nothing else:
//   GET or HEAD /feed/<43 token characters>.ics  ->  GET <UPSTREAM_ORIGIN>/api/calendar/feed with
//   `Authorization: Bearer <token>`. A fresh upstream request: no incoming path, query, cookie, referrer or other header is
//   forwarded, redirects are refused, nothing is cached in either direction.
//   The upstream calendar is returned with fixed headers. Every failure is a bodiless answer that reveals nothing: an
//   unknown, replaced or revoked token and a malformed path look the same (404); an upstream fault is 503.
//
// It holds no secret, no database access and no state, and it never logs: this file contains no console call and the
// accompanying wrangler.toml turns Workers Logs off. Tests: tests/shows-and-attendance/calendar-feed.test.mjs.

const FEED_PATH = /^\/feed\/([A-Za-z0-9_-]{43})\.ics$/
const UPSTREAM_PATH = '/api/calendar/feed'

const baseHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow',
}

const empty = (status, extra = {}) => new Response(null, { status, headers: { ...baseHeaders, ...extra } })

/** The application's origin, from UPSTREAM_ORIGIN: https (plain http only for a loopback test), nothing else in it. */
function upstreamOrigin(value) {
  try {
    const url = new URL(value)
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    const secure = url.protocol === 'https:' || (url.protocol === 'http:' && loopback)
    if (!secure || url.username || url.password || url.search || url.hash || url.pathname !== '/') return null
    return url.origin
  } catch {
    return null
  }
}

/** The whole gateway. `upstreamFetch` is injectable so the tests need no network. */
export async function handle(request, env, upstreamFetch = fetch) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return empty(405, { Allow: 'GET, HEAD' })

  const token = FEED_PATH.exec(new URL(request.url).pathname)?.[1]
  if (!token) return empty(404)

  const origin = upstreamOrigin(env?.UPSTREAM_ORIGIN)
  if (!origin) return empty(503)

  let upstream
  try {
    upstream = await upstreamFetch(origin + UPSTREAM_PATH, {
      method: 'GET',
      headers: { Authorization: 'Bearer ' + token, Accept: 'text/calendar', 'User-Agent': 'show-tracker-calendar-gateway' },
      redirect: 'manual',
      // Cloudflare: never serve or store this subrequest from its cache.
      cf: { cacheTtl: 0, cacheEverything: false },
    })
  } catch {
    return empty(503, { 'Retry-After': '300' })
  }

  if (upstream.status === 401 || upstream.status === 404) {
    await upstream.body?.cancel()
    return empty(404)
  }
  if (upstream.status !== 200 || !(upstream.headers.get('content-type') ?? '').toLowerCase().startsWith('text/calendar')) {
    await upstream.body?.cancel()
    return empty(503, { 'Retry-After': '300' })
  }

  return new Response(request.method === 'HEAD' ? null : upstream.body, {
    status: 200,
    headers: {
      ...baseHeaders,
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="show-tracker-going.ics"',
    },
  })
}

const gateway = { fetch: (request, env) => handle(request, env) }
export default gateway
