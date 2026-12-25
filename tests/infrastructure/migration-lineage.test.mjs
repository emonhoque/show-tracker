// Migration lineages and the historical archive (docs: supabase/README.md, supabase/migration-archive/chain-001/README.md).
//
// Three lineages exist: chain-001 (the 41 first migrations, archived unchanged), baseline-r1 (three files and the 55 incremental migrations
// that production and hosted development hold, archived unchanged) and baseline-r2 (the three consolidated files that install every new
// database). This test keeps them honest: each archive is complete and byte-exact, the
// baseline files are pinned the way applied migrations are, supabase/migrations holds exactly one lineage plus later incrementals, and
// the classifier recognises a database history as one lineage plus incrementals, never as a mixture. Later baseline revisions are
// declared in the same file at a release checkpoint; the mechanism for them is tested in baseline-revisions.test.mjs.
//
// Pinning a baseline file: it is pinned here when it is accepted, one set per revision in BASELINE_PINS. After that it is never edited
// (fix forward with an incremental migration, or create a new baseline revision at a release milestone; see the rolling convention in the
// baseline README).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { baselinesOf, classifyHistory, expectedHistory, loadLineages, newestBaseline, validateLineages, verifyArchive } from '../../scripts/lib/migration-lineage.mjs'
import { ACTIVE_DIR, CHAIN_ARCHIVE_DIR, baselineDir, revisionDir } from '../helpers/database/migration-source.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const lineages = loadLineages()
const chain = lineages.lineages['chain-001']
const base = newestBaseline(lineages)[1]
const sha = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex')
const read = (dir, name) => readFileSync(join(dir, name), 'utf8')
const sqlFiles = (dir) => readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()

// Every baseline revision, pinned at acceptance. A new revision adds its own set here and never changes another.
const BASELINE_PINS = {
  'baseline-r1': {
    '20261211150000_baseline_r1_schema.sql': 'fa37e90b56d3c06f7ad61a7a344b0140484e4a7813fb96c27202433da56b88b0',
    '20261211150100_baseline_r1_logic.sql': 'd1eafe19c72d9da514b644bc6f5d3361792a684bb9a1ea57acdb865d04176420',
    '20261211150200_baseline_r1_security.sql': '4e619bb1cd8796e0de6746e8af6fc2aa47b90252ad459b3fa33b3cebeb5e8506',
  },
  'baseline-r2': {
    '20270103000000_baseline_r2_schema.sql': '68c2f1c32f1dfe168c8636272f303f6a867eae1d7aabdd04f5d41ebc6ce08764',
    '20270103000100_baseline_r2_logic.sql': '70fda36b5ed5cc363574c11a75900c5b82d088372dceb603722b29df7ccd0de5',
    '20270103000200_baseline_r2_security.sql': '6bc4d1a4656835a262b942c23a5ca077d5aac505cf5d13a020528dd6ec402888',
  },
}

test('the lineage declaration is sound: ordered versions, matching file names, an archive for every superseded revision', () => {
  assert.deepEqual(validateLineages(lineages), [])
})

test('archive: the manifest, the files and SHA256SUMS agree, and nothing is missing or extra', () => {
  const manifest = JSON.parse(read(CHAIN_ARCHIVE_DIR, 'MANIFEST.json'))
  assert.equal(manifest.lineage, 'chain-001')
  assert.equal(manifest.count, 41)
  assert.deepEqual(sqlFiles(CHAIN_ARCHIVE_DIR), manifest.files.map((e) => e.file), 'the archive holds exactly the manifest files, in order')
  assert.deepEqual(sqlFiles(CHAIN_ARCHIVE_DIR), chain.files, 'lineages.json lists the same files')
  assert.deepEqual(chain.versions, chain.files.map((f) => f.slice(0, 14)))
  const sums = new Map(read(CHAIN_ARCHIVE_DIR, 'SHA256SUMS').trim().split('\n').map((l) => { const [digest, file] = l.split(/\s+\*?/); return [file, digest] }))
  assert.equal(sums.size, 41)
  let bytes = 0, lines = 0
  for (const e of manifest.files) {
    const text = read(CHAIN_ARCHIVE_DIR, e.file)
    assert.ok(!text.includes('\r'), `${e.file} is stored with LF line endings`)
    assert.equal(sha(text), e.sha256, `${e.file} differs from the manifest`)
    assert.equal(sums.get(e.file), e.sha256, `${e.file} differs from SHA256SUMS`)
    assert.equal(e.version, e.file.slice(0, 14))
    bytes += Buffer.byteLength(text); lines += text.split('\n').length - 1
  }
  assert.equal(bytes, manifest.bytes)
  assert.equal(lines, manifest.lines)
})

