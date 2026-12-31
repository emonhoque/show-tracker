'use client'

import { offlineEnvironment } from '@/lib/offline/environment'
import { OFFLINE_REFRESH_MS, OFFLINE_REFRESH_QUIET_MS, isOfflineSnapshot, offlineArtwork, offlineRefreshInterval, pruneFinished, type OfflineRecord } from '@/lib/offline/snapshot'
import { HELD_HEADER } from '@/lib/account-state'
import { clearOfflineCopy, keepOfflineArtwork, readEpoch, readOfflineCopy, readOfflinePaused, readSyncState, saveOfflineCopy, writeSyncState, type SyncState } from '@/lib/offline/store'

/*
 * Refreshing the offline copy (FT-0275). Runs only in the browser, only while the application is open and online: there is
 * no background sync (Safari and Firefox have none, so nothing essential may depend on it). One refresh at a time across
 * every tab (Web Locks), at most one every OFFLINE_REFRESH_MS unless asked for, and each one is a single GET.
 *
 * Outcomes: a new copy replaces the old one whole; an unchanged copy (304) only renews its date; "signed out" (401) and
 * "suspended" or "leaving" delete the copy; anything else (no connection, a timeout, a server or database failure, a full disk) keeps the copy that is there.
 */

const ENDPOINT = '/api/offline/snapshot'
const TIMEOUT_MS = 15_000
/** From the server's first word to the end of the copy: long enough for a weak signal, and never without an end. */
const BODY_TIMEOUT_MS = 60_000
const LOCK = 'show-tracker-offline-sync'
const RETRY_AFTER_FAILURE_MS = 30_000

export type SyncOutcome = NonNullable<SyncState['lastOutcome']> | 'skipped' | 'unavailable'

async function withLock<T>(work: () => Promise<T>, skipped: T): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined
  if (!locks?.request) return work()
  // ifAvailable: when another tab is already refreshing, this one does not queue a second refresh behind it.
  return locks.request(LOCK, { ifAvailable: true }, (lock) => (lock ? work() : skipped))
}

