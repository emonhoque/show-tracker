/**
 * Renewing an expired session without signing anybody out by accident (SEC-050).
 *
 * When a page comes back after an hour it asks for many things at once, and every one of those requests tries to renew the same
 * session. Supabase Auth lets one renewal at a time through and answers the others with 409 once they have waited too long. The client
 * library reads any answer that is not a server error as "this session is over": it deletes the cookies, and a member with a perfectly
 * good session is signed out. A server error or a lost connection is instead repeated for up to 30 seconds while the page waits.
 *
 * This puts one rule in front of the library: only a real answer from Auth ends a session.
 * - 409, a server error or no answer: the renewal is asked again after a short, uneven pause, within RENEW_WITHIN_MS. Repeating it is
 *   safe: Auth hands every holder of the same just-used token the same current session (its reuse rules are unchanged).
 * - "Too many requests" (429): not asked again, which would only add to them.
 * - Still no decision: `unavailable` is set. The caller keeps the cookies and lets nobody in: the request has no session, exactly as if it
 *   had been refused, but the next one can renew it.
 * - Any other answer, a refused, revoked or used-up token above all, passes through untouched and ends the session as before.
 *
 * Everything here belongs to one request. No token is stored, compared, logged or shared between requests.
 */
import { NextResponse } from 'next/server'

/** As long as a member waits for a renewal before being told to try again. */
export const RENEW_WITHIN_MS = 8_000
const PAUSES_MS = [150, 300, 600, 1_200] as const

const isRenewal = (input: RequestInfo | URL, init?: RequestInit) => {
  const { pathname, searchParams } = new URL(input instanceof Request ? input.url : String(input))
  return init?.method === 'POST' && pathname.endsWith('/auth/v1/token') && searchParams.get('grant_type') === 'refresh_token'
}
const undecided = (status: number) => status === 409 || status === 429 || status >= 500

export interface SessionRenewal {
  fetch: typeof fetch
  /** Whether this request's session could not be renewed because Auth did not decide. */
  readonly unavailable: boolean
}

export function sessionRenewal(send: typeof fetch = fetch, within = RENEW_WITHIN_MS): SessionRenewal {
  let unavailable = false
  return {
    get unavailable() { return unavailable },
    async fetch(input, init) {
      if (!isRenewal(input, init)) return send(input, init)
      const until = Date.now() + within
      for (let attempt = 0; ; attempt++) {
        const answer = await send(input, { ...init, signal: AbortSignal.timeout(Math.max(1, until - Date.now())) }).catch(() => null)
        if (answer && !undecided(answer.status)) return answer
        await answer?.body?.cancel().catch(() => {})
        if (answer?.status === 429) break
        const longest = PAUSES_MS[Math.min(attempt, PAUSES_MS.length - 1)]
        const pause = longest * (0.5 + Math.random() / 2)
        if (Date.now() + pause >= until) break
        await new Promise((resolve) => setTimeout(resolve, pause))
      }
      unavailable = true
      // An answer the library does not repeat for another 30 seconds. What it then does to the cookies is ignored (lib/supabase/proxy.ts).
      return Response.json({ code: 'renewal_unavailable', message: 'The session could not be renewed' }, { status: 409 })
    },
  }
}

/**
 * What a request gets whose session could not be checked: nothing of the member's, and no claim that they are signed out. A 401 or the
 * sign-in page would make the app throw away the saved shows and unsaved settings of a member who is still signed in. An address asked
 * for by the router is then loaded in full, which asks again.
 */
export function sessionNotChecked(pathname: string): NextResponse {
  const headers = { 'Cache-Control': 'private, no-store', 'Retry-After': '2' }
  if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'Your sign-in could not be checked. Try again in a moment.' }, { status: 503, headers })
  return new NextResponse(NOT_CHECKED_PAGE, { status: 503, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } })
}
const NOT_CHECKED_PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Try again · Show Tracker</title>
<style>:root{color-scheme:light dark}body{display:grid;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;place-content:center;justify-items:center;font:16px/1.5 system-ui,sans-serif;text-align:center}h1{margin:0;font-size:1.375rem}p{max-width:26rem;margin:8px 0 20px}a{display:inline-flex;align-items:center;min-height:44px;padding:0 20px;border:1px solid;border-radius:10px;color:inherit;font-weight:600;text-decoration:none}</style></head>
<body><h1>This page could not be loaded</h1><p>Your sign-in could not be checked just now. This does not sign you out.</p><a href="">Try again</a></body></html>
`