test('archive: every lineage that has an archive directory is sound by the generic check as well', () => {
  for (const [id, l] of Object.entries(lineages.lineages).filter(([, x]) => x.archive)) {
    assert.deepEqual(verifyArchive(join(ROOT, l.archive), id, [...l.files, ...(l.folded?.files ?? [])]), [], id)
  }
})

test('archive: every file is pinned by the applied-migration integrity test with the same digest', () => {
  const pins = readFileSync(join(ROOT, 'tests/infrastructure/migration-integrity.test.mjs'), 'utf8')
  const pinned = Object.fromEntries([...pins.matchAll(/'(\d{14}_[a-z0-9_]+\.sql)': '([0-9a-f]{64})'/g)].map((m) => [m[1], m[2]]))
  assert.equal(Object.keys(pinned).length, 41)
  const manifest = JSON.parse(read(CHAIN_ARCHIVE_DIR, 'MANIFEST.json'))
  for (const e of manifest.files) assert.equal(pinned[e.file], e.sha256, `${e.file} is pinned with a different digest`)
})

test('archive: the traceability record names every one of the 41 migrations', () => {
  const trace = read(CHAIN_ARCHIVE_DIR, 'TRACEABILITY.md')
  for (const v of chain.versions) assert.ok(trace.includes(`| ${v} |`), `${v} is missing from TRACEABILITY.md`)
})

test('baseline: every revision has three files, pinned, each one transaction, installing an empty database only', () => {
  assert.deepEqual(Object.keys(BASELINE_PINS), baselinesOf(lineages).map(([id]) => id), 'a pin set exists for every declared revision and for no other')
  for (const [id, revision] of baselinesOf(lineages)) {
    const dir = revisionDir(id)
    const files = sqlFiles(dir).filter((f) => revision.files.includes(f))
    assert.deepEqual(files, revision.files, `${id}: the three files`)
    assert.deepEqual(files.map((f) => f.slice(0, 14)), revision.versions)
    assert.deepEqual(Object.keys(BASELINE_PINS[id]), files, `${id}: the pins name exactly its files`)
    for (const f of files) {
      const text = read(dir, f)
      assert.ok(!text.includes('\r'), `${f} is stored with LF line endings`)
      assert.equal(sha(text), BASELINE_PINS[id][f], `${f} changed: an accepted baseline file is never edited`)
      assert.match(text, /^begin;$/m, `${f} opens a transaction`)
      assert.match(text.trimEnd(), /\ncommit;$/, `${f} ends by committing`)
    }
    assert.match(read(dir, files[0]), /This database already holds the Show Tracker schema/, `${id}: file 1 refuses a database that is not empty`)
  }
})

