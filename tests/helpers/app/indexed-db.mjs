// A small IndexedDB for Node, enough for lib/offline and lib/kept: databases with plain object stores, transactions that run one after
// another when they share a store and one of them writes, that commit by themselves once nothing more is asked of them, and that leave
// nothing behind when they abort. `limit` (characters of stored text) makes a commit fail as a full disk does; `blocked` never answers.
const wait = () => new Promise((resolve) => setImmediate(resolve))

export function installIndexedDb() {
  const databases = new Map()
  const control = { limit: Infinity, blocked: false, refuse: false, transactions: 0, databases }

  class Transaction {
    constructor(db, names, mode) {
      Object.assign(this, { db, names, mode, asked: [], error: null, state: 'waiting' })
      this.over = new Promise((resolve) => { this.finish = resolve })
      const before = db.running.filter((other) => (mode === 'readwrite' || other.mode === 'readwrite') && other.names.some((name) => names.includes(name)))
      db.running.push(this)
      control.transactions += 1
      void Promise.all(before.map((other) => other.over)).then(() => this.run())
    }

    objectStore(name) {
      if (!this.names.includes(name)) throw new DOMException('No such store', 'NotFoundError')
      const rows = () => this.db.stores.get(name)
      const ask = (work) => {
        if (this.state === 'over') throw new DOMException('The transaction is over', 'TransactionInactiveError')
        const request = { result: undefined, error: null }
        this.asked.push({ request, work })
        return request
      }
      const write = (work) => {
        if (this.mode !== 'readwrite') throw new DOMException('Read only', 'ReadOnlyError')
        return ask(work)
      }
      const sorted = () => [...rows()].sort(([a], [b]) => (a < b ? -1 : 1))
      return {
        get: (key) => ask(() => structuredClone(rows().get(key))),
        getAll: () => ask(() => sorted().map(([, value]) => structuredClone(value))),
        getAllKeys: () => ask(() => sorted().map(([key]) => key)),
        put: (value, key) => { const copy = structuredClone(value); return write(() => { rows().set(key, copy); return key }) },
        delete: (key) => write(() => { rows().delete(key) }),
        clear: () => write(() => { rows().clear() }),
      }
    }

    async run() {
      if (this.state === 'over') return
      this.state = 'active'
      const saved = new Map(this.names.map((name) => [name, new Map(this.db.stores.get(name))]))
      this.undo = () => { for (const [name, rows] of saved) this.db.stores.set(name, rows) }
      await wait()
      while (this.asked.length && this.state === 'active') {
        const { request, work } = this.asked.shift()
        request.result = work()
        request.onsuccess?.()
        await wait()
      }
      if (this.state !== 'active') return
      const size = [...this.db.stores.values()].flatMap((rows) => [...rows.values()]).reduce((sum, value) => sum + (typeof value === 'string' ? value.length : 0), 0)
      if (this.mode === 'readwrite' && size > control.limit) { this.error = new DOMException('Full', 'QuotaExceededError'); return this.abort() }
      this.close()
      this.oncomplete?.()
    }

    abort() {
      if (this.state === 'over') throw new DOMException('Over', 'InvalidStateError')
      this.undo?.()
      this.close()
      for (const { request } of this.asked) { request.error = new DOMException('Aborted', 'AbortError'); request.onerror?.() }
      this.onabort?.()
    }

    close() {
      this.state = 'over'
      this.db.running = this.db.running.filter((other) => other !== this)
      this.finish()
    }
  }

  const factory = {
    open(name, version) {
      const request = { result: undefined, error: null }
      if (control.refuse) throw new DOMException('Not allowed', 'SecurityError')
      if (control.blocked) return request
      void wait().then(() => {
        const known = databases.get(name)
        const db = known ?? { version: 0, stores: new Map(), running: [] }
        databases.set(name, db)
        request.result = {
          objectStoreNames: { contains: (store) => db.stores.has(store) },
          createObjectStore: (store) => { db.stores.set(store, new Map()) },
          transaction: (names, mode) => new Transaction(db, [].concat(names), mode ?? 'readonly'),
          close() {},
        }
        if (version < db.version) { request.error = new DOMException('Newer', 'VersionError'); return request.onerror?.() }
        if (version > db.version) { db.version = version; request.onupgradeneeded?.() }
        request.onsuccess?.()
      })
      return request
    },
  }
  Object.defineProperty(globalThis, 'indexedDB', { value: factory, configurable: true, writable: true })
  return { control, rows: (name, store) => databases.get(name)?.stores.get(store) ?? new Map() }
}
