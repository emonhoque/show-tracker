import 'server-only'
import { serviceAnswered } from '@/lib/admin-alerts/services.server'
import {
  isAppleMusicArtistId, parseAppleResults, type AppleMusicCandidate, type AppleSearchKind,
} from '@/lib/apple-music'
import {
  parseAppleReleaseResults, type AppleReleaseCandidate, type AppleReleaseKind, type AppleReleaseQuery,
} from '@/lib/apple-music-release'
import { DEMO_NETWORK_DISABLED } from '@/lib/demo/network-guard'

// MAINT-20: the only code that calls Apple. Two fixed endpoints of the public iTunes Search API (no key, no account, no
// cost). Every outbound request first claims a slot from the shared per-minute budget in the database
// (public.claim_apple_music_request, MIG-050), so the limit holds across every serverless instance; cache hits and requests
// already in flight spend nothing. No user-supplied URL is ever requested: the search term and the identifier are query
// parameters of the fixed endpoints, and the storefront is a validated two-letter code.

const SEARCH_URL = 'https://itunes.apple.com/search'
const LOOKUP_URL = 'https://itunes.apple.com/lookup'

export const APPLE_SERVER = {
  timeoutMs: 6000,
  retryDelayMs: 400,
  /** Per-instance answers (best effort; the database budget is the real limit). */
  cacheMs: 24 * 60 * 60 * 1000,
  cacheEntries: 500,
  limit: 10,
  /** Results per release search (MAINT-21): enough for an artist's versions of one title. */
  releaseLimit: 25,
} as const

export type AppleFailure = { ok: false; status: 429 | 502 | 503; error: string; retry_after?: number }
export type AppleResult<T> = { ok: true; value: T; cached: boolean } | AppleFailure

/**
 * Who is asking: an administrator waiting on the answer (interactive), the artist bulk match (bulk), or the scheduled
 * release matching (background, MAINT-21). The budget gives each a share of the same 15 requests a minute (MIG-051).
 */
export type AppleRequestKind = AppleSearchKind | 'background'

/** Seconds to wait before the request may be sent, 0 to send it now, or null when the budget cannot be consulted. */
export type ClaimSlot = (kind: AppleRequestKind | 'penalty') => Promise<number | null>

