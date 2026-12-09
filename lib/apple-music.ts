// MAINT-20: Apple Music artist profiles. Pure and client-safe: identifier and URL rules shared by the routes, the pickers and
// the member surfaces; the parser for Apple's iTunes Search API answers; the search client the browser uses (cache,
// duplicate suppression). Nothing here fetches a user-supplied URL: a pasted link is only ever parsed for its artist
// identifier, and the identifier is checked against Apple's fixed lookup endpoint on the server.

export const APPLE_MUSIC_ID = /^[1-9][0-9]{0,14}$/
export const APPLE_MUSIC_URL = /^https:\/\/music\.apple\.com\/[a-z]{2}\/artist\/([A-Za-z0-9%._~-]{1,200}\/)?[0-9]{1,15}$/

export const isAppleMusicArtistId = (value: unknown): value is string => typeof value === 'string' && APPLE_MUSIC_ID.test(value)

/** An Apple Music artist profile URL as the database stores it, ending with the artist identifier. */
export const isAppleMusicArtistUrl = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 300 && APPLE_MUSIC_URL.test(value)

/** True when a stored profile URL is a valid Apple Music artist link for exactly this identifier. */
export const appleMusicUrlMatchesId = (url: unknown, id: unknown): boolean =>
  isAppleMusicArtistUrl(url) && isAppleMusicArtistId(id) && url.endsWith(`/${id}`)

/** The in-app label for the platform, used in names and tooltips. */
export const APPLE_MUSIC_NAME = 'Apple Music'

// ---- A pasted profile link -------------------------------------------------------------------------------------------------

export type ProfileUrlResult = { ok: true; id: string; storefront: string } | { ok: false; error: string }

const OTHER_KINDS: Record<string, string> = {
  album: 'an album', song: 'a song', playlist: 'a playlist', 'music-video': 'a music video', station: 'a station',
  curator: 'a curator page', 'apple-curator': 'a curator page', label: 'a record label page', radio: 'a radio page', 'post': 'a post',
}
const WRONG_PAGE = 'Paste the link to the artist’s profile page. It looks like https://music.apple.com/us/artist/artist-name/123456789.'

/**
 * Reads the storefront and artist identifier from an Apple Music artist profile link. Accepts https://music.apple.com
 * only (any two-letter storefront, with or without the artist's slug, any query or fragment, which are ignored). Rejects
 * everything else with a message an administrator can act on. The link itself is never requested.
 */
export function parseAppleMusicProfileUrl(input: string): ProfileUrlResult {
  const text = (input ?? '').trim()
  if (!text) return { ok: false, error: 'Paste an Apple Music artist link.' }
  if (text.length > 500) return { ok: false, error: 'That link is too long to be an Apple Music artist link.' }
  let url: URL
  try { url = new URL(text) } catch { return { ok: false, error: 'That is not a web address. ' + WRONG_PAGE } }
  if (url.protocol !== 'https:') return { ok: false, error: 'Only https://music.apple.com links are supported.' }
  if (url.username || url.password || url.port) return { ok: false, error: 'That link is not a plain Apple Music link. ' + WRONG_PAGE }
  if (url.hostname !== 'music.apple.com') return { ok: false, error: 'That is not an Apple Music link. It must start with https://music.apple.com/.' }

  const segments = url.pathname.split('/').filter(Boolean)
  const storefront = (segments[0] ?? '').toLowerCase()
  if (!/^[a-z]{2}$/.test(storefront)) return { ok: false, error: WRONG_PAGE }
  const kind = (segments[1] ?? '').toLowerCase()
  if (kind !== 'artist') {
    const what = OTHER_KINDS[kind]
    return { ok: false, error: what ? `That is a link to ${what}, not an artist profile. ${WRONG_PAGE}` : WRONG_PAGE }
  }
  const rest = segments.slice(2)
  if (rest.length < 1 || rest.length > 2) return { ok: false, error: WRONG_PAGE }
  const id = rest[rest.length - 1]
  if (!APPLE_MUSIC_ID.test(id)) return { ok: false, error: 'That link does not end with an Apple Music artist number.' }
  return { ok: true, id, storefront }
}

