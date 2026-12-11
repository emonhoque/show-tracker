// Catalog snapshots for schema equivalence (Bundle 4, WP-09). Pure: no database access, no file system.
//
// A snapshot is the result of supabase/diagnostics/catalog-equivalence.sql: rows of (sec, key, payload). This module parses the
// tab-separated psql output or a JSON array of rows, and summarises a snapshot per section with a row count and a hash, so two
// databases can be compared at a glance and then, if they differ, object by object (compare.mjs).
import { createHash } from 'node:crypto'
import { PLATFORM_EXTENSIONS, PLATFORM_GRANTEES, EXPOSED_GRANTEES, isPlatformEventTrigger, aclGrantee, aclList, fieldValue, withoutFields, splitPayload } from './platform.mjs'

/** Every section the inventory query produces, in report order. A row of any other section is refused (the query changed). */
export const SECTIONS = ['extension', 'schema', 'relation', 'column', 'constraint', 'index', 'trigger', 'policy', 'function', 'type', 'sequence',
  'defacl', 'eventtrigger', 'view', 'publication', 'pubtable', 'statsobject', 'dbsetting', 'platformbinding']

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
 * The application scope of a snapshot: what the migrations create and the application depends on, without platform state that
 * differs by host. Two databases built from the same migration chain have the same application scope on any Supabase host; this
 * is the scope the production executor's schema check compares. Each exclusion below is deliberate and narrow:
 *
 *  - default privileges: platform state per role and schema; every application object carries an explicit ACL that is compared
 *    (relation, column, function, type and sequence rows), so a default cannot grant anything that an object row does not show;
 *  - event triggers: only the seven named platform ones, and only when name, function and owner all match (platform.mjs); any other
 *    event trigger, however named, stays in scope;
 *  - database and role settings: platform state (timeouts, search paths) and environment labels such as the importer target;
 *  - extensions: only the named platform extensions; an unexpected extension stays in scope;
 *  - publications: the publication itself is platform state, but `pubtable` rows (every application table a publication publishes,
 *    including through FOR ALL TABLES) stay in scope, so publishing an application table changes the digest;
 *  - the `public` schema row stays, with grants to platform-only roles removed; a grant of USAGE or CREATE to PUBLIC, anon or
 *    authenticated that the chain does not make therefore changes the digest;
 *  - the platform function `public.rls_auto_enable()` is dropped only while it is not executable by PUBLIC, anon or authenticated;
 *    an exposed one stays in scope (a freshly built local stack does not have it at all, hosted ones do);
 *  - function line endings: `lf` and `crlf` are dropped only for a complete conversion (no CRLF at all, or every line feed is part
 *    of a CRLF), because the production build comes from LF files and development bodies from a Windows working copy; a body with
 *    mixed endings keeps them, so it differs. The body hash itself is already exact apart from CRLF.
 */
export function applicationScope(snapshot) {
  const rows = new Map()
  for (const [id, payload] of snapshot.rows) {
    const [sec, key] = id.split('\u0001')
    if (['defacl', 'dbsetting', 'publication'].includes(sec)) continue
    if (sec === 'extension' && PLATFORM_EXTENSIONS.has(key)) continue
    if (sec === 'eventtrigger' && isPlatformEventTrigger(key, payload)) continue
    if (sec === 'schema' && key === 'public') {
      const acl = aclList(payload)
      const kept = Array.isArray(acl) ? acl.filter((item) => !PLATFORM_GRANTEES.has(aclGrantee(item))) : acl
      const { tail } = splitPayload(payload)
      rows.set(id, `owner=${fieldValue(payload, 'owner')}|acl=${kept === null ? 'NULL' : kept.join(',')}${tail}`)
      continue
    }
    if (sec === 'function' && key === 'public.rls_auto_enable()') {
      const acl = aclList(payload)
      const exposed = acl === undefined || acl === null || (Array.isArray(acl) && acl.some((item) => EXPOSED_GRANTEES.has(aclGrantee(item))))
      if (!exposed) continue
    }
    if (sec === 'function') {
      const lf = Number(fieldValue(payload, 'lf')), crlf = Number(fieldValue(payload, 'crlf'))
      if (Number.isFinite(lf) && Number.isFinite(crlf) && (crlf === 0 || crlf === lf)) { rows.set(id, withoutFields(payload, ['lf', 'crlf'])); continue }
    }
    rows.set(id, payload)
  }
  return { rows }
}

/** SHA-256 over the application scope: the digest recorded for an approved candidate build and compared on a target. */
export function applicationDigest(snapshot) { return snapshotDigest(applicationScope(snapshot)) }
