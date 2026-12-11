// Catalog snapshots for schema equivalence (Bundle 4, WP-09). Pure: no database access, no file system.
//
// A snapshot is the result of supabase/diagnostics/catalog-equivalence.sql: rows of (sec, key, payload). This module parses the
// tab-separated psql output or a JSON array of rows, and summarises a snapshot per section with a row count and a hash, so two
// databases can be compared at a glance and then, if they differ, object by object (compare.mjs).
import { createHash } from 'node:crypto'

/** Every section the inventory query produces, in report order. A row of any other section is refused (the query changed). */
export const SECTIONS = ['extension', 'schema', 'relation', 'column', 'constraint', 'index', 'trigger', 'policy', 'function', 'type', 'sequence',
  'defacl', 'eventtrigger', 'view', 'publication', 'statsobject', 'dbsetting', 'platformbinding']

export class SnapshotError extends Error {}

const md5 = (s) => createHash('md5').update(s).digest('hex')

/** Parses `psql -At -F <tab>` output of the inventory query. A line that does not have three fields is an error, never skipped. */
export function parseTsv(text) {
  const rows = []
  for (const [i, line] of String(text).split(/\r?\n/).entries()) {
    if (line === '') continue
    const parts = line.split('\t')
    if (parts.length < 3) throw new SnapshotError(`line ${i + 1}: expected sec, key and payload separated by tabs`)
    const [sec, key, ...rest] = parts
    rows.push({ sec, key, payload: rest.join('\t') })
  }
  return fromRows(rows)
}

/** Parses a JSON capture: a plain array of rows, or the `supabase db query` envelope `{ boundary, rows, warning }`. The text of the rows is data. */
export function parseJson(text) {
  let doc
  try { doc = JSON.parse(text) } catch { throw new SnapshotError('the capture is not valid JSON') }
  const rows = Array.isArray(doc) ? doc : doc?.rows
  if (!Array.isArray(rows)) throw new SnapshotError('the capture has no rows array')
  return fromRows(rows)
}

/** Accepts either capture format. */
export function parseSnapshot(text) { return String(text).trimStart().startsWith('{') || String(text).trimStart().startsWith('[') ? parseJson(text) : parseTsv(text) }

/** @param {{sec:string,key:string,payload:string}[]} rows */
export function fromRows(rows) {
  const map = new Map()
  for (const r of rows) {
    if (!SECTIONS.includes(r.sec)) throw new SnapshotError(`unknown section "${r.sec}"`)
    if (typeof r.key !== 'string' || typeof r.payload !== 'string') throw new SnapshotError('every row needs a string key and payload')
    const id = `${r.sec}\u0001${r.key}`
    if (map.has(id)) throw new SnapshotError(`duplicate object ${r.sec} ${r.key}`)
    map.set(id, r.payload)
  }
  return { rows: map }
}

export function entries(snapshot) {
  return [...snapshot.rows].map(([id, payload]) => { const [sec, key] = id.split('\u0001'); return { sec, key, payload } })
}

/** Per section: row count and an order-independent hash of every `key|payload`. */
export function summarize(snapshot) {
  const lines = new Map(SECTIONS.map((s) => [s, []]))
  for (const { sec, key, payload } of entries(snapshot)) lines.get(sec).push(`${key}|${payload}`)
  return Object.fromEntries(SECTIONS.map((s) => { const l = lines.get(s).sort(); return [s, { rows: l.length, hash: md5(l.join('\n')) }] }))
}

/** One hash for the whole snapshot (for the evidence record). */
export function snapshotDigest(snapshot) {
  return createHash('sha256').update(entries(snapshot).map((e) => `${e.sec}|${e.key}|${e.payload}`).sort().join('\n')).digest('hex')
}

/**
 * The application scope of a snapshot: everything the migrations create and the application depends on, without platform state that
 * differs by host (default privileges, event triggers, database settings, the realtime publication, platform extensions, the
 * `public` schema ACL, the platform function `rls_auto_enable`). Two databases built from the same migration chain have the same
 * application scope on any Supabase host; this is the scope the production executor's schema check compares.
 */
const REQUIRED_EXTENSIONS = new Set(['pgcrypto', 'uuid-ossp', 'unaccent'])
export function applicationScope(snapshot) {
  const rows = new Map()
  for (const [id, payload] of snapshot.rows) {
    const [sec, key] = id.split('\u0001')
    if (['defacl', 'eventtrigger', 'dbsetting', 'publication'].includes(sec)) continue
    if (sec === 'extension' && !REQUIRED_EXTENSIONS.has(key)) continue
    if (sec === 'schema' && key === 'public') continue
    if (sec === 'function' && key === 'public.rls_auto_enable()') continue
    rows.set(id, payload)
  }
  return { rows }
}

/** SHA-256 over the application scope: the digest recorded for an approved candidate build and compared on a target. */
export function applicationDigest(snapshot) { return snapshotDigest(applicationScope(snapshot)) }