/**
 * The stored form of a profile link: Apple's own `artistLinkUrl` without its query, for an identifier Apple just returned.
 * A slug with unusual characters falls back to the slug-less link, which Apple redirects to the profile page. Null when
 * the link is not an Apple Music artist link for this identifier at all.
 */
export function normalizeAppleArtistLink(raw: unknown, id: string): string | null {
  if (!isAppleMusicArtistId(id)) return null
  if (typeof raw === 'string' && raw.length <= 400) {
    const parsed = parseAppleMusicProfileUrl(raw)
    if (parsed.ok && parsed.id === id) {
      const url = new URL(raw)
      const slug = url.pathname.split('/').filter(Boolean).slice(2, -1)[0]
      const stored = `https://music.apple.com/${parsed.storefront}/artist/${slug ? `${slug}/` : ''}${id}`
      if (isAppleMusicArtistUrl(stored)) return stored
      const bare = `https://music.apple.com/${parsed.storefront}/artist/${id}`
      return isAppleMusicArtistUrl(bare) ? bare : null
    }
    if (parsed.ok) return null
  }
  return `https://music.apple.com/us/artist/${id}`
}

// ---- Apple's answers -----------------------------------------------------------------------------------------------------

/** One Apple Music artist as the search route returns it. Apple supplies no artwork, followers or popularity. */
export interface AppleMusicCandidate {
  id: string
  name: string
  /** Apple's primary genre, when it gives one. The one reliable disambiguator besides the profile itself. */
  genre: string | null
  profile_url: string
  /** The Show Tracker artist that already holds this identifier, when the route could tell. */
  show_tracker: { id: string; artist_name: string } | null
}

const clean = (value: unknown, max: number): string | null => {
  if (typeof value !== 'string') return null
  const text = value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim()
  return text && text.length <= max ? text : null
}

/**
 * Reads Apple's JSON (search or lookup) into artists. Anything that is not an artist record with a usable identifier and
 * name (albums, tracks, malformed items) is dropped; nothing is invented.
 */
export function parseAppleResults(body: unknown): AppleMusicCandidate[] | null {
  const root = body as { resultCount?: unknown; results?: unknown } | null
  if (!root || typeof root !== 'object' || !Array.isArray(root.results)) return null
  const found: AppleMusicCandidate[] = []
  const seen = new Set<string>()
  for (const item of root.results as unknown[]) {
    const raw = item as Record<string, unknown> | null
    if (!raw || typeof raw !== 'object' || raw.wrapperType !== 'artist') continue
    const numeric = raw.artistId
    if (typeof numeric !== 'number' || !Number.isSafeInteger(numeric) || numeric <= 0) continue
    const id = String(numeric)
    const name = clean(raw.artistName, 200)
    const profile = normalizeAppleArtistLink(raw.artistLinkUrl, id)
    if (!isAppleMusicArtistId(id) || !name || !profile || seen.has(id)) continue
    seen.add(id)
    found.push({ id, name, genre: clean(raw.primaryGenreName, 60), profile_url: profile, show_tracker: null })
  }
  return found
}

/** A candidate as the browser received it from the search route; malformed items are dropped. */
export function candidateFrom(raw: unknown): AppleMusicCandidate[] {
  const item = raw as { id?: unknown; name?: unknown; genre?: unknown; profile_url?: unknown; show_tracker?: unknown } | null
  if (!item || !isAppleMusicArtistId(item.id) || typeof item.name !== 'string' || !item.name.trim()) return []
  const held = item.show_tracker as { id?: unknown; artist_name?: unknown } | null
  return [{
    id: item.id,
    name: item.name,
    genre: typeof item.genre === 'string' && item.genre ? item.genre : null,
    profile_url: isAppleMusicArtistUrl(item.profile_url) && item.profile_url.endsWith(`/${item.id}`) ? item.profile_url : `https://music.apple.com/us/artist/${item.id}`,
    show_tracker: held && typeof held.id === 'string' && typeof held.artist_name === 'string' ? { id: held.id, artist_name: held.artist_name } : null,
  }]
}

