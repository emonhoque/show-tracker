// MAINT-20 (20D): the bulk matcher's engine, in the browser. Pure and framework-free so its rules are testable. It searches Apple
// Music for one artist at a time, about every five seconds (12 a minute, Apple documents about 20), so no serverless request
// runs long and interactive searches keep their share of the shared budget. It stops when told, resumes from the cache
// without repeating a search, retries failures on request, pauses when Apple or the budget says to wait, and never persists
// anything: applying a selection is a separate, explicit step (see applyPlan).
import {
  APPLE_SEARCH, type AppleMusicCandidate, type AppleSearchFailure, type AppleSearchOutcome,
} from '@/lib/apple-music'

export interface BulkItem { id: string; name: string }

export type BulkRowState =
  | { status: 'pending' }
  | { status: 'searching' }
  | { status: 'done'; candidates: AppleMusicCandidate[]; cached: boolean }
  | { status: 'failed'; reason: AppleSearchFailure }

export interface BulkSnapshot {
  rows: ReadonlyMap<string, BulkRowState>
  total: number
  /** Searched, successfully or not. */
  searched: number
  remaining: number
  failed: number
  running: boolean
  /** When a rate limit pauses the run, the time (ms since the epoch) it resumes; null otherwise. */
  pausedUntil: number | null
  /** Apple search is not available: the run stopped; the remaining rows stay pending. */
  unavailable: boolean
}

interface RunnerOptions {
  search: (name: string, signal: AbortSignal) => Promise<AppleSearchOutcome>
  /** A stored answer for a name, without calling Apple. */
  peek?: (name: string) => AppleMusicCandidate[] | null
  paceMs?: number
  now?: () => number
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>
}

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) return resolve()
  const timer = setTimeout(done, ms)
  function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve() }
  signal.addEventListener('abort', done, { once: true })
})

export class AppleBulkRunner {
  private items: BulkItem[] = []
  private rows = new Map<string, BulkRowState>()
  private listeners = new Set<() => void>()
  private snapshot: BulkSnapshot
  private controller: AbortController | null = null
  private running = false
  private pausedUntil: number | null = null
  private unavailable = false
  private linked: ReadonlySet<string> = new Set()
  private readonly options: Required<Omit<RunnerOptions, 'peek'>> & Pick<RunnerOptions, 'peek'>

