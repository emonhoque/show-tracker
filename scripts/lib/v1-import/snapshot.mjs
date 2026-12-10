// Source snapshot intake: integrity, schema compatibility, typed rows, exact counts and digests.
// Read-only. Nothing here connects to a database; the snapshot files are only read.
import { createHash } from 'node:crypto'
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { parseCopyBlocks, parsePgTextArray } from './copy-parser.mjs'
import { SOURCE_TABLES, SOURCE_TABLE_NAMES, SOURCE_EMPTY_EXPECTED } from './source-contract.mjs'
import { isUuid } from './ids.mjs'

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

/** Lists files below dir without following links (a link is reported as a file so that it can be refused or ignored). */
function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    const st = lstatSync(full)
    if (st.isDirectory() && !st.isSymbolicLink()) out.push(...walk(full))
    else out.push(full)
  }
  return out
}

// The inputs the importer consumes. Each must be listed in the manifest and is read exactly once, from the same bytes that
// were hashed, so a file cannot change between the integrity check and the parse.
export const REQUIRED_INPUTS = ['full-backup/schema.sql', 'full-backup/data.sql']

/** A manifest path is a relative, forward-slash path with no empty, "." or ".." segment, no drive letter and no NUL. */
export function safeManifestPath(path) {
  if (typeof path !== 'string' || !path || path.includes('\0') || isAbsolute(path) || /^[A-Za-z]:/.test(path) || path.startsWith('/')) return false
  return path.split('/').every((seg) => seg !== '' && seg !== '.' && seg !== '..')
}

/**
 * Reads one file for verification without following a link: it must be a regular file inside the snapshot directory and
 * the handle that is read must be the same file that was inspected.
 * @returns {{ buffer?: Buffer, problem?: string }}
 */
function readRegularFile(root, rel) {
  const full = join(root, ...rel.split('/'))
  let st
  try { st = lstatSync(full) } catch { return { problem: 'missing' } }
  if (st.isSymbolicLink()) return { problem: 'link_refused' }
  if (!st.isFile()) return { problem: 'not_a_regular_file' }
  let real
  try { real = realpathSync(full) } catch { return { problem: 'missing' } }
  const inside = relative(realpathSync(root), real)
  if (inside.startsWith('..') || isAbsolute(inside)) return { problem: 'outside_snapshot' }
  // A directory link anywhere on the path also shows up as a different real path from the lexical one.
  if (resolve(real).toLowerCase() !== resolve(realpathSync(root), ...rel.split('/')).toLowerCase()) return { problem: 'link_in_path' }
  const fd = openSync(full, 'r')
  try {
    const open = fstatSync(fd)
    if (open.ino !== st.ino || open.dev !== st.dev || open.size !== st.size) return { problem: 'changed_while_reading' }
    const buffer = Buffer.alloc(open.size)
    let off = 0
    while (off < open.size) { const n = readSync(fd, buffer, off, open.size - off, off); if (!n) break; off += n }
    if (off !== open.size) return { problem: 'changed_while_reading' }
    return { buffer }
  } finally { closeSync(fd) }
}

/**
 * Verifies MANIFEST.sha256 against the files beside it. Never modifies anything.
 * Fails closed: duplicate or conflicting entries, unsafe paths, links, missing files and a required input that is not
 * listed all make `ok` false. `contents` holds the verified bytes of the required inputs (the only files that are parsed).
 */
export function verifySnapshotManifest(dir) {
  const result = { ok: false, files: [], unlisted: [], problems: [], contents: new Map() }
  const problem = (rule, detail = {}) => result.problems.push({ rule, ...detail })
  let manifestRaw
  const manifestFile = readRegularFile(dir, 'MANIFEST.sha256')
  if (manifestFile.problem) { problem('manifest_unreadable', { reason: manifestFile.problem }); result.reason = 'MANIFEST.sha256 is missing or unreadable'; return result }
  manifestRaw = new TextDecoder('utf-8', { fatal: false }).decode(manifestFile.buffer)
  const entries = []
  for (const line of manifestRaw.replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean)) {
    const m = /^([0-9a-f]{64}) +\*?(.+)$/i.exec(line.trim())
    if (!m) { problem('manifest_line_malformed'); continue }
    entries.push({ expected: m[1].toLowerCase(), path: m[2].replace(/\\/g, '/') })
  }
  const seen = new Map()
  const usable = []
  for (const e of entries) {
    if (!safeManifestPath(e.path)) { problem('manifest_path_unsafe'); continue }
    const key = e.path.toLowerCase()
    if (e.path === 'MANIFEST.sha256') { problem('manifest_lists_itself'); continue }
    if (seen.has(key)) { problem(seen.get(key) === e.expected ? 'manifest_entry_duplicated' : 'manifest_entry_conflicting'); continue }
    seen.set(key, e.expected)
    usable.push(e)
  }
  for (const req of REQUIRED_INPUTS) if (!seen.has(req.toLowerCase())) problem('required_input_not_in_manifest', { path: req })
  const required = new Set(REQUIRED_INPUTS.map((r) => r.toLowerCase()))
  for (const e of usable) {
    const read = readRegularFile(dir, e.path)
    if (read.problem) { result.files.push({ path: e.path, expected: e.expected, actual: null, ok: false, problem: read.problem }); continue }
    const actual = sha256(read.buffer)
    const ok = actual === e.expected
    result.files.push({ path: e.path, expected: e.expected, actual, ok })
    if (ok && required.has(e.path.toLowerCase())) result.contents.set(REQUIRED_INPUTS.find((r) => r.toLowerCase() === e.path.toLowerCase()), read.buffer)
  }
  const listed = new Set(usable.map((e) => e.path.toLowerCase()))
  result.unlisted = walk(dir).map((f) => relative(dir, f).split(sep).join('/')).filter((p) => p !== 'MANIFEST.sha256' && !listed.has(p.toLowerCase()))
  const unlistedRequired = result.unlisted.filter((p) => required.has(p.toLowerCase()))
  for (const p of unlistedRequired) problem('required_input_not_in_manifest', { path: p })
  result.ok = result.problems.length === 0 && result.files.length > 0 && result.files.every((f) => f.ok) && REQUIRED_INPUTS.every((r) => result.contents.has(r))
  return result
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