// ---- The browser's search client -------------------------------------------------------------------------------------------

export const APPLE_SEARCH = {
  timeoutMs: 12000,
  /** Candidates asked of Apple per search. */
  limit: 10,
  /** A cached answer is reused for a day, as Apple's own responses allow. */
  cacheMs: 24 * 60 * 60 * 1000,
  /** At most this many stored answers (the oldest go first). */
  cacheEntries: 800,
  /** Bulk matching spends at most 12 requests a minute: one every five seconds. */
  bulkPaceMs: 5000,
  defaultPauseSeconds: 60,
  maxPauseSeconds: 300,
} as const

export type AppleSearchFailure = 'rate-limited' | 'unavailable' | 'timeout' | 'error'
export type AppleSearchOutcome =
  | { ok: true; candidates: AppleMusicCandidate[]; cached: boolean }
  | { ok: false; reason: AppleSearchFailure; retryAfter: number | null }
export type AppleSearchKind = 'interactive' | 'bulk'

export const searchKey = (query: string) => query.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

type Fetcher = (input: string, init?: { signal?: AbortSignal; cache?: RequestCache }) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'headers'>>
interface Storage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

const STORE_KEY = 'show-tracker.apple-music-search.v1'

/**
 * Cached, duplicate-suppressing search over the application's own route. Answers are kept in memory and (when storage is
 * available) in the browser for a day, so a bulk session resumes without repeating a search and a repeated query costs
 * nothing. A failure is never cached. `show_tracker` (who holds an identifier) is kept in memory only, never in the browser store.
 */
export class AppleSearchClient {
  private memory = new Map<string, { at: number; candidates: AppleMusicCandidate[] }>()
  private inflight = new Map<string, Promise<AppleSearchOutcome>>()
  private loaded = false
  private readonly fetcher: Fetcher
  private readonly storage: Storage | null
  private readonly now: () => number

  constructor(options: { fetcher?: Fetcher; storage?: Storage | null; now?: () => number } = {}) {
    // Not `fetch` itself: a browser refuses the global fetch when it is called as a method of another object.
    this.fetcher = options.fetcher ?? ((input, init) => fetch(input, init) as ReturnType<Fetcher>)
    this.storage = options.storage === undefined ? browserStorage() : options.storage
    this.now = options.now ?? Date.now
  }

  /** The cached answer for a name, or null. Never calls Apple. */
  peek(query: string): AppleMusicCandidate[] | null {
    this.load()
    const entry = this.memory.get(searchKey(query))
    return entry && this.now() - entry.at < APPLE_SEARCH.cacheMs ? entry.candidates : null
  }

  /** How many answers are stored. */
  size(): number { this.load(); return this.memory.size }

  search(query: string, kind: AppleSearchKind, options: { signal?: AbortSignal; fresh?: boolean } = {}): Promise<AppleSearchOutcome> {
    const key = searchKey(query)
    if (!key) return Promise.resolve({ ok: true, candidates: [], cached: true })
    if (!options.fresh) {
      const hit = this.peek(query)
      if (hit) return Promise.resolve({ ok: true, candidates: hit.map((c) => ({ ...c })), cached: true })
    }
    const running = this.inflight.get(key)
    if (running) return running
    const request = this.request(query.trim().slice(0, 100), key, kind, options.signal).finally(() => { this.inflight.delete(key) })
    this.inflight.set(key, request)
    return request
  }

