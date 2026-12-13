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

export function installDemoNetworkGuard(target: typeof globalThis = globalThis) {
  const holder = target as typeof globalThis & { [GUARD]?: true }
  if (holder[GUARD]) return
  const original = target.fetch.bind(target)
  holder[GUARD] = true
  target.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (!isAllowedDemoFetch(input)) throw new TypeError(DEMO_NETWORK_DISABLED)
    return original(input, init)
  }) as typeof fetch
}
