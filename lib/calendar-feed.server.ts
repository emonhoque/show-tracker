import 'server-only'
import type { NextRequest } from 'next/server'

/**
 * A browser request made by this application's own pages. The browser names the page's origin on every request that
 * changes something; anything cross-site, or without either signal, is refused.
 */
export function isSameOriginRequest(request: NextRequest): boolean {
  const origin = request.headers.get('origin')
  const host = (request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host).toLowerCase()
  if (origin && origin !== 'null') {
    try { return new URL(origin).host.toLowerCase() === host } catch { return false }
  }
  return request.headers.get('sec-fetch-site') === 'same-origin'
}
