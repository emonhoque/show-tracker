// MAINT-18 (decision 5): Spotify suggestions for the administrator, in the browser. Client-safe and framework-free so the
// rules are testable: one search client over GET /api/artists/search, and a small queue that applies the starting limits
// (40 automatic searches per review session, two at a time, five suggestions per artist), caches answers by name for the
// session, and stops or pauses when Spotify is unavailable or rate limited. Nothing here ever selects a candidate.
import { isSpotifyImageUrl, spotifyArtistUrl } from '@/lib/entities'

export const SUGGESTION_LIMITS = {
  /** Automatic searches per review session; more can be loaded on request or searched one at a time. */
  automatic: 40,
  /** Extra automatic searches one "load more" click allows. */
  more: 20,
  concurrency: 2,
  /** Suggestions shown per artist. */
  perArtist: 5,
  timeoutMs: 8000,
  /** Pause when Spotify answers 429 without a Retry-After. */
  defaultPauseSeconds: 30,
  /** Never pause longer than this, whatever Spotify asks. */
  maxPauseSeconds: 300,
} as const

export interface SpotifyCandidate {
  id: string
  name: string
  genres: string[]
  image_url: string | null
  profile_url: string
  /** Spotify's follower count, when it reports one (only a pasted link's preview carries it; search results do not). */
  followers?: number | null
  /** The Show Tracker artist that already holds this Spotify ID, if any. */
  show_tracker: { id: string; artist_name: string; is_active: boolean | null } | null
}

export type SearchFailure = 'rate-limited' | 'unavailable' | 'timeout' | 'error'
export type SearchOutcome =
  | { ok: true; candidates: SpotifyCandidate[] }
  | { ok: false; reason: SearchFailure; retryAfter: number | null }

type Fetcher = (input: string, init?: { signal?: AbortSignal; cache?: RequestCache }) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'headers'>>

/** Calls the application's own search route (members only; it spends the shared Spotify quota). */
export async function searchSpotifyCandidates(query: string, options: { limit?: number; signal?: AbortSignal; fetcher?: Fetcher } = {}): Promise<SearchOutcome> {
  const limit = options.limit ?? SUGGESTION_LIMITS.perArtist
  const fetcher = options.fetcher ?? (fetch as unknown as Fetcher)
  const timeout = AbortSignal.timeout(SUGGESTION_LIMITS.timeoutMs)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  try {
    const response = await fetcher(`/api/artists/search?q=${encodeURIComponent(query.trim().slice(0, 100))}&limit=${limit}`, { signal, cache: 'no-store' })
    if (response.status === 429) {
      const body = await response.json().catch(() => ({})) as { retry_after?: number | null }
      const header = Number(response.headers.get('retry-after'))
      const seconds = typeof body.retry_after === 'number' ? body.retry_after : Number.isFinite(header) && header > 0 ? header : null
      return { ok: false, reason: 'rate-limited', retryAfter: seconds }
    }
    if (response.status === 503) return { ok: false, reason: 'unavailable', retryAfter: null }
    if (!response.ok) return { ok: false, reason: 'error', retryAfter: null }
    const body = await response.json() as { artists?: unknown }
    return { ok: true, candidates: (Array.isArray(body.artists) ? body.artists : []).flatMap(candidateFrom).slice(0, limit) }
  } catch (error) {
    if (options.signal?.aborted) throw error
    return { ok: false, reason: (error as Error)?.name === 'TimeoutError' || (error as Error)?.name === 'AbortError' ? 'timeout' : 'error', retryAfter: null }
  }
}

/** One Spotify search result from the route, reduced to what the picker shows. Anything malformed is dropped. */
export function candidateFrom(raw: unknown): SpotifyCandidate[] {
  const item = raw as { id?: unknown; name?: unknown; genres?: unknown; images?: unknown; show_tracker?: unknown } | null
  if (!item || typeof item.id !== 'string' || !/^[A-Za-z0-9]{22}$/.test(item.id) || typeof item.name !== 'string') return []
  const image = Array.isArray(item.images) ? (item.images[0] as { url?: unknown } | undefined)?.url : undefined
  const held = item.show_tracker as { id?: unknown; artist_name?: unknown; is_active?: unknown } | null
  return [{
    id: item.id,
    name: item.name,
    genres: Array.isArray(item.genres) ? item.genres.filter((genre): genre is string => typeof genre === 'string').slice(0, 2) : [],
    image_url: isSpotifyImageUrl(image) ? image : null,
    profile_url: spotifyArtistUrl(item.id),
    show_tracker: held && typeof held.id === 'string' && typeof held.artist_name === 'string'
      ? { id: held.id, artist_name: held.artist_name, is_active: typeof held.is_active === 'boolean' ? held.is_active : null } : null,
  }]
}

// ---- The queue -------------------------------------------------------------------------------------------------------------

export type SuggestionState =
  | { status: 'idle' }
  | { status: 'queued' }
  | { status: 'loading' }
  | { status: 'ready'; candidates: SpotifyCandidate[] }
  | { status: 'failed'; reason: SearchFailure }

export interface QueueStatus {
  /** Automatic searches started so far, against the cap. */
  used: number
  cap: number
  /** When a rate limit pauses searching, the time (ms since the epoch) it may resume; null otherwise. */
  pausedUntil: number | null
  /** Spotify is not configured or unreachable: automatic searching has stopped. */
  unavailable: boolean
}

const IDLE: SuggestionState = { status: 'idle' }

export const suggestionKey = (query: string) => query.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()

