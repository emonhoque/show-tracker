// Demo Mode only (TD-01b). A visitor's changes as a net row-level difference from the shared synthetic baseline.
//
// Every write a visitor makes runs in a transaction on the shared baseline database; a capture trigger records the row
// changes, the transaction is rolled back, and the captured changes are merged into this journal, which travels with the
// visitor (signed cookies, lib/demo/session.ts). The next request replays the journal inside its own transaction. No
// visitor state is held on the server, so any function instance can serve any request.
//
// Self-contained (no local imports) so Node can load it directly in tests.

/** One changed row. `r` is the full row (inserted rows), a patch of changed columns (updated baseline rows) or null (deleted). */
export interface JournalEntry {
  /** schema.table */
  t: string
  /** primary key values */
  k: Record<string, unknown>
  r: Record<string, unknown> | null
  /** true: `r` is a complete row (insert or re-insert); false: a patch over the baseline row */
  f: boolean
  /** born in this journal (inserted without an earlier entry): deleting it simply forgets it */
  b: boolean
  /** order of first appearance, for oldest-first eviction */
  s: number
}

export interface Journal { v: 1; n: number; e: JournalEntry[] }

export interface CapturedChange { schema: string; table: string; op: 'I' | 'U' | 'D'; old: Record<string, unknown> | null; new: Record<string, unknown> | null }

export const emptyJournal = (): Journal => ({ v: 1, n: 0, e: [] })

const keyOf = (table: string, pk: Record<string, unknown>) => `${table}|${JSON.stringify(pk)}`

function pick(row: Record<string, unknown>, columns: string[]) {
  const out: Record<string, unknown> = {}
  for (const c of columns) out[c] = row[c]
  return out
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

/**
 * Merges captured changes into a journal (pure: returns a new journal).
 * `primaryKeys` maps schema.table to its primary key columns; a table without one cannot be journalled.
 */
export function mergeChanges(journal: Journal, changes: CapturedChange[], primaryKeys: Record<string, string[]>): Journal {
  const entries = new Map(journal.e.map((e) => [keyOf(e.t, e.k), { ...e }]))
  let n = journal.n
  for (const change of changes) {
    const table = `${change.schema}.${change.table}`
    const pkCols = primaryKeys[table]
    if (!pkCols?.length) throw new Error(`Demo journal: ${table} has no primary key`)
    const insertRow = (row: Record<string, unknown>) => {
      const k = pick(row, pkCols)
      const key = keyOf(table, k)
      const prior = entries.get(key)
      entries.set(key, { t: table, k, r: row, f: true, b: !prior, s: prior?.s ?? ++n })
    }
    const deleteRow = (row: Record<string, unknown>) => {
      const k = pick(row, pkCols)
      const key = keyOf(table, k)
      const prior = entries.get(key)
      if (prior?.b) entries.delete(key)
      else entries.set(key, { t: table, k, r: null, f: false, b: false, s: prior?.s ?? ++n })
    }
    if (change.op === 'I' && change.new) insertRow(change.new)
    else if (change.op === 'D' && change.old) deleteRow(change.old)
    else if (change.op === 'U' && change.old && change.new) {
      const oldK = pick(change.old, pkCols)
      const newK = pick(change.new, pkCols)
      if (!same(oldK, newK)) { deleteRow(change.old); insertRow(change.new); continue }
      const key = keyOf(table, newK)
      const prior = entries.get(key)
      if (prior?.f) { entries.set(key, { ...prior, r: change.new }); continue }
      const patch: Record<string, unknown> = { ...(prior?.r ?? {}) }
      let changed = false
      for (const [col, value] of Object.entries(change.new)) {
        if (!same(change.old[col], value)) { patch[col] = value; changed = true }
      }
      if (!changed && !prior) continue
      entries.set(key, { t: table, k: newK, r: patch, f: false, b: false, s: prior?.s ?? ++n })
    }
  }
  return { v: 1, n, e: [...entries.values()].sort((a, b) => a.s - b.s) }
}

/**
 * Shrinks a journal to fit `fits` by forgetting the oldest entries of evictable tables (audit history), which other
 * rows do not depend on. Returns null when it still does not fit: the visitor's demo storage is full.
 */
export function fitJournal(journal: Journal, evictable: Set<string>, fits: (j: Journal) => boolean): Journal | null {
  if (fits(journal)) return journal
  const entries = [...journal.e]
  while (true) {
    const index = entries.findIndex((e) => evictable.has(e.t) && e.b)
    if (index === -1) return null
    entries.splice(index, 1)
    const candidate = { ...journal, e: entries }
    if (fits(candidate)) return { ...candidate, e: [...entries] }
  }
}
