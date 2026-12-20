'use client'

import { offlineEnvironment } from '@/lib/offline/environment'
import { isExpired, isOfflineSnapshot, type OfflineRecord } from '@/lib/offline/snapshot'

/*
 * Where the offline copy lives on the device (FT-0275): one IndexedDB database with one store. It holds at most one member's
 * copy at a time; a copy for another member, another database or another version is never returned and is deleted.
 *
 *   'copy'   the OfflineRecord (snapshot, when this device last confirmed it, its ETag)
 *   'epoch'  a counter raised by every clear (sign-out, account switch, revoked session). A refresh notes the counter when it
 *            starts and saves only if it is unchanged, in the same transaction, so a refresh that was already under way when
 *            the member signed out can never bring the copy back.
 *   'sync'   when the last refresh was tried and when it last succeeded (shared by every tab)
 *   'paused' true when the member turned off saving on this device (Settings → Offline); a save checks it in the same
 *            transaction, so nothing is written after it is turned off. It belongs to the device and survives a clear.
 *
 * The posters of the saved shows are kept in Cache Storage (OFFLINE_ART_CACHE), written here and read by public/sw.js.
 * Storage the browser refuses (private browsing, blocked storage, a full disk) leaves the application working online: every
 * function here reports the failure instead of throwing.
 */

const DATABASE = 'show-tracker-offline'
const STORE = 'state'
/** Read by public/sw.js (cross-origin poster requests): keep the two names identical. */
export const OFFLINE_ART_CACHE = 'show-tracker-offline-art'
/** Tells the other tabs that the copy changed or was cleared. */
export const OFFLINE_CHANNEL = 'show-tracker-offline'

export interface SyncState {
  lastAttemptAt: string | null
  lastSuccessAt: string | null
  /** The last outcome, for the Settings line. */
  lastOutcome: 'saved' | 'unchanged' | 'offline' | 'failed' | 'signed-out' | 'storage-full' | null
  /** Confirmations in a row that the saved copy is still current; any other outcome starts again at zero. */
  unchangedStreak: number
}

export type ReadResult =
  | { status: 'ok'; record: OfflineRecord }
  | { status: 'none' | 'unavailable' | 'expired' | 'damaged' }

let opening: Promise<IDBDatabase | null> | null = null

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function done(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new DOMException('Aborted', 'AbortError'))
    transaction.onerror = () => reject(transaction.error)
  })
}

/** The database, or null where the browser offers none. One connection per page, reopened after the browser closes it. */
function database(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  opening ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const open = indexedDB.open(DATABASE, 1)
      open.onupgradeneeded = () => {
        if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE)
      }
      open.onsuccess = () => {
        const db = open.result
        // Another tab upgrading, or the browser dropping the connection (a known Safari fault): open again next time.
        db.onversionchange = () => { db.close(); opening = null }
        db.onclose = () => { opening = null }
        resolve(db)
      }
      open.onerror = () => { opening = null; resolve(null) }
      open.onblocked = () => { opening = null; resolve(null) }
    } catch {
      opening = null
      resolve(null)
    }
  })
  return opening
}

/** Runs one transaction; after a dropped connection it opens a new one and tries once more. */
async function withStore<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    const db = await database()
    if (!db) throw new DOMException('IndexedDB is not available', 'NotSupportedError')
    try {
      const transaction = db.transaction(STORE, mode)
      const finished = done(transaction)
      const result = await work(transaction.objectStore(STORE))
      await finished
      return result
    } catch (error) {
      const name = error instanceof DOMException ? error.name : ''
      if (attempt === 0 && (name === 'InvalidStateError' || name === 'UnknownError')) { opening = null; continue }
      throw error
    }
  }
}

function announce(type: 'changed' | 'cleared') {
  try {
    const channel = new BroadcastChannel(OFFLINE_CHANNEL)
    channel.postMessage({ type })
    channel.close()
  } catch {
    // Older browsers: other tabs catch up when they next read the copy.
  }
}

/** The member's saved copy, checked: none, damaged, expired or for another database is reported and deleted. */
export async function readOfflineCopy(now: Date = new Date()): Promise<ReadResult> {
  let value: unknown
  try {
    value = await withStore('readonly', (store) => request(store.get('copy')))
  } catch {
    return { status: 'unavailable' }
  }
  if (value === undefined) return { status: 'none' }
  const record = value as Partial<OfflineRecord>
  const valid = typeof record === 'object' && record !== null && typeof record.syncedAt === 'string'
    && isOfflineSnapshot(record.snapshot, { environment: offlineEnvironment() })
  if (!valid) {
    await deleteCopy()
    return { status: 'damaged' }
  }
  if (isExpired(record as OfflineRecord, now)) {
    await clearOfflineCopy()
    return { status: 'expired' }
  }
  return { status: 'ok', record: record as OfflineRecord }
}

async function deleteCopy() {
  try {
    await withStore('readwrite', (store) => request(store.delete('copy')))
  } catch {
    // Nothing more can be done; the next save replaces it.
  }
}

/** The clear counter; a refresh passes it back to saveOfflineCopy. */
export async function readEpoch(): Promise<number> {
  try {
    const value = await withStore('readonly', (store) => request(store.get('epoch')))
    return typeof value === 'number' ? value : 0
  } catch {
    return 0
  }
}