interface QueueOptions {
  search?: (query: string) => Promise<SearchOutcome>
  cap?: number
  concurrency?: number
  now?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export class SuggestionQueue {
  private states = new Map<string, SuggestionState>()
  private pending: Array<{ key: string; query: string }> = []
  private listeners = new Set<() => void>()
  private active = 0
  private used = 0
  private cap: number
  private pausedUntil: number | null = null
  private unavailable = false
  private timer: unknown = null
  private snapshot: QueueStatus
  private readonly options: Required<QueueOptions>

  constructor(options: QueueOptions = {}) {
    this.options = {
      search: options.search ?? ((query) => searchSpotifyCandidates(query)),
      cap: options.cap ?? SUGGESTION_LIMITS.automatic,
      concurrency: options.concurrency ?? SUGGESTION_LIMITS.concurrency,
      now: options.now ?? Date.now,
      setTimer: options.setTimer ?? ((callback, ms) => setTimeout(callback, ms)),
      clearTimer: options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)),
    }
    this.cap = this.options.cap
    this.snapshot = this.computeStatus()
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }

  /** Stable between changes, so it can back useSyncExternalStore. */
  getStatus = (): QueueStatus => this.snapshot

  read(query: string): SuggestionState { return this.states.get(suggestionKey(query)) ?? IDLE }

  /** Queues an automatic search (counts against the cap). Already cached, queued or running queries are not repeated. */
  suggest(query: string) {
    const key = suggestionKey(query)
    if (!key || this.states.has(key)) return
    this.states.set(key, { status: 'queued' })
    this.pending.push({ key, query: query.trim() })
    this.changed()
    this.pump()
  }

  /** Allows more automatic searches ("load suggestions for the next 20") and resumes the queue. */
  allowMore(count: number = SUGGESTION_LIMITS.more) {
    this.cap += count
    this.changed()
    this.pump()
  }

  /**
   * A search the administrator asked for: not counted against the cap, repeated even when an earlier answer failed.
   * It still respects a rate-limit pause and an unavailable service (it fails at once instead of calling Spotify).
   */
  async search(query: string): Promise<SuggestionState> {
    const key = suggestionKey(query)
    if (!key) return IDLE
    const cached = this.states.get(key)
    if (cached?.status === 'ready') return cached
    if (this.unavailable) return this.settle(key, { status: 'failed', reason: 'unavailable' })
    if (this.isPaused()) return this.settle(key, { status: 'failed', reason: 'rate-limited' })
    this.pending = this.pending.filter((item) => item.key !== key)
    this.states.set(key, { status: 'loading' })
    this.changed()
    return this.run(key, query.trim(), false)
  }

  /** Seconds until a rate-limit pause ends, or 0. */
  secondsUntilResume(): number {
    return this.pausedUntil === null ? 0 : Math.max(0, Math.ceil((this.pausedUntil - this.options.now()) / 1000))
  }

  dispose() {
    if (this.timer !== null) this.options.clearTimer(this.timer)
    this.timer = null
    this.pending = []
    this.listeners.clear()
  }

  // ---- internals ----

  private isPaused() { return this.pausedUntil !== null && this.options.now() < this.pausedUntil }

  private pump() {
    while (this.active < this.options.concurrency && this.pending.length && !this.unavailable && !this.isPaused() && this.used < this.cap) {
      const next = this.pending.shift()!
      this.used += 1
      this.states.set(next.key, { status: 'loading' })
      this.changed()
      void this.run(next.key, next.query, true)
    }
  }

  private async run(key: string, query: string, automatic: boolean): Promise<SuggestionState> {
    this.active += 1
    let outcome: SearchOutcome
    try {
      outcome = await this.options.search(query)
    } catch {
      outcome = { ok: false, reason: 'error', retryAfter: null }
    }
    this.active -= 1
    let result: SuggestionState
    if (outcome.ok) result = { status: 'ready', candidates: outcome.candidates }
    else {
      result = { status: 'failed', reason: outcome.reason }
      if (outcome.reason === 'unavailable') this.stopAutomatic()
      else if (outcome.reason === 'rate-limited') this.pauseFor(outcome.retryAfter)
    }
    if (automatic && !outcome.ok && outcome.reason === 'rate-limited') {
      // The search was not answered: try it again after the pause rather than leaving the row without suggestions.
      this.used -= 1
      this.states.set(key, { status: 'queued' })
      this.pending.unshift({ key, query })
      this.changed()
      return this.states.get(key)!
    }
    return this.settle(key, result)
  }

  private settle(key: string, state: SuggestionState): SuggestionState {
    this.states.set(key, state)
    this.changed()
    this.pump()
    return state
  }

  private stopAutomatic() {
    this.unavailable = true
    // Queued rows stay "idle" so each offers its own search; they fail fast and visibly if tried.
    for (const item of this.pending) this.states.set(item.key, { status: 'idle' })
    this.pending = []
  }

  private pauseFor(retryAfter: number | null) {
    const seconds = Math.min(SUGGESTION_LIMITS.maxPauseSeconds, retryAfter ?? SUGGESTION_LIMITS.defaultPauseSeconds)
    this.pausedUntil = this.options.now() + seconds * 1000
    if (this.timer !== null) this.options.clearTimer(this.timer)
    this.timer = this.options.setTimer(() => { this.timer = null; this.pausedUntil = null; this.changed(); this.pump() }, seconds * 1000)
  }

  private computeStatus(): QueueStatus {
    return { used: this.used, cap: this.cap, pausedUntil: this.pausedUntil, unavailable: this.unavailable }
  }

  private changed() {
    const next = this.computeStatus()
    if (next.used !== this.snapshot.used || next.cap !== this.snapshot.cap || next.pausedUntil !== this.snapshot.pausedUntil || next.unavailable !== this.snapshot.unavailable) this.snapshot = next
    for (const listener of [...this.listeners]) listener()
  }
}