async function attempt(force: boolean): Promise<SyncOutcome> {
  // Saving is turned off on this device: no request at all (a save that raced the switch is refused in its transaction).
  if (await readOfflinePaused()) return 'skipped'
  const state = await readSyncState()
  const last = state.lastAttemptAt ? Date.parse(state.lastAttemptAt) : 0
  // After a refresh that could not reach the server (no signal, a timeout, a server error) the next one is due much sooner,
  // so reopening the application with a connection again brings the latest at once.
  const failedLast = state.lastOutcome === 'offline' || state.lastOutcome === 'failed'
  const since = Date.now() - last
  if (!force && since < (failedLast ? RETRY_AFTER_FAILURE_MS : OFFLINE_REFRESH_MS)) return 'skipped'
  // Confirmed unchanged several times and nothing saved is near: wait longer between the timed checks (a forced refresh never does).
  if (!force && !failedLast && state.lastOutcome === 'unchanged' && state.unchangedStreak >= 2 && since < OFFLINE_REFRESH_QUIET_MS) {
    const saved = await readOfflineCopy()
    if (saved.status === 'ok' && since < offlineRefreshInterval(state.unchangedStreak, saved.record.snapshot)) return 'skipped'
  }
  const startedAt = new Date().toISOString()
  await writeSyncState({ lastAttemptAt: startedAt })

  // Read first: reading clears an expired or damaged copy, which raises the clear counter.
  const existing = await readOfflineCopy()
  const epoch = await readEpoch()
  const current: OfflineRecord | null = existing.status === 'ok' ? existing.record : null
  if (existing.status === 'unavailable') return 'unavailable'

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(ENDPOINT, {
      credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
      headers: current?.etag ? { 'If-None-Match': current.etag } : {},
    })
  } catch {
    await writeSyncState({ lastOutcome: 'offline' })
    return 'offline'
  } finally {
    clearTimeout(timer)
  }
  // An answer that breaks off half-way would otherwise hold this refresh, and the lock every tab waits for, until the page is closed.
  setTimeout(() => controller.abort(), BODY_TIMEOUT_MS)

  if (response.status === 401 || response.headers.has(HELD_HEADER)) {
    // The server says there is no member session, or one of a suspended or leaving member: the copy must not outlive it.
    await clearOfflineCopy()
    await writeSyncState({ lastOutcome: 'signed-out' })
    return 'signed-out'
  }
  // The service worker's offline reply for /api/* (public/sw.js) and every other failure: keep what is there.
  if (response.status === 304 && current) {
    // The tag may say more than the one that was sent (app/api/offline/snapshot): the next check is then answered without building the copy.
    const result = await saveOfflineCopy({ ...current, syncedAt: new Date().toISOString(), etag: response.headers.get('ETag') ?? current.etag }, epoch)
    if (result !== 'saved') return result === 'stale' ? 'skipped' : 'failed'
    await writeSyncState({ lastOutcome: 'unchanged', lastSuccessAt: new Date().toISOString(), unchangedStreak: state.unchangedStreak + 1 })
    return 'unchanged'
  }
  if (!response.ok) {
    const offline = response.status === 503 && (await response.json().catch(() => null) as { offline?: boolean } | null)?.offline === true
    await writeSyncState({ lastOutcome: offline ? 'offline' : 'failed', unchangedStreak: 0 })
    return offline ? 'offline' : 'failed'
  }
  let body: unknown
  try {
    body = await response.json()
  } catch {
    await writeSyncState({ lastOutcome: 'failed', unchangedStreak: 0 })
    return 'failed'
  }
  if (!isOfflineSnapshot(body, { environment: offlineEnvironment() })) {
    await writeSyncState({ lastOutcome: 'failed', unchangedStreak: 0 })
    return 'failed'
  }
  // Another member's copy on this device is replaced whole by this one in the same transaction (one member's copy at a time),
  // still checked against the counter read before the request, so a sign-out meanwhile wins; their posters are dropped by
  // keepOfflineArtwork below, which keeps only this copy's.
  const record: OfflineRecord = {
    snapshot: pruneFinished(body), syncedAt: new Date().toISOString(), etag: response.headers.get('ETag'),
    appearance: pageAppearance() ?? (current?.snapshot.userId === body.userId ? current.appearance : undefined),
  }
  const result = await saveOfflineCopy(record, epoch)
  if (result === 'stale') return 'skipped'
  if (result !== 'saved') {
    await writeSyncState({ lastOutcome: result === 'storage-full' ? 'storage-full' : 'failed', unchangedStreak: 0 })
    return result === 'storage-full' ? 'storage-full' : 'failed'
  }
  await writeSyncState({ lastOutcome: 'saved', lastSuccessAt: record.syncedAt, unchangedStreak: 0 })
  // Artwork last: the schedule and the plans matter more than posters, and a slow poster never delays them.
  void keepOfflineArtwork(offlineArtwork(record.snapshot))
  return 'saved'
}

/** The member's theme as this online page shows it; none on the offline page, which only shows the saved one. */
function pageAppearance(): OfflineRecord['appearance'] {
  if (document.getElementById(OFFLINE_SHELL_ID)) return undefined
  const root = document.documentElement
  return { theme: root.dataset.colorTheme ?? null, mode: root.dataset.appearance ?? null }
}

/** The offline page's root element: its presence tells shared code that it runs on the offline page. */
export const OFFLINE_SHELL_ID = 'offline-shell'

let running: Promise<SyncOutcome> | null = null
let queued: Promise<SyncOutcome> | null = null

/**
 * Refreshes the copy now (`force`) or when it is due. Calls made while one is running share its result. Never throws.
 */
export function syncOfflineCopy({ force = false }: { force?: boolean } = {}): Promise<SyncOutcome> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return Promise.resolve('unavailable')
  if (running && force) {
    // A forced refresh never takes the answer of one that started before it: a sign-out in between must be checked anew.
    queued ??= running.then(() => { queued = null; return syncOfflineCopy({ force: true }) })
    return queued
  }
  running ??= withLock(() => attempt(force), 'skipped' as SyncOutcome)
    .catch(() => 'failed' as SyncOutcome)
    .finally(() => { running = null })
  return running
}