test('baseline: exactly the three initialization rows, and no member, administrator, invitation, credential or token', () => {
  const dir = baselineDir()
  const all = sqlFiles(dir).filter((f) => base.files.includes(f)).map((f) => read(dir, f)).join('\n')
  const inserts = all.split('\n').filter((l) => /^insert into /i.test(l))
  assert.deepEqual(inserts, [
    "insert into private.registration_policy (mode) values ('invite_only');",
    'insert into private.badge_input_epoch (epoch) values (1);',
    'insert into private.apple_music_release_matching (id, enabled) values (true, false);',
  ])
  // The only address-shaped text is the reserved .invalid placeholder that member removal writes over a removed account's address.
  const addresses = all.replace(/--.*$/gm, '').match(/[a-z0-9._'|-]*@[a-z0-9-]+\.[a-z]{2,}/gi) ?? []
  assert.ok(addresses.every((a) => a.endsWith('@removed.invalid')), `no e-mail address appears in executable SQL: ${addresses.join(', ')}`)
  assert.ok(!/(eyJ[A-Za-z0-9_-]{20,}|sk_(live|test)_|service_role_key|-----BEGIN)/.test(all), 'no credential-shaped value')
  assert.ok(!/_v1_import_backup|calendar_subscription/i.test(all.replace(/--.*$/gm, '')), 'the accepted exclusions stay excluded')
})

test('active migrations: exactly one lineage (the 41 chain files, or the three baseline files), then only later incrementals', () => {
  const files = sqlFiles(ACTIVE_DIR)
  const chainFiles = files.filter((f) => chain.files.includes(f))
  const baseFiles = files.filter((f) => base.files.includes(f))
  assert.ok(chainFiles.length === 0 || baseFiles.length === 0, 'the two lineages are never mixed in supabase/migrations')
  if (chainFiles.length) {
    assert.deepEqual(chainFiles, chain.files, 'the whole chain, in order')
    for (const f of chainFiles) assert.equal(read(ACTIVE_DIR, f).replace(/\r\n/g, '\n'), read(CHAIN_ARCHIVE_DIR, f), `${f} is not the archived original`)
  } else {
    assert.deepEqual(baseFiles, base.files, 'the whole baseline, in order')
  }
  for (const [id, revision] of baselinesOf(lineages).slice(0, -1)) assert.deepEqual(files.filter((f) => [...revision.files, ...(revision.folded?.files ?? [])].includes(f)), [], `${id}: a superseded revision and what it folded live in its archive, not in supabase/migrations`)
  const lastBaseline = base.versions[base.versions.length - 1]
  for (const f of files.filter((x) => !chainFiles.includes(x) && !baseFiles.includes(x))) {
    assert.match(f, /^\d{14}_[a-z0-9_]+\.sql$/)
    assert.ok(f.slice(0, 14) > lastBaseline, `${f}: an incremental migration is versioned after the baseline (${lastBaseline})`)
  }
})

test('lineage classifier: a history is one lineage plus the incremental migrations in order', () => {
  const inc = ['20280101000000', '20280102000000']
  const [newest] = newestBaseline(lineages)
  assert.deepEqual(classifyHistory(chain.versions, lineages), { ok: true, lineage: 'chain-001', incremental: [] })
  assert.deepEqual(classifyHistory(base.versions, lineages), { ok: true, lineage: newest, incremental: [] })
  assert.deepEqual(classifyHistory([...base.versions, inc[0]], lineages, inc), { ok: true, lineage: newest, incremental: [inc[0]] })
  // Production and hosted development: revision r1 and the 55 migrations folded into r2, then what comes after r2. The chain needs the same 55.
  const r1 = lineages.lineages['baseline-r1'], folded = r1.folded.versions
  assert.equal(folded.length, 55)
  assert.deepEqual(classifyHistory([...r1.versions, ...folded], lineages, inc), { ok: true, lineage: 'baseline-r1', incremental: folded })
  assert.deepEqual(classifyHistory([...r1.versions, ...folded, ...inc], lineages, inc), { ok: true, lineage: 'baseline-r1', incremental: [...folded, ...inc] })
  assert.deepEqual(classifyHistory([...chain.versions, ...folded, ...inc], lineages, inc), { ok: true, lineage: 'chain-001', incremental: [...folded, ...inc] })
  assert.deepEqual(expectedHistory(newest, lineages, inc), [...base.versions, ...inc])
  assert.deepEqual(expectedHistory('baseline-r1', lineages, inc), [...r1.versions, ...folded, ...inc])
  assert.equal(classifyHistory([...chain.versions].reverse(), lineages).ok, true, 'order of the list does not matter')
  const refuses = (versions, incremental = []) => assert.equal(classifyHistory(versions, lineages, incremental).ok, false)
  refuses(chain.versions.slice(0, 40))                       // one migration missing
  refuses(chain.versions.slice(1))                           // the first migration missing
  refuses([...chain.versions, base.versions[0]])             // chain plus a baseline version: mixed lineages
  refuses([...base.versions, chain.versions[0]])
  refuses([...r1.versions, ...folded, ...base.versions], inc) // production with r2 applied on top
  refuses([...r1.versions, ...inc], inc)                     // r1 without the folded migrations
  refuses([...r1.versions, ...folded.slice(1)])              // the first folded migration missing
  refuses([...base.versions, folded[0]])                     // r2 with a migration it already holds
  refuses(base.versions.slice(0, 2))                         // an unfinished baseline installation
  refuses([...base.versions, inc[1]], inc)                   // an incremental skipped
  refuses([...base.versions, '20261211150300'])              // an unknown version
  refuses([...base.versions, base.versions[0]])              // a repeated version
  refuses(['x'])
  refuses([])
})

test('scripts/check-migration-history.mjs: exit 0 for a known lineage, exit 1 for a mixed or incomplete history, versions only in the output', () => {
  const run = (versions) => spawnSync(process.execPath, [join(ROOT, 'scripts/check-migration-history.mjs'), ...versions], { encoding: 'utf8' })
  const chainRun = run(chain.versions), baseRun = run(base.versions)
  assert.equal(chainRun.status, 0); assert.equal(JSON.parse(chainRun.stdout).lineage, 'chain-001')
  assert.equal(baseRun.status, 0); assert.equal(JSON.parse(baseRun.stdout).lineage, newestBaseline(lineages)[0])
  const r1 = lineages.lineages['baseline-r1'], production = run([...r1.versions, ...r1.folded.versions])
  assert.equal(production.status, 0); assert.equal(JSON.parse(production.stdout).lineage, 'baseline-r1')
  assert.equal(run(chain.versions.slice(1)).status, 1)
  assert.equal(run([...chain.versions, base.versions[0]]).status, 1)
  assert.equal(run(['not-a-version']).status, 1)
})
