'use client'

/*
 * One IndexedDB database of this site, opened once per page and opened again when the browser drops the connection: the part the
 * offline copy (lib/offline/store.ts) and the kept answers (lib/kept/store.ts) share. Nothing here knows what is stored.
 */

export function request<T>(req: IDBRequest<T>): Promise<T> {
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

export interface DeviceDatabase {
  /**
   * Runs one transaction over the given stores and answers once it is on the device; after a dropped connection it opens a new one
   * and tries once more. Throws where the browser offers no storage or refuses the write.
   */
  run<T>(stores: readonly string[], mode: IDBTransactionMode, work: (store: (name: string) => IDBObjectStore) => Promise<T>): Promise<T>
}

/** The database `name` with these object stores. Nothing is opened before the first transaction. */
export function deviceDatabase(name: string, version: number, stores: readonly string[]): DeviceDatabase {
  let opening: Promise<IDBDatabase | null> | null = null

  /** The database, or null where the browser offers none. */
  function database(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null)
    opening ??= new Promise<IDBDatabase | null>((resolve) => {
      try {
        const open = indexedDB.open(name, version)
        open.onupgradeneeded = () => {
          for (const store of stores) if (!open.result.objectStoreNames.contains(store)) open.result.createObjectStore(store)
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

  return {
    async run(names, mode, work) {
      for (let attempt = 0; ; attempt += 1) {
        const db = await database()
        if (!db) throw new DOMException('IndexedDB is not available', 'NotSupportedError')
        try {
          const transaction = db.transaction([...names], mode)
          const finished = done(transaction)
          finished.catch(() => {}) // the work's own failure is the one reported
          let result
          try {
            result = await work((store) => transaction.objectStore(store))
          } catch (error) {
            // All of it or nothing: what the work had already written does not stay without the rest.
            try { transaction.abort() } catch { /* it has ended by itself */ }
            throw error
          }
          await finished
          return result
        } catch (error) {
          const kind = error instanceof DOMException ? error.name : ''
          if (attempt === 0 && (kind === 'InvalidStateError' || kind === 'UnknownError')) { opening = null; continue }
          throw error
        }
      }
    },
  }
}