interface Deps {
  fetch?: typeof fetch
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

type Raw = { ok: true; body: unknown } | AppleFailure

const BUSY = 'Apple Music is busy. Try again in a moment.'
const UNAVAILABLE = 'Apple Music could not be reached. Try again.'
/** The public demo (TD-01b) refuses every outbound request (lib/demo/network-guard.ts): say so rather than suggest a retry. */
const DEMO_DISCONNECTED = 'Apple Music is not connected in the demo.'

export function createAppleMusicClient(deps: Deps = {}) {
  const doFetch = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const cache = new Map<string, { at: number; body: unknown }>()
  const inflight = new Map<string, Promise<Raw>>()

  const remember = (key: string, body: unknown) => {
    cache.delete(key)
    cache.set(key, { at: now(), body })
    while (cache.size > APPLE_SERVER.cacheEntries) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
  }

  /** One outbound request: claim a slot, send it, classify the answer. A retry claims its own slot. */
  async function send(url: string, kind: AppleRequestKind, claim: ClaimSlot): Promise<Raw> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = await claim(kind)
      if (wait === null) return { ok: false, status: 503, error: 'Apple Music search is not available right now.' }
      if (wait > 0) return { ok: false, status: 429, error: BUSY, retry_after: wait }

      let response: Response
      try {
        response = await doFetch(url, { signal: AbortSignal.timeout(APPLE_SERVER.timeoutMs), cache: 'no-store', headers: { Accept: 'application/json, text/javascript' } })
      } catch (error) {
        if ((error as Error)?.message === DEMO_NETWORK_DISABLED) return { ok: false, status: 503, error: DEMO_DISCONNECTED }
        if (attempt === 0) { await sleep(APPLE_SERVER.retryDelayMs); continue }
        serviceAnswered('apple_music', (error as Error)?.name === 'TimeoutError' ? 'timeout' : 'unavailable')
        return { ok: false, status: 502, error: UNAVAILABLE }
      }
      if (response.status === 403 || response.status === 429) {
        // Apple is rate limiting this client: close the shared budget for a minute and tell the caller when to come back.
        serviceAnswered('apple_music', 'rate_limited')
        const wait = (await claim('penalty').catch(() => null)) ?? 60
        return { ok: false, status: 429, error: BUSY, retry_after: Math.max(1, Math.min(300, wait)) }
      }
      if (response.status >= 500) {
        if (attempt === 0) { await sleep(APPLE_SERVER.retryDelayMs); continue }
        serviceAnswered('apple_music', 'unavailable')
        return { ok: false, status: 502, error: UNAVAILABLE }
      }
      if (!response.ok) return { ok: false, status: 502, error: UNAVAILABLE }
      // Apple labels its JSON "text/javascript": read the text and parse it, never trusting the content type.
      try {
        const text = await response.text()
        if (text.length > 1_000_000) return { ok: false, status: 502, error: UNAVAILABLE }
        const body: unknown = JSON.parse(text)
        serviceAnswered('apple_music', 'works')
        return { ok: true, body }
      } catch {
        serviceAnswered('apple_music', 'bad_response')
        return { ok: false, status: 502, error: UNAVAILABLE }
      }
    }
    return { ok: false, status: 502, error: UNAVAILABLE }
  }

  /** `fresh` skips the stored answer (a daily retry must see what Apple holds today); a request in flight is still shared. */
  async function get(url: string, kind: AppleRequestKind, claim: ClaimSlot, fresh = false): Promise<{ raw: Raw; cached: boolean }> {
    const hit = fresh ? undefined : cache.get(url)
    if (hit && now() - hit.at < APPLE_SERVER.cacheMs) return { raw: { ok: true, body: hit.body }, cached: true }
    const running = inflight.get(url)
    if (running) return { raw: await running, cached: true }
    const request = send(url, kind, claim).then((raw) => {
      if (raw.ok) remember(url, raw.body)
      return raw
    }).finally(() => { inflight.delete(url) })
    inflight.set(url, request)
    return { raw: await request, cached: false }
  }

  return {
    /** Artists matching a name, as Apple's own search ranks them (storefront US, music artists only). */
    async searchArtists(term: string, kind: AppleSearchKind, claim: ClaimSlot): Promise<AppleResult<AppleMusicCandidate[]>> {
      const query = term.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
      if (!query) return { ok: true, value: [], cached: true }
      const url = new URL(SEARCH_URL)
      url.search = new URLSearchParams({ term: query, media: 'music', entity: 'musicArtist', country: 'US', limit: String(APPLE_SERVER.limit) }).toString()
      const { raw, cached } = await get(url.toString(), kind, claim)
      if (!raw.ok) return raw
      const candidates = parseAppleResults(raw.body)
      if (!candidates) return { ok: false, status: 502, error: UNAVAILABLE }
      return { ok: true, value: candidates, cached }
    },

    /**
     * The artist Apple holds for an identifier in a storefront, or null when Apple has no such artist (an unknown number,
     * or an album, track or other record). The one verification a pasted or chosen identifier gets before it is stored.
     */
    async lookupArtist(id: string, storefront: string, claim: ClaimSlot): Promise<AppleResult<AppleMusicCandidate | null>> {
      if (!isAppleMusicArtistId(id) || !/^[a-z]{2}$/.test(storefront)) return { ok: true, value: null, cached: true }
      const url = new URL(LOOKUP_URL)
      url.search = new URLSearchParams({ id, entity: 'musicArtist', country: storefront }).toString()
      const { raw, cached } = await get(url.toString(), 'interactive', claim)
      if (!raw.ok) return raw
      const candidates = parseAppleResults(raw.body)
      if (!candidates) return { ok: false, status: 502, error: UNAVAILABLE }
      return { ok: true, value: candidates.find((candidate) => candidate.id === id) ?? null, cached }
    },

    /**
     * MAINT-21: release candidates for one query of the matching engine. A catalog query is Apple's lookup of a linked
     * artist's albums, singles and EPs (newest first, up to 200); a search query is Apple's song or album search. US
     * storefront. Only the fixed endpoints; the term is a query parameter.
     */
    async releaseQuery(query: AppleReleaseQuery, kind: AppleRequestKind, claim: ClaimSlot, options: { fresh?: boolean } = {}): Promise<AppleResult<AppleReleaseCandidate[]>> {
      let url: URL
      if (query.type === 'catalog') {
        if (!isAppleMusicArtistId(query.artistId)) return { ok: true, value: [], cached: true }
        url = new URL(LOOKUP_URL)
        url.search = new URLSearchParams({ id: query.artistId, entity: 'album', limit: '200', sort: 'recent', country: 'US' }).toString()
      } else {
        const term = query.term.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
        if (!term) return { ok: true, value: [], cached: true }
        url = new URL(SEARCH_URL)
        url.search = new URLSearchParams({ term, media: 'music', entity: query.entity, country: 'US', limit: String(APPLE_SERVER.releaseLimit) }).toString()
      }
      const { raw, cached } = await get(url.toString(), kind, claim, options.fresh === true)
      if (!raw.ok) return raw
      const candidates = parseAppleReleaseResults(raw.body)
      if (!candidates) return { ok: false, status: 502, error: UNAVAILABLE }
      return { ok: true, value: candidates, cached }
    },

    /**
     * MAINT-21: the album, single, EP or song Apple holds for an identifier in a storefront, or null when Apple has no such
     * release of that kind (an artist, a playlist, an unknown number). The verification every manually chosen or pasted
     * release link gets before it is stored.
     */
    async lookupRelease(id: string, kind: AppleReleaseKind, storefront: string, claim: ClaimSlot): Promise<AppleResult<AppleReleaseCandidate | null>> {
      if (!isAppleMusicArtistId(id) || !/^[a-z]{2}$/.test(storefront)) return { ok: true, value: null, cached: true }
      const url = new URL(LOOKUP_URL)
      url.search = new URLSearchParams({ id, country: storefront }).toString()
      const { raw, cached } = await get(url.toString(), 'interactive', claim)
      if (!raw.ok) return raw
      const candidates = parseAppleReleaseResults(raw.body)
      if (!candidates) return { ok: false, status: 502, error: UNAVAILABLE }
      return { ok: true, value: candidates.find((candidate) => candidate.kind === kind && candidate.id === id) ?? null, cached }
    },
  }
}

