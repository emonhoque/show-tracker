// Demo Mode only (TD-01b). The public demo never calls an outside service: no email, Discord, Spotify, Apple Music, Blob
// storage or image fetches. Demo Mode already refuses every integration credential (isDemoMode); this guard is the
// second, independent layer: from server start every outbound fetch is refused, so code that would reach a service
// without credentials (Apple Music's public catalog, the image proxy) fails the way an outage does, and is handled as one.
// The demo's own Supabase client never uses this fetch: it is given lib/demo/supabase-fetch.ts directly.

export const DEMO_NETWORK_DISABLED = 'Network access is disabled in Demo Mode'

const GUARD = Symbol.for('show-tracker.demo-network-guard')

/** Whether the demo server may fetch this address: never, except data: and blob: URLs that stay in this process. */
export function isAllowedDemoFetch(input: string | URL | Request): boolean {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  return href.startsWith('data:') || href.startsWith('blob:')
}

/**
 * Next's own request for the page a server action redirects to (redirect('/auth/login') after Sign out): a GET with
 * Next's RSC header, sent to this deployment's public address so the page can be streamed back with the action's
 * response (next/dist/server/app-render/action-handler.js). It is never sent in Demo Mode either (PRA-008).
 */
export function isActionRedirectFetch(input: string | URL | Request, init?: RequestInit): boolean {
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
  return method === 'GET' && headers.get('rsc') === '1' && !headers.has('next-action')
}

export function installDemoNetworkGuard(target: typeof globalThis = globalThis) {
  const holder = target as typeof globalThis & { [GUARD]?: true }
  if (holder[GUARD]) return
  const original = target.fetch.bind(target)
  holder[GUARD] = true
  target.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (isAllowedDemoFetch(input)) return original(input, init)
    // Answered here, without any network: an empty response that is not the RSC payload Next looks for, so Next sends
    // the redirect for the browser to follow, as it does whenever it cannot stream the page, instead of logging the
    // refusal as a failure.
    if (isActionRedirectFetch(input, init)) return new Response(null, { status: 204 })
    throw new TypeError(DEMO_NETWORK_DISABLED)
  }) as typeof fetch
}
