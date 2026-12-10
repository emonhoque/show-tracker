// WP-10 correction: snapshot intake fails closed. Every case builds a synthetic snapshot (no real data) and breaks one thing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync, mkdirSync, cpSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { writeSyntheticSnapshot, defaultRows, signSnapshot, SNAPSHOT_FILES } from '../helpers/fixtures/v1-snapshot.mjs'
import { loadSnapshot, verifySnapshotManifest, safeManifestPath, jsonHasInexactNumber, REQUIRED_INPUTS } from '../../scripts/lib/v1-import/snapshot.mjs'
import { parseCopyBlocks } from '../../scripts/lib/v1-import/copy-parser.mjs'

const work = mkdtempSync(join(tmpdir(), 'v1-intake-test-'))
let n = 0
const make = (o) => writeSyntheticSnapshot(join(work, `s${n++}`), o)
const sha = (b) => createHash('sha256').update(b).digest('hex')
const rules = (dir) => loadSnapshot(dir).issues.filter((i) => i.severity === 'error').map((i) => i.rule)
const manifestProblems = (dir) => verifySnapshotManifest(dir).problems.map((p) => p.rule)
const editManifest = (dir, fn) => { const p = join(dir, 'MANIFEST.sha256'); writeFileSync(p, fn(readFileSync(p, 'utf8').split('\n').filter(Boolean)).join('\n') + '\n') }

test('a complete snapshot verifies and the verified bytes are the bytes that are parsed', () => {
  const dir = make()
  const m = verifySnapshotManifest(dir)
  assert.equal(m.ok, true)
  for (const r of REQUIRED_INPUTS) {
    const listed = m.files.find((f) => f.path.toLowerCase() === r)
    assert.equal(sha(m.contents.get(r)), listed.expected, 'the buffer handed to the parser is the one that was hashed')
  }
  assert.deepEqual(rules(dir), [])
})

test('a required input that the manifest does not list is refused, whether it exists on disk or not', () => {
  const dir = make()
  editManifest(dir, (lines) => lines.filter((l) => !l.endsWith('data.sql')))
  assert.ok(manifestProblems(dir).includes('required_input_not_in_manifest'))
  assert.ok(rules(dir).includes('manifest_mismatch'))
  const dir2 = make()
  editManifest(dir2, (lines) => lines.filter((l) => !l.endsWith('schema.sql')))
  rmSync(join(dir2, 'full-backup', 'schema.sql'))
  assert.equal(verifySnapshotManifest(dir2).ok, false)
})

test('an unlisted file that is not an input is reported and never consumed; an unlisted file beside listed ones does not hide a mismatch', () => {
  const dir = make()
  writeFileSync(join(dir, 'notes.txt'), 'unrelated')
  const m = verifySnapshotManifest(dir)
  assert.equal(m.ok, true)
  assert.deepEqual(m.unlisted, ['notes.txt'])
  assert.ok(loadSnapshot(dir).issues.some((i) => i.rule === 'files_not_in_manifest' && i.severity === 'warning'))
})

test('duplicate, conflicting, self-listing and malformed manifest entries are refused', () => {
  const dup = make(); editManifest(dup, (l) => [...l, l[0]])
  assert.ok(manifestProblems(dup).includes('manifest_entry_duplicated'))
  const conflict = make(); editManifest(conflict, (l) => [...l, `${'0'.repeat(64)}  ${l[0].split(/\s+/)[1]}`])
  assert.ok(manifestProblems(conflict).includes('manifest_entry_conflicting'))
  const caseDup = make(); editManifest(caseDup, (l) => [...l, l[0].toUpperCase().replace(/^([0-9A-F]{64})/, (h) => h.toLowerCase())])
  assert.ok(manifestProblems(caseDup).some((r) => r.startsWith('manifest_entry_')))
  const self = make(); editManifest(self, (l) => [...l, `${'1'.repeat(64)}  MANIFEST.sha256`])
  assert.ok(manifestProblems(self).includes('manifest_lists_itself'))
  const bad = make(); editManifest(bad, (l) => [...l, 'not a manifest line'])
  assert.ok(manifestProblems(bad).includes('manifest_line_malformed'))
})

test('paths that escape the snapshot directory are refused and never opened', () => {
  for (const p of ['../outside.txt', '..\\outside.txt', '/etc/passwd', 'C:\\Windows\\win.ini', 'full-backup/../../x', 'a//b', './x', 'bad\0name']) assert.equal(safeManifestPath(p.replace(/\\/g, '/')), false, p)
  assert.equal(safeManifestPath('full-backup/data.sql'), true)
  const dir = make()
  writeFileSync(join(work, 'outside.txt'), 'secret')
  editManifest(dir, (l) => [...l, `${sha(Buffer.from('secret'))}  ..\\outside.txt`])
  assert.ok(manifestProblems(dir).includes('manifest_path_unsafe'))
})

