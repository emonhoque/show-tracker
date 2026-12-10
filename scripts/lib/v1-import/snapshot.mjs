// Source snapshot intake: integrity, schema compatibility, typed rows, exact counts and digests.
// Read-only. Nothing here connects to a database; the snapshot files are only read.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { parseCopyBlocks, parsePgTextArray } from './copy-parser.mjs'
import { SOURCE_TABLES, SOURCE_TABLE_NAMES, SOURCE_EMPTY_EXPECTED } from './source-contract.mjs'
import { isUuid } from './ids.mjs'

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

/** Verifies MANIFEST.sha256 against the files beside it. Never modifies anything. */
export function verifySnapshotManifest(dir) {
  const manifestPath = join(dir, 'MANIFEST.sha256')
  if (!existsSync(manifestPath)) return { ok: false, reason: 'MANIFEST.sha256 is missing', files: [], unlisted: [] }
  const entries = readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((line) => {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/i.exec(line.trim())
    if (!m) throw new Error('MANIFEST.sha256 has a line that is not "<sha256>  <path>"')
    return { expected: m[1].toLowerCase(), path: m[2].replace(/\\/g, '/') }
  })
  const files = entries.map((e) => {
    const full = join(dir, ...e.path.split('/'))
    if (!existsSync(full)) return { path: e.path, expected: e.expected, actual: null, ok: false }
    const actual = sha256(readFileSync(full))
    return { path: e.path, expected: e.expected, actual, ok: actual === e.expected }
  })
  const listed = new Set(entries.map((e) => e.path))
  const unlisted = walk(dir).map((f) => relative(dir, f).split(sep).join('/')).filter((p) => p !== 'MANIFEST.sha256' && !listed.has(p))
  return { ok: files.length > 0 && files.every((f) => f.ok), files, unlisted }
}

/** Parses CREATE TABLE and CREATE TYPE ... AS ENUM from a pg_dump schema file (public schema only). */
export function parseSourceSchema(schemaText) {
  const tables = {}
  const re = /CREATE TABLE IF NOT EXISTS "public"\."([a-z_]+)" \(\n([\s\S]*?)\n\);/g
  for (let m; (m = re.exec(schemaText));) {
    const columns = []
    for (const line of m[2].split('\n')) {
      const c = /^\s+"([a-z_]+)" /.exec(line)
      if (c) columns.push(c[1])
    }
    tables[m[1]] = columns
  }
  const enums = {}
  const ereg = /CREATE TYPE "public"\."([a-z_]+)" AS ENUM \(\n([\s\S]*?)\n\);/g
  for (let m; (m = ereg.exec(schemaText));) enums[m[1]] = [...m[2].matchAll(/'([^']*)'/g)].map((x) => x[1])
  return { tables, enums }
}

const PATTERNS = {
  uuid: (v) => isUuid(v),
  int: (v) => /^-?\d+$/.test(v),
  bool: (v) => v === 't' || v === 'f',
  timestamptz: (v) => /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?[+-]\d\d(:?\d\d)?$/.test(v),
  date: (v) => /^\d{4}-\d\d-\d\d$/.test(v),
}

/** Types one raw value. Returns { value } or { issue } (a rule name, never the value). */
export function coerceValue(raw, type, enums) {
  if (raw === null) return { value: null }
  if (type === 'text') return { value: raw }
  if (type.startsWith('enum:')) {
    const domain = enums[type.slice(5)]
    return domain && domain.includes(raw) ? { value: raw } : { issue: 'enum_value_unknown' }
  }
  if (type === 'jsonb') {
    try { return { value: JSON.parse(raw) } } catch { return { issue: 'json_invalid' } }
  }
  if (type === 'text[]') {
    try { return { value: parsePgTextArray(raw) } } catch { return { issue: 'array_invalid' } }
  }
  if (!PATTERNS[type](raw)) return { issue: `${type}_invalid` }
  if (type === 'int') return { value: Number(raw) }
  if (type === 'bool') return { value: raw === 't' }
  return { value: raw } // uuid, timestamptz, date stay exact strings (no JS Date round trip, so microseconds survive)
}

const cmp = (a, b) => (a === b ? 0 : a === null ? -1 : b === null ? 1 : typeof a === 'number' && typeof b === 'number' ? a - b : String(a) < String(b) ? -1 : 1)