const shared = createAppleMusicClient()
export const searchAppleArtists = shared.searchArtists
export const lookupAppleArtist = shared.lookupArtist
export const queryAppleReleases = shared.releaseQuery
export const lookupAppleRelease = shared.lookupRelease
export type AppleMusicClient = ReturnType<typeof createAppleMusicClient>

/** The budget claim for one request, through the person's own session (the function asks whether they manage artists or releases). */
export function claimThrough(supabase: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }> }): ClaimSlot {
  return async (kind) => {
    const { data, error } = await supabase.rpc('claim_apple_music_request', { p_kind: kind })
    if (error) {
      console.error('Apple Music request budget unavailable:', error.code ?? 'unknown')
      return null
    }
    return typeof data === 'number' && Number.isFinite(data) && data >= 0 ? data : null
  }
}

/**
 * MAINT-21: the budget claim for the release-matching worker, through the service role (the worker has no session; the
 * function is granted to the service role only and accepts background and penalty claims only).
 */
export function claimForWorker(supabase: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }> }): ClaimSlot {
  return async (kind) => {
    const { data, error } = await supabase.rpc('claim_apple_music_worker_request', { p_kind: kind === 'penalty' ? 'penalty' : 'background' })
    if (error) {
      console.error('Apple Music request budget unavailable:', error.code ?? 'unknown')
      return null
    }
    return typeof data === 'number' && Number.isFinite(data) && data >= 0 ? data : null
  }
}