/** True when a JSON text holds a number literal that JavaScript cannot carry unchanged (too many digits, exponent, trailing zeros). */
export function jsonHasInexactNumber(raw) {
  let i = 0
  while (i < raw.length) {
    const ch = raw[i]
    if (ch === '"') { for (i++; i < raw.length && raw[i] !== '"'; i++) if (raw[i] === '\\') i++; i++; continue }
    if (ch === '-' || (ch >= '0' && ch <= '9')) {
      let j = i + 1
      while (j < raw.length && /[0-9.eE+-]/.test(raw[j])) j++
      const token = raw.slice(i, j)
      if (String(Number(token)) !== token) return true
      i = j; continue
    }
    i++
  }
  return false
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
    let value
    try { value = JSON.parse(raw) } catch { return { issue: 'json_invalid' } }
    // JavaScript numbers are doubles: a number that would not survive the round trip is refused, never rounded.
    if (jsonHasInexactNumber(raw)) return { issue: 'json_number_not_exact' }
    return { value }
  }
  if (type === 'text[]') {
    try { return { value: parsePgTextArray(raw) } } catch { return { issue: 'array_invalid' } }
  }
  if (!PATTERNS[type](raw)) return { issue: `${type}_invalid` }
  if (type === 'int') return Number.isSafeInteger(Number(raw)) ? { value: Number(raw) } : { issue: 'int_out_of_safe_range' }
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
  if (!manifest.ok) {
    add('error', 'manifest_mismatch', { failing: manifest.files.filter((f) => !f.ok).map((f) => f.path), problems: manifest.problems.map((p) => p.rule) })
    // Nothing is parsed from a snapshot whose integrity could not be established.
    return { manifest, inventory: {}, tables: {}, issues, schema: { tables: {}, enums: {} }, snapshotFingerprint: sha256(Buffer.from('unverified')), unexpectedNonEmpty: [] }
  }
  if (manifest.unlisted.length) add('warning', 'files_not_in_manifest', { count: manifest.unlisted.length })

  // The verified bytes are the only bytes parsed. Invalid UTF-8 is refused rather than silently replaced.
  const decode = (rel) => {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(manifest.contents.get(rel)) } catch { add('error', 'input_not_valid_utf8', { file: rel }); return '' }
  }
  const schemaText = decode('full-backup/schema.sql')
  const dataText = decode('full-backup/data.sql')
  // A truncated data export would simply end early: it must carry pg_dump's completion marker. (The schema file of the
  // accepted export has no marker; a truncated schema loses a table definition, which the contract check below refuses.)
  if (dataText && !/^-- PostgreSQL database dump complete$/m.test(dataText)) add('error', 'dump_completion_marker_missing', { file: 'full-backup/data.sql' })
  const schema = parseSourceSchema(schemaText)
  let blocks = new Map()
  try { blocks = parseCopyBlocks(dataText) } catch (e) { add('error', 'copy_data_malformed', { reason: String(e.message).replace(/[^A-Za-z0-9_. :,()-]/g, '').slice(0, 120) }) }
  if (/^INSERT INTO "?public"?\./m.test(dataText)) add('error', 'insert_statements_not_supported', {})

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
      // The accepted export (pg_dump 17, supabase db dump) writes a COPY block for every table, an empty one included. A
      // table without one is not evidence that the table was empty, so the run stops.
      add('error', 'copy_block_missing', { table: t })
      continue
    }
    if (!new RegExp(`^-- Data for Name: ${t}; Type: TABLE DATA; Schema: public;`, 'm').test(dataText)) add('error', 'table_data_header_missing', { table: t })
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
    if (!block) add('error', 'copy_block_missing', { table: key })
    if (block && block.rows.length) nonEmptyUnexpected.push({ table: key, rows: block.rows.length })
  }
  for (const e of nonEmptyUnexpected) add(strict ? 'error' : 'warning', 'source_table_expected_empty_is_not', e)

  const snapshotFingerprint = sha256(Buffer.from(manifest.files.map((f) => `${f.path}:${f.actual}`).join('\n')))
  return { manifest, inventory, tables, issues, schema, snapshotFingerprint, unexpectedNonEmpty: nonEmptyUnexpected }
}