  private async request(query: string, key: string, kind: AppleSearchKind, outer?: AbortSignal): Promise<AppleSearchOutcome> {
    const timeout = AbortSignal.timeout(APPLE_SEARCH.timeoutMs)
    const signal = outer ? AbortSignal.any([outer, timeout]) : timeout
    try {
      const response = await this.fetcher(`/api/artists/apple-music/search?q=${encodeURIComponent(query)}&kind=${kind}`, { signal, cache: 'no-store' })
      if (response.status === 429) {
        const body = await response.json().catch(() => ({})) as { retry_after?: number | null }
        const header = Number(response.headers.get('retry-after'))
        const seconds = typeof body.retry_after === 'number' ? body.retry_after : Number.isFinite(header) && header > 0 ? header : null
        return { ok: false, reason: 'rate-limited', retryAfter: seconds }
      }
      if (response.status === 503) return { ok: false, reason: 'unavailable', retryAfter: null }
      if (!response.ok) return { ok: false, reason: 'error', retryAfter: null }
      const body = await response.json() as { artists?: unknown }
      const candidates = (Array.isArray(body.artists) ? body.artists : []).flatMap(candidateFrom)
      this.remember(key, candidates)
      return { ok: true, candidates, cached: false }
    } catch (error) {
      if (outer?.aborted) throw error
      return { ok: false, reason: (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError' ? 'timeout' : 'error', retryAfter: null }
    }
  }

  private remember(key: string, candidates: AppleMusicCandidate[]) {
    this.load()
    this.memory.set(key, { at: this.now(), candidates: candidates.map((c) => ({ ...c })) })
    while (this.memory.size > APPLE_SEARCH.cacheEntries) {
      const oldest = this.memory.keys().next().value
      if (oldest === undefined) break
      this.memory.delete(oldest)
    }
    this.save()
  }

  private load() {
    if (this.loaded) return
    this.loaded = true
    if (!this.storage) return
    try {
      const stored = JSON.parse(this.storage.getItem(STORE_KEY) ?? 'null') as { entries?: Array<[string, { at: number; candidates: unknown[] }]> } | null
      for (const [key, entry] of stored?.entries ?? []) {
        if (typeof key !== 'string' || !entry || typeof entry.at !== 'number' || this.now() - entry.at >= APPLE_SEARCH.cacheMs) continue
        this.memory.set(key, { at: entry.at, candidates: (entry.candidates ?? []).flatMap(candidateFrom) })
      }
    } catch { /* an unreadable store is an empty one */ }
  }

  private save() {
    if (!this.storage) return
    try {
      // Who holds an identifier changes; only the part of an answer that Apple controls is kept in the browser.
      const entries = [...this.memory].map(([key, entry]) => [key, { at: entry.at, candidates: entry.candidates.map((c) => ({ ...c, show_tracker: null })) }])
      this.storage.setItem(STORE_KEY, JSON.stringify({ entries }))
    } catch {
      // Quota or a private window: keep working from memory.
      try { this.storage.removeItem(STORE_KEY) } catch { /* nothing more to do */ }
    }
  }

  /** Forgets every stored answer (memory and browser). */
  clear() {
    this.memory.clear()
    try { this.storage?.removeItem(STORE_KEY) } catch { /* nothing to remove */ }
  }
}

function browserStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

let shared: AppleSearchClient | null = null
/** The browser's one search client, so every picker and the bulk matcher share one cache and one set of in-flight requests. */
export const appleSearchClient = (): AppleSearchClient => (shared ??= new AppleSearchClient())

/** The message under a search for a failure. */
export function appleFailureMessage(reason: AppleSearchFailure, secondsToResume = 0): string {
  switch (reason) {
    case 'rate-limited': return secondsToResume > 0
      ? `Apple Music is busy. Try again in ${secondsToResume} second${secondsToResume === 1 ? '' : 's'}.` : 'Apple Music is busy. Try again in a moment.'
    case 'unavailable': return 'Apple Music search is not available right now.'
    case 'timeout': return 'Apple Music did not answer in time. Try again.'
    default: return 'Apple Music search failed. Try again.'
  }
}