export type SaveResult = 'saved' | 'stale' | 'storage-full' | 'unavailable'

/**
 * Replaces the copy in one transaction, only if no clear happened since `epoch` was read. The previous copy stays until the
 * new one is written whole, so an interrupted refresh never leaves half a copy.
 */
export async function saveOfflineCopy(record: OfflineRecord, epoch: number): Promise<SaveResult> {
  try {
    const result = await withStore('readwrite', async (store) => {
      const current = await request(store.get('epoch'))
      if ((typeof current === 'number' ? current : 0) !== epoch) return 'stale' as const
      if (await request(store.get('paused')) === true) return 'stale' as const
      await request(store.put(record, 'copy'))
      return 'saved' as const
    })
    if (result === 'saved') announce('changed')
    return result
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    return name === 'QuotaExceededError' ? 'storage-full' : 'unavailable'
  }
}

/**
 * Changes the saved copy in place (fresher data a page has just read online), only if it is for `userId` and no clear has
 * happened in between. Returns whether anything was written.
 */
export async function updateOfflineCopy(userId: string, change: (record: OfflineRecord) => OfflineRecord | null): Promise<boolean> {
  try {
    const written = await withStore('readwrite', async (store) => {
      const current = await request(store.get('copy')) as OfflineRecord | undefined
      if (!current || current.snapshot?.userId !== userId) return false
      const next = change(current)
      if (!next || !isOfflineSnapshot(next.snapshot, { userId, environment: offlineEnvironment() })) return false
      await request(store.put(next, 'copy'))
      return true
    })
    if (written) announce('changed')
    return written
  } catch {
    return false
  }
}

/**
 * Deletes the copy and the saved posters, and raises the clear counter so no refresh under way can restore them. Used at
 * sign-out, when another member signs in, when the server says the session is gone, and from Settings.
 */
export async function clearOfflineCopy(): Promise<void> {
  try {
    await withStore('readwrite', async (store) => {
      const current = await request(store.get('epoch'))
      await request(store.put((typeof current === 'number' ? current : 0) + 1, 'epoch'))
      await request(store.delete('copy'))
      await request(store.delete('sync'))
    })
  } catch {
    // Storage is unavailable, so there is nothing stored to clear.
  }
  try {
    if (typeof caches !== 'undefined') await caches.delete(OFFLINE_ART_CACHE)
  } catch {
    // As above.
  }
  announce('cleared')
}

/** Whether saving is turned off on this device. */
export async function readOfflinePaused(): Promise<boolean> {
  try {
    return await withStore('readonly', (store) => request(store.get('paused'))) === true
  } catch {
    return false
  }
}

/** Turns saving off (deleting what is saved) or back on. Returns false where the browser offers no storage. */
export async function setOfflinePaused(paused: boolean): Promise<boolean> {
  try {
    await withStore('readwrite', async (store) => {
      if (paused) await request(store.put(true, 'paused'))
      else await request(store.delete('paused'))
    })
  } catch {
    return false
  }
  if (paused) await clearOfflineCopy()
  else announce('changed')
  return true
}

export async function readSyncState(): Promise<SyncState> {
  try {
    const value = await withStore('readonly', (store) => request(store.get('sync'))) as Partial<SyncState> | undefined
    return { lastAttemptAt: value?.lastAttemptAt ?? null, lastSuccessAt: value?.lastSuccessAt ?? null, lastOutcome: value?.lastOutcome ?? null, unchangedStreak: value?.unchangedStreak ?? 0 }
  } catch {
    return { lastAttemptAt: null, lastSuccessAt: null, lastOutcome: null, unchangedStreak: 0 }
  }
}

export async function writeSyncState(change: Partial<SyncState>): Promise<void> {
  try {
    await withStore('readwrite', async (store) => {
      const current = await request(store.get('sync')) as SyncState | undefined
      await request(store.put({ lastAttemptAt: null, lastSuccessAt: null, lastOutcome: null, unchangedStreak: 0, ...current, ...change }, 'sync'))
    })
  } catch {
    // Only the Settings line and the refresh interval depend on it.
  }
}

/**
 * Keeps the saved shows' posters on the device, smallest first and within a budget, and deletes posters no longer needed.
 * Only artwork that answers with CORS is stored: an opaque response can be counted as several megabytes by the browser.
 * A poster that fails is skipped; the pages draw their usual placeholder without it.
 */
export async function keepOfflineArtwork(urls: readonly string[], { limit = 60 }: { limit?: number } = {}): Promise<number> {
  if (typeof caches === 'undefined') return 0
  try {
    const cache = await caches.open(OFFLINE_ART_CACHE)
    const wanted = new Set(urls.slice(0, limit))
    for (const request of await cache.keys()) if (!wanted.has(request.url)) await cache.delete(request)
    let kept = 0
    for (const url of wanted) {
      if (await cache.match(url)) { kept += 1; continue }
      try {
        const response = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'force-cache' })
        const size = Number(response.headers.get('Content-Length') ?? 0)
        if (response.ok && response.type === 'cors' && (response.headers.get('Content-Type') ?? '').startsWith('image/') && size <= 3_000_000) {
          await cache.put(url, response)
          kept += 1
        }
      } catch {
        // Not reachable now: tried again at the next refresh.
      }
    }
    return kept
  } catch {
    return 0
  }
}