// jsonb has no key order: serialize objects with sorted keys so a digest compares values, not the text a dump happened to use.
const canon = (v) => (v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canon).join(',')}]` : `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`)

export function tableDigest(name, rows) {
  const spec = SOURCE_TABLES[name]
  const cols = Object.keys(spec.columns)
  const keyIdx = spec.key.map((k) => cols.indexOf(k))
  const sorted = [...rows].sort((a, b) => {
    for (const i of keyIdx) { const d = cmp(a[i], b[i]); if (d) return d }
    for (let i = 0; i < cols.length; i++) { const d = cmp(canon(a[i]), canon(b[i])); if (d) return d }
    return 0
  })
  const h = createHash('sha256')
  for (const r of sorted) h.update(`[${r.map(canon).join(',')}]`).update('\n')
  return h.digest('hex')
}

/**
 * Reads a verified snapshot directory into typed rows.
 * @returns {{ manifest, inventory, tables: Record<string, object[]>, issues: object[], schema, snapshotFingerprint }}
 */
export function loadSnapshot(dir, { strict = true } = {}) {
  const manifest = verifySnapshotManifest(dir)
  const issues = []
  const add = (severity, rule, detail = {}) => issues.push({ severity, rule, ...detail })
  if (!manifest.ok) add('error', 'manifest_mismatch', { failing: manifest.files.filter((f) => !f.ok).map((f) => f.path) })
  if (manifest.unlisted.length) add('warning', 'files_not_in_manifest', { count: manifest.unlisted.length })

  const schemaText = readFileSync(join(dir, 'full-backup', 'schema.sql'), 'utf8')
  const dataText = readFileSync(join(dir, 'full-backup', 'data.sql'), 'utf8')
  const schema = parseSourceSchema(schemaText)
  const blocks = parseCopyBlocks(dataText)

  // 1. Source schema compatibility: the snapshot's public tables are exactly the contract's.
  const schemaTables = Object.keys(schema.tables).sort()
  for (const t of schemaTables) if (!SOURCE_TABLES[t]) add('error', 'source_table_unmapped', { table: t })
  for (const t of SOURCE_TABLE_NAMES) if (!schema.tables[t]) add('error', 'source_table_missing', { table: t })
  for (const t of SOURCE_TABLE_NAMES) {
    const want = Object.keys(SOURCE_TABLES[t].columns)
    const have = schema.tables[t]
    if (!have) continue
    for (const c of have) if (!want.includes(c)) add('error', 'source_column_unmapped', { table: t, column: c })
    for (const c of want) if (!have.includes(c)) add('error', 'source_column_missing', { table: t, column: c })
    const block = blocks.get(`public.${t}`)
    if (!block) {
      // pg_dump omits the COPY block for an empty table only when it has no rows; the contract tolerates that.
      continue
    }
    if (JSON.stringify(block.columns) !== JSON.stringify(want)) add('error', 'copy_columns_differ_from_contract', { table: t })
  }
  for (const key of blocks.keys()) {
    if (key.startsWith('public.') && !SOURCE_TABLES[key.slice(7)]) add('error', 'data_for_unmapped_public_table', { table: key })
  }

  // 2. Rows, typed. Issues carry rule names and counts only (never values).
  const tables = {}
  const inventory = {}
  for (const t of SOURCE_TABLE_NAMES) {
    const spec = SOURCE_TABLES[t]
    const cols = Object.keys(spec.columns)
    const block = blocks.get(`public.${t}`)
    const rawRows = block ? block.rows : []
    const typed = []
    const counts = {}
    const rows = rawRows.map((raw) => {
      const row = {}
      const arr = []
      cols.forEach((c, i) => {
        const r = coerceValue(raw[i], spec.columns[c], schema.enums)
        if (r.issue) { const k = `${c}:${r.issue}`; counts[k] = (counts[k] ?? 0) + 1; row[c] = null; arr.push(null) }
        else { row[c] = r.value; arr.push(r.value) }
      })
      typed.push(arr)
      return row
    })
    for (const [k, n] of Object.entries(counts)) {
      const [column, rule] = k.split(':')
      add('error', 'source_value_invalid', { table: t, column, check: rule, rows: n })
    }
    tables[t] = rows
    inventory[t] = { rows: rows.length, digest: tableDigest(t, typed) }
  }

  // 3. Tables V1 is expected not to use.
  const nonEmptyUnexpected = []
  for (const key of SOURCE_EMPTY_EXPECTED) {
    const block = blocks.get(key)
    if (block && block.rows.length) nonEmptyUnexpected.push({ table: key, rows: block.rows.length })
  }
  for (const e of nonEmptyUnexpected) add(strict ? 'error' : 'warning', 'source_table_expected_empty_is_not', e)

  const snapshotFingerprint = sha256(Buffer.from(manifest.files.map((f) => `${f.path}:${f.actual}`).join('\n')))
  return { manifest, inventory, tables, issues, schema, snapshotFingerprint, unexpectedNonEmpty: nonEmptyUnexpected }
}