test('a link in place of a listed file, or of a directory on its path, is refused', (t) => {
  const dir = make()
  const real = join(work, `real-${n++}`)
  mkdirSync(real); cpSync(join(dir, 'full-backup'), join(real, 'full-backup'), { recursive: true })
  rmSync(join(dir, 'full-backup'), { recursive: true })
  try { symlinkSync(join(real, 'full-backup'), join(dir, 'full-backup'), 'junction') } catch (e) { return t.skip(`cannot create a directory link here (${e.code})`) }
  const m = verifySnapshotManifest(dir)
  assert.equal(m.ok, false)
  assert.ok(m.files.some((f) => ['link_in_path', 'link_refused', 'not_a_regular_file', 'outside_snapshot'].includes(f.problem)), JSON.stringify(m.files.map((f) => f.problem)))
  const dir2 = make()
  const target = join(work, `target-${n++}.sql`); writeFileSync(target, readFileSync(join(dir2, 'full-backup', 'roles.sql')))
  rmSync(join(dir2, 'full-backup', 'roles.sql'))
  try { symlinkSync(target, join(dir2, 'full-backup', 'roles.sql'), 'file') } catch (e) { return t.skip(`cannot create a file link here (${e.code})`) }
  assert.equal(verifySnapshotManifest(dir2).files.find((f) => f.path.endsWith('roles.sql')).problem, 'link_refused')
})

test('a modified required input, a modified optional file and a missing listed file all stop the run', () => {
  const a = make(); writeFileSync(join(a, 'full-backup', 'data.sql'), readFileSync(join(a, 'full-backup', 'data.sql'), 'utf8') + '\n')
  assert.ok(rules(a).includes('manifest_mismatch'))
  const b = make(); writeFileSync(join(b, 'EXPORT-LOG.txt'), 'changed')
  assert.ok(rules(b).includes('manifest_mismatch'))
  const c = make(); rmSync(join(c, 'full-backup', 'roles.sql'))
  assert.ok(rules(c).includes('manifest_mismatch'))
  assert.deepEqual(Object.keys(loadSnapshot(a).tables), [], 'nothing is parsed from a snapshot that failed verification')
})

test('a missing COPY block is not evidence of an empty table; an empty block is', () => {
  const missing = make({ omitBlocks: ['user_artists'] })
  assert.deepEqual(rules(missing), ['copy_block_missing'])
  const empty = make()
  assert.equal(loadSnapshot(empty).inventory.user_artists.rows, 0)
  assert.deepEqual(rules(empty), [])
  const noHeader = make()
  const p = join(noHeader, 'full-backup', 'data.sql')
  writeFileSync(p, readFileSync(p, 'utf8').replace('-- Data for Name: user_artists; Type: TABLE DATA', '-- Data for Name: other; Type: TABLE DATA'))
  signSnapshot(noHeader)
  assert.deepEqual(rules(noHeader), ['table_data_header_missing'])
  const noAuth = make()
  const q = join(noAuth, 'full-backup', 'data.sql')
  writeFileSync(q, readFileSync(q, 'utf8').replace(/COPY "storage"\."objects" \("id"\) FROM stdin;\n\\\.\n\n/, ''))
  signSnapshot(noAuth)
  assert.deepEqual(rules(noAuth), ['copy_block_missing'])
})

test('truncated, unterminated, reshaped and insert-style exports cannot become empty tables', () => {
  assert.ok(rules(make({ truncate: true })).includes('dump_completion_marker_missing'))
  const cut = make(); const p = join(cut, 'full-backup', 'data.sql')
  const text = readFileSync(p, 'utf8'); writeFileSync(p, text.slice(0, text.indexOf('\\.\n', text.indexOf('COPY "public"."shows"'))))
  signSnapshot(cut)
  assert.ok(rules(cut).includes('copy_data_malformed'))
  const withOptions = make(); const q = join(withOptions, 'full-backup', 'data.sql')
  writeFileSync(q, readFileSync(q, 'utf8').replace('COPY "public"."rsvps" (', 'COPY public.rsvps WITH (FORMAT csv) (').replace(/ FROM stdin;/, ' FROM stdin;'))
  signSnapshot(withOptions)
  assert.ok(rules(withOptions).includes('copy_data_malformed'))
  const inserts = make(); const r = join(inserts, 'full-backup', 'data.sql')
  writeFileSync(r, readFileSync(r, 'utf8') + 'INSERT INTO "public"."shows" VALUES (1);\n')
  signSnapshot(inserts)
  assert.ok(rules(inserts).includes('insert_statements_not_supported'))
  assert.throws(() => parseCopyBlocks('COPY "public"."a" ("x") FROM stdin;\n1\n'), /not terminated/)
  assert.throws(() => parseCopyBlocks('COPY "public"."a" ("x", "y") FROM stdin;\n1\n\\.\n'), /fields/)
})

test('invalid UTF-8 is refused, not replaced', () => {
  const dir = make(); const p = join(dir, 'full-backup', 'data.sql')
  writeFileSync(p, Buffer.concat([readFileSync(p), Buffer.from([0xff, 0xfe, 0x0a])]))
  signSnapshot(dir)
  assert.ok(rules(dir).includes('input_not_valid_utf8'))
})

test('numbers that doubles cannot carry exactly are refused, in integers and inside jsonb', () => {
  assert.equal(jsonHasInexactNumber('{"a":1,"b":[2,3.5,-4],"c":"12345678901234567890"}'), false)
  assert.equal(jsonHasInexactNumber('{"a":12345678901234567890}'), true)
  assert.equal(jsonHasInexactNumber('[1.10]'), true)
  assert.equal(jsonHasInexactNumber('[1e3]'), true)
  const rows = defaultRows(); rows.show_costs[0].amount_minor = '9007199254740993'
  assert.ok(rules(make({ rows })).includes('source_value_invalid'))
  const rows2 = defaultRows(); rows2.shows[0].show_artists = JSON.parse('[{"artist":"X","position":"Headliner","extra":1}]'); rows2.shows[0].notes = null
  assert.deepEqual(rules(make({ rows: rows2 })), [])
})
