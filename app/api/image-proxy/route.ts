import { NextRequest, NextResponse } from 'next/server'
import { isTrustedBlobHost } from '@/lib/blob-store'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { demoImageProxy } from '@/lib/demo/restrictions'
import { signInNotChecked } from '@/lib/auth/refusal'

// P1-APP-11 / SEC-005: the proxy previously fetched any caller-supplied URL,
// an open SSRF primitive (internal metadata endpoints, localhost services,
// other hosts on the Vercel network). It now:
//   - allows https only;
//   - allows only a fixed set of known image hosts;
//   - rejects IP-literal hostnames (defense in depth if a host is ever
//     mis-added, or a non-allowlisted literal is tried directly);
//   - follows redirects manually, re-validating every hop (max 3);
//   - requires a raster image response, with a time limit and a size cap.
// G-28 (defense in depth, Bundle 3; SEC-005 stays closed):
//   - the handler itself confirms a member session with the Auth server (the proxy only verifies the token's signature, so
//     a revoked but unexpired token passed, and the handler would have served any caller if it were ever reached directly);
//   - the response is cacheable by the member's own browser only (`private`), never by a shared cache: this is an
//     authenticated endpoint, and the proxy's "authenticated API responses are never cached" rule applies to it;
//   - only raster formats are returned, with nosniff: an upstream file that is not a plain image (SVG can carry script) is
//     never served from this origin, whatever it claims to be;
//   - an upstream failure is reported as 404 or 502, never as the upstream's own status.

const ALLOWED_HOSTS = [
  'i.scdn.co',
  'mosaic.scdn.co',
] as const

/** Formats the application shows. Spotify serves JPEG; uploads are JPEG, PNG or WebP. SVG is deliberately absent. */
const RASTER_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
const MAX_URL_LENGTH = 2048
const MAX_REDIRECTS = 3
const FETCH_TIMEOUT_MS = 8000
const MAX_BYTES = 15 * 1024 * 1024 // 15 MiB

function isAllowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  if ((ALLOWED_HOSTS as readonly string[]).includes(host)) return true
  // Only the trusted Blob store, never an arbitrary Blob store (anyone can create one).
  return isTrustedBlobHost(host)
}

/** True if `hostname` is an IPv4 or IPv6 literal (vs. a DNS name). */
function isIpLiteral(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '') // strip IPv6 brackets
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
  if (ipv4.test(host)) return true
  // IPv6: contains a colon and only hex digits / colons (loose but sufficient
  // to reject literals like ::1, fe80::1, ::ffff:127.0.0.1).
  if (host.includes(':') && /^[0-9a-fA-F:]+$/.test(host)) return true
  return false
}

/** Validates a candidate URL (original request or a redirect hop). */
function validateImageUrl(raw: string): URL | null {
  if (raw.length > MAX_URL_LENGTH) return null
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (isIpLiteral(parsed.hostname)) return null
  if (!isAllowedHost(parsed.hostname)) return null
  return parsed
}

export async function GET(request: NextRequest) {
  // Demo Mode (TD-01b): only the demo's own posters, by redirect; nothing is fetched from outside.
  const demo = demoImageProxy(request.nextUrl.searchParams.get('url'))
  if (demo) return demo
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) {
    return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } })
  }
  const url = request.nextUrl.searchParams.get('url')
  if (!url) {
    return NextResponse.json({ error: 'Missing url parameter' }, { status: 400 })
  }

  let target = validateImageUrl(url)
  if (!target) {
    return NextResponse.json({ error: 'URL not allowed' }, { status: 403 })
  }

  try {
    let response: Response | null = null
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      response = await fetch(target.toString(), {
        redirect: 'manual',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { Accept: 'image/*' },
      })

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location')
        if (!location || hop === MAX_REDIRECTS) {
          return NextResponse.json({ error: 'Too many redirects' }, { status: 502 })
        }
        const nextTarget = validateImageUrl(new URL(location, target).toString())
        if (!nextTarget) {
          return NextResponse.json({ error: 'Redirect target not allowed' }, { status: 403 })
        }
        target = nextTarget
        continue
      }
      break
    }

    if (!response || !response.ok) {
      return NextResponse.json({ error: 'Could not load image' }, { status: response?.status === 404 ? 404 : 502 })
    }

    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
    if (!RASTER_TYPES.has(contentType)) {
      return NextResponse.json({ error: 'Not an image' }, { status: 415 })
    }

    const contentLength = Number(response.headers.get('content-length') || 0)
    if (contentLength > MAX_BYTES) {
      return NextResponse.json({ error: 'Image too large' }, { status: 413 })
    }

    if (!response.body) {
      return NextResponse.json({ error: 'Empty response' }, { status: 502 })
    }

    const chunks: Uint8Array[] = []
    let total = 0
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.length
      if (total > MAX_BYTES) {
        return NextResponse.json({ error: 'Image too large' }, { status: 413 })
      }
      chunks.push(chunk)
    }
    const buffer = Buffer.concat(chunks)

    return new NextResponse(buffer, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'private, max-age=86400',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      },
    })
  } catch {
    return NextResponse.json({ error: 'Could not load image' }, { status: 500 })
  }
}
