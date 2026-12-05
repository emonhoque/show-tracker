import { NextRequest, NextResponse } from 'next/server'
import { isTrustedBlobHost } from '@/lib/blob-store'

// P1-APP-11 / SEC-005: the proxy previously fetched any caller-supplied URL,
// an open SSRF primitive (internal metadata endpoints, localhost services,
// other hosts on the Vercel network). It now:
//   - allows https only;
//   - allows only a fixed set of known image hosts;
//   - rejects IP-literal hostnames (defense in depth if a host is ever
//     mis-added, or a non-allowlisted literal is tried directly);
//   - follows redirects manually, re-validating every hop (max 3);
//   - requires an image/* response, with a time limit and a size cap.

const ALLOWED_HOSTS = [
  'i.scdn.co',
  'mosaic.scdn.co',
] as const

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
      return NextResponse.json({ error: 'Failed to fetch image' }, { status: response?.status || 502 })
    }

    const contentType = response.headers.get('content-type') || ''
    if (!contentType.toLowerCase().startsWith('image/')) {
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
        'Cache-Control': 'public, max-age=86400',
      },
    })
  } catch {
    return NextResponse.json({ error: 'Failed to proxy image' }, { status: 500 })
  }
}