  constructor(options: RunnerOptions) {
    this.options = {
      search: options.search,
      peek: options.peek,
      paceMs: options.paceMs ?? APPLE_SEARCH.bulkPaceMs,
      now: options.now ?? Date.now,
      sleep: options.sleep ?? wait,
    }
    this.snapshot = this.compute()
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  getSnapshot = (): BulkSnapshot => this.snapshot

  /** The artists that have meanwhile been linked (elsewhere, or by Apply): no search is made for them. */
  setLinked(ids: ReadonlySet<string>) { this.linked = ids; this.changed() }

  /** Seconds until a rate-limit pause ends, or 0. */
  secondsUntilResume(): number {
    return this.pausedUntil === null ? 0 : Math.max(0, Math.ceil((this.pausedUntil - this.options.now()) / 1000))
  }

  /** Sets the artists to match, in the order to search them. Results already found for the same artist are kept. */
  setItems(items: readonly BulkItem[]) {
    this.items = [...items]
    const next = new Map<string, BulkRowState>()
    for (const item of this.items) {
      const known = this.rows.get(item.id)
      next.set(item.id, known && known.status !== 'searching' ? known : { status: 'pending' })
    }
    this.rows = next
    this.changed()
  }

  /** Starts, or continues, searching the pending artists. Rows answered from the cache cost no request and no wait. */
  start(): Promise<void> {
    if (this.running) return Promise.resolve()
    this.running = true
    this.unavailable = false
    this.controller = new AbortController()
    this.changed()
    return this.loop(this.controller.signal).finally(() => {
      this.running = false
      this.controller = null
      this.pausedUntil = null
      this.changed()
    })
  }

  /** Stops after the request in flight is dropped. Nothing is lost: finished rows keep their results. */
  cancel() { this.controller?.abort() }

  /** Puts failed rows back in the queue (they are searched again on the next start). */
  retryFailed() {
    for (const [id, state] of this.rows) if (state.status === 'failed') this.rows.set(id, { status: 'pending' })
    this.changed()
  }

  /** Forgets one artist's result so it is searched again. */
  research(id: string) {
    if (this.rows.has(id) && this.rows.get(id)!.status !== 'searching') { this.rows.set(id, { status: 'pending' }); this.changed() }
  }

  // ---- internals ----

  private async loop(signal: AbortSignal) {
    let first = true
    while (!signal.aborted) {
      const item = this.items.find((candidate) => this.rows.get(candidate.id)?.status === 'pending' && !this.linked.has(candidate.id))
      if (!item) return
      const cached = this.options.peek?.(item.name) ?? null
      if (cached) {
        this.rows.set(item.id, { status: 'done', candidates: cached, cached: true })
        this.changed()
        continue
      }
      // A real request: leave Apple the gap between requests (not before the first one).
      if (!first) {
        await this.options.sleep(this.options.paceMs, signal)
        if (signal.aborted) return
      }
      first = false
      this.rows.set(item.id, { status: 'searching' })
      this.changed()
      let outcome: AppleSearchOutcome
      try {
        outcome = await this.options.search(item.name, signal)
      } catch {
        // Cancelled mid-request: the artist goes back to the queue.
        this.rows.set(item.id, { status: 'pending' })
        this.changed()
        return
      }
      if (signal.aborted && !outcome.ok) {
        this.rows.set(item.id, { status: 'pending' })
        this.changed()
        return
      }
      if (outcome.ok) {
        this.rows.set(item.id, { status: 'done', candidates: outcome.candidates, cached: outcome.cached })
      } else if (outcome.reason === 'rate-limited') {
        // Not answered: try the same artist again after the pause.
        this.rows.set(item.id, { status: 'pending' })
        const seconds = Math.min(APPLE_SEARCH.maxPauseSeconds, outcome.retryAfter ?? APPLE_SEARCH.defaultPauseSeconds)
        this.pausedUntil = this.options.now() + seconds * 1000
        this.changed()
        await this.options.sleep(seconds * 1000, signal)
        this.pausedUntil = null
        first = true
      } else if (outcome.reason === 'unavailable') {
        this.rows.set(item.id, { status: 'pending' })
        this.unavailable = true
        this.changed()
        return
      } else {
        this.rows.set(item.id, { status: 'failed', reason: outcome.reason })
      }
      this.changed()
    }
  }

  private compute(): BulkSnapshot {
    let searched = 0, failed = 0, remaining = 0
    for (const state of this.rows.values()) {
      if (state.status === 'done') searched++
      else if (state.status === 'failed') { searched++; failed++ }
      else remaining++
    }
    return { rows: new Map(this.rows), total: this.rows.size, searched, remaining, failed, running: this.running, pausedUntil: this.pausedUntil, unavailable: this.unavailable }
  }

  private changed() {
    this.snapshot = this.compute()
    for (const listener of [...this.listeners]) listener()
  }
}

// ---- Applying a selection ------------------------------------------------------------------------------------------------

export interface ApprovedMatch { artistId: string; artistName: string; appleId: string; profileUrl: string }

/** Approved matches that name the same Apple Music identifier: each must be resolved (one kept) before anything is applied. */
export function duplicateProposals(approved: readonly ApprovedMatch[]): Map<string, ApprovedMatch[]> {
  const byId = new Map<string, ApprovedMatch[]>()
  for (const match of approved) byId.set(match.appleId, [...(byId.get(match.appleId) ?? []), match])
  return new Map([...byId].filter(([, group]) => group.length > 1))
}

export const APPLY_CHUNK = 50
export function chunk<T>(items: readonly T[], size = APPLY_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export type ApplyStatus = 'linked' | 'unchanged' | 'stale' | 'conflict' | 'invalid' | 'not_found' | 'unconfirmed'
export interface ApplyOutcome { artistId: string; status: ApplyStatus; holder?: { id: string; artist_name: string } }

/** The sentence an administrator reads after applying. Counts only what the database reported; "unconfirmed" is never success. */
export function summarizeApply(outcomes: readonly ApplyOutcome[]): { tone: 'success' | 'warning' | 'danger'; text: string } {
  const count = (status: ApplyStatus) => outcomes.filter((o) => o.status === status).length
  const linked = count('linked') + count('unchanged')
  const parts: string[] = []
  if (linked) parts.push(`Linked ${linked} ${linked === 1 ? 'artist' : 'artists'} to Apple Music.`)
  if (count('stale')) parts.push(`${count('stale')} not changed because the artist was linked or changed since this review (nothing was overwritten).`)
  if (count('conflict')) parts.push(`${count('conflict')} refused because the Apple Music profile is already used by another artist.`)
  if (count('invalid') + count('not_found')) parts.push(`${count('invalid') + count('not_found')} could not be saved.`)
  if (count('unconfirmed')) parts.push(`${count('unconfirmed')} could not be confirmed (the request failed). Reload the artists to see which were linked.`)
  const bad = outcomes.length - linked
  return { tone: bad === 0 ? 'success' : linked === 0 ? 'danger' : 'warning', text: parts.join(' ') || 'Nothing to apply.' }
}

/** Estimated minutes of searching left at the bulk pace, for artists with no stored answer. */
export function estimateMinutes(uncached: number): number {
  return uncached <= 0 ? 0 : Math.ceil(uncached / (60_000 / APPLE_SEARCH.bulkPaceMs))
}
