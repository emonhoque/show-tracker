// Recurring baseline revisions (DR-150 stage 1; docs: supabase/README.md, "Rolling baseline convention"). The repository holds one revision
// today, so a second one is built here from synthetic lineages and files in a temporary directory, never in supabase/. What is proved:
// a database of an older revision (or of the historical chain) is classified and planned the incrementals that later revisions folded
// and then the ones still in supabase/migrations, a fresh database installs the newest revision, archived files stay pinned and
// locatable, and every wrong history is refused with its reason.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  archiveRecords, classifyHistory, expectedHistory, fileLocations, incrementalSequence, pinOf, planApplication, readFoldedFiles, readIncrementalFiles,
  validateLineages, verifyArchive, verifyIncrementalPins,
} from '../../scripts/lib/migration-lineage.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const name = (v, n) => `${v}_${n}.sql`
const CHAIN = ['20260101000000', '20260102000000']
const R1 = ['20260110000000', '20260110000100', '20260110000200']
const FOLDED = ['20260120000000', '20260125000000']
const R2 = ['20260201000000', '20260201000100', '20260201000200']
const AFTER = ['20260210000000', '20260215000000']
const lineages = {
  format: 1,
  lineages: {
    'chain-001': { kind: 'chain', versions: CHAIN, files: CHAIN.map((v) => name(v, 'chain')), archive: 'supabase/migration-archive/chain-001' },
    'baseline-r1': {
      kind: 'baseline', versions: R1, files: R1.map((v, i) => name(v, `baseline_r1_${['schema', 'logic', 'security'][i]}`)), supersedes: 'chain-001',
      archive: 'supabase/migration-archive/baseline-r1', folded: { versions: FOLDED, files: FOLDED.map((v) => name(v, 'folded')) },
    },
    'baseline-r2': { kind: 'baseline', versions: R2, files: R2.map((v, i) => name(v, `baseline_r2_${['schema', 'logic', 'security'][i]}`)), supersedes: 'baseline-r1' },
  },
}
const withLineages = (change) => { const copy = structuredClone(lineages); change(copy.lineages); return copy }

test('the declaration of three lineages is sound, and each kind of unsoundness is named', () => {
  assert.deepEqual(validateLineages(lineages), [])
  assert.match(validateLineages(withLineages((l) => { l['baseline-r2'].versions[0] = '20260101000000'; l['baseline-r2'].files[0] = name('20260101000000', 'x') })).join(), /not after/, 'a revision before what it supersedes')
  assert.match(validateLineages(withLineages((l) => { l['baseline-r2'].versions[0] = FOLDED[0]; l['baseline-r2'].files[0] = name(FOLDED[0], 'x') })).join(), /not after/, 'a revision that starts inside what the older one folded')
  assert.match(validateLineages(withLineages((l) => { delete l['baseline-r1'].archive })).join(), /names no archive/, 'a superseded revision without an archive')
  assert.match(validateLineages(withLineages((l) => { l['baseline-r2'].supersedes = 'chain-001' })).join(), /must say that it supersedes baseline-r1/)
  assert.match(validateLineages(withLineages((l) => { l['baseline-r2'].folded = { versions: ['20260301000000'], files: [name('20260301000000', 'x')] } })).join(), /newest baseline folds nothing/)
  assert.match(validateLineages(withLineages((l) => { l['baseline-r1'].folded.files[1] = name('20260125000001', 'folded') })).join(), /do not match its versions/)
  assert.match(validateLineages(withLineages((l) => { l['baseline-r1'].versions[1] = 'x' })).join(), /14-digit/)
})

test('every lineage needs the incrementals folded from its own revision onward, then those still in supabase/migrations', () => {
  assert.deepEqual(incrementalSequence('baseline-r2', lineages, AFTER), AFTER)
  assert.deepEqual(incrementalSequence('baseline-r1', lineages, AFTER), [...FOLDED, ...AFTER])
  assert.deepEqual(incrementalSequence('chain-001', lineages, AFTER), [...FOLDED, ...AFTER])
  assert.deepEqual(expectedHistory('baseline-r1', lineages, AFTER), [...R1, ...FOLDED, ...AFTER])
  assert.deepEqual(expectedHistory('baseline-r2', lineages, AFTER), [...R2, ...AFTER])
  assert.throws(() => incrementalSequence('baseline-r9', lineages, []), /unknown lineage/)
})

test('classification: an r1 database holds none, some or all of what r2 folded; an r2 database never holds them', () => {
  const ok = (versions, lineage, incremental) => assert.deepEqual(classifyHistory(versions, lineages, AFTER), { ok: true, lineage, incremental })
  ok(R1, 'baseline-r1', [])
  ok([...R1, FOLDED[0]], 'baseline-r1', [FOLDED[0]])
  ok([...R1, ...FOLDED], 'baseline-r1', FOLDED)
  ok([...R1, ...FOLDED, AFTER[0]], 'baseline-r1', [...FOLDED, AFTER[0]])
  ok([...CHAIN, ...FOLDED, ...AFTER], 'chain-001', [...FOLDED, ...AFTER])
  ok(R2, 'baseline-r2', [])
  ok([...R2, AFTER[0]], 'baseline-r2', [AFTER[0]])
  const refused = (versions, why) => assert.equal(classifyHistory(versions, lineages, AFTER).ok, false, why)
  refused([...R1, FOLDED[1]], 'a folded incremental skipped')
  refused([...R1, AFTER[0]], 'all the folded ones skipped')
  refused([...R1, ...R2], 'two revisions mixed')
  refused([...R2, FOLDED[0]], 'an r2 database holding what r1 folded')
  refused([...R2.slice(0, 2)], 'a partial revision')
  refused([...CHAIN, ...R2], 'the chain with a baseline')
})

test('planning: a fresh database installs the newest revision; an older one is brought up by the folded files, then the later ones', () => {
  const plan = (versions, state = 'populated') => planApplication(versions, state, lineages, AFTER)
  assert.deepEqual(plan([], 'empty'), { ok: true, action: 'install-baseline', lineage: 'baseline-r2', apply: [...R2, ...AFTER] })
  assert.deepEqual(plan(R2), { ok: true, action: 'apply-incremental', lineage: 'baseline-r2', apply: AFTER })
  assert.deepEqual(plan([...R2, ...AFTER]), { ok: true, action: 'up-to-date', lineage: 'baseline-r2', apply: [] })
  assert.deepEqual(plan(R1), { ok: true, action: 'apply-incremental', lineage: 'baseline-r1', apply: [...FOLDED, ...AFTER] })
  assert.deepEqual(plan([...R1, FOLDED[0]]), { ok: true, action: 'apply-incremental', lineage: 'baseline-r1', apply: [FOLDED[1], ...AFTER] })
  assert.deepEqual(plan([...R1, ...FOLDED]), { ok: true, action: 'apply-incremental', lineage: 'baseline-r1', apply: AFTER })
  assert.deepEqual(plan([...CHAIN]), { ok: true, action: 'apply-incremental', lineage: 'chain-001', apply: [...FOLDED, ...AFTER] })
  assert.match(plan(R1.slice(0, 2)).reason, /partial installation of baseline-r1/)
  assert.match(plan(R2.slice(0, 1)).reason, /partial installation of baseline-r2/)
  assert.match(plan([...R1, ...R2]).reason, /no known lineage/)
  assert.match(plan([], 'populated').reason, /never applied to a populated one/)
})

test('locating files: superseded and folded files are in their archive, the newest revision and later files in supabase/migrations', () => {
  const where = fileLocations(lineages, AFTER.map((v) => name(v, 'later')))
  assert.equal(where.get(name(CHAIN[0], 'chain')), `supabase/migration-archive/chain-001/${name(CHAIN[0], 'chain')}`)
  assert.equal(where.get(lineages.lineages['baseline-r1'].files[0]), `supabase/migration-archive/baseline-r1/${lineages.lineages['baseline-r1'].files[0]}`)
  assert.equal(where.get(name(FOLDED[1], 'folded')), `supabase/migration-archive/baseline-r1/${name(FOLDED[1], 'folded')}`)
  assert.equal(where.get(lineages.lineages['baseline-r2'].files[2]), `supabase/migrations/${lineages.lineages['baseline-r2'].files[2]}`)
  assert.equal(where.get(name(AFTER[1], 'later')), `supabase/migrations/${name(AFTER[1], 'later')}`)
})

// A temporary repository: an archive that holds r1 and what it folded, an active directory with r2 and later migrations.
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'st-revisions-'))
  const archive = join(root, 'supabase/migration-archive/baseline-r1'), active = join(root, 'supabase/migrations')
  mkdirSync(archive, { recursive: true }); mkdirSync(active, { recursive: true })
  const r1 = lineages.lineages['baseline-r1']
  const texts = new Map([...r1.files, ...r1.folded.files].map((f) => [f, `begin;\n-- ${f}\ncommit;\n`]))
  for (const [f, t] of texts) writeFileSync(join(archive, f), t)
  for (const [f, t] of Object.entries(archiveRecords('baseline-r1', texts))) writeFileSync(join(archive, f), t)
  for (const f of lineages.lineages['baseline-r2'].files) writeFileSync(join(active, f), `begin;\n-- ${f}\ncommit;\n`)
  for (const v of AFTER) writeFileSync(join(active, name(v, 'later')), `begin;\n-- ${v}\ncommit;\n`)
  return { root, archive, active, texts }
}

test('pins: folded files are read from the archive and stay pinned, later files are read from supabase/migrations, tampering is found in either', () => {
  const { root, archive, active, texts } = fixture()
  try {
    const folded = lineages.lineages['baseline-r1'].folded.files
    const pins = { ...Object.fromEntries(folded.map((f) => [f, pinOf(texts.get(f))])), [name(AFTER[0], 'later')]: pinOf(`begin;\n-- ${AFTER[0]}\ncommit;\n`) }
    const read = () => new Map([...readFoldedFiles(lineages, root), ...readIncrementalFiles(active, R2.at(-1))])
    const floor = R1.at(-1)
    assert.deepEqual([...read().keys()], [...folded, ...AFTER.map((v) => name(v, 'later'))], 'the revision files are not incrementals')
    assert.deepEqual(verifyIncrementalPins(read(), pins, floor), [])
    writeFileSync(join(archive, folded[0]), 'begin;\n-- edited\ncommit;\n')
    assert.match(verifyIncrementalPins(read(), pins, floor).join('\n'), new RegExp(`${folded[0]}: changed since it was pinned`))
    writeFileSync(join(archive, folded[0]), texts.get(folded[0]))
    rmSync(join(archive, folded[1]))
    assert.throws(() => read(), /ENOENT/, 'a folded file missing from its archive is an error, not a silent omission')
    writeFileSync(join(archive, folded[1]), texts.get(folded[1]))
    assert.match(verifyIncrementalPins(read(), { ...pins, [lineages.lineages['baseline-r2'].files[0]]: pinOf('x') }, floor).join('\n'), /pinned but missing|not an incremental/, 'a pin on a baseline file of the newest revision does not pass as an incremental')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('archives: the records written for a revision verify, and every change to the archive is found', () => {
  const { root, archive, texts } = fixture()
  try {
    const r1 = lineages.lineages['baseline-r1']
    const files = [...r1.files, ...r1.folded.files]
    assert.deepEqual(verifyArchive(archive, 'baseline-r1', files), [])
    writeFileSync(join(archive, files[0]), `${texts.get(files[0])}-- appended\n`)
    assert.match(verifyArchive(archive, 'baseline-r1', files).join('\n'), /differs from the manifest/)
    writeFileSync(join(archive, files[0]), texts.get(files[0]).replace(/\n/g, '\r\n'))
    assert.match(verifyArchive(archive, 'baseline-r1', files).join('\n'), /LF line endings/)
    writeFileSync(join(archive, files[0]), texts.get(files[0]))
    writeFileSync(join(archive, name('20260101000001', 'extra')), 'select 1;\n')
    assert.match(verifyArchive(archive, 'baseline-r1', files).join('\n'), /does not hold exactly the declared files/)
    rmSync(join(archive, name('20260101000001', 'extra')))
    assert.match(verifyArchive(archive, 'baseline-r9', files).join('\n'), /names lineage baseline-r1/)
    assert.deepEqual(verifyArchive(archive, 'baseline-r1', files), [])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('scripts/check-migration-history.mjs plans an r1 database through the archived files and refuses an unsound declaration', () => {
  const { root, active } = fixture()
  try {
    const declared = join(root, 'lineages.json')
    writeFileSync(declared, JSON.stringify(lineages))
    const run = (...args) => { const r = spawnSync(process.execPath, [join(ROOT, 'scripts/check-migration-history.mjs'), '--lineages', declared, '--migrations', active, ...args], { encoding: 'utf8' }); return { status: r.status, out: JSON.parse(r.stdout) } }
    const plan = run('--state', 'populated', ...R1, FOLDED[0])
    assert.equal(plan.status, 0)
    assert.deepEqual(plan.out.apply, [name(FOLDED[1], 'folded'), ...AFTER.map((v) => name(v, 'later'))], 'the archived file is named like any other')
    assert.equal(run('--state', 'empty').out.apply[0], lineages.lineages['baseline-r2'].files[0])
    assert.equal(run(...R2, ...AFTER).out.pending.length, 0)
    assert.equal(run('--state', 'populated', ...R1, ...R2).status, 1)
    writeFileSync(declared, JSON.stringify(withLineages((l) => { delete l['baseline-r1'].archive })))
    const unsound = run('--state', 'populated', ...R2)
    assert.equal(unsound.status, 1)
    assert.match(unsound.out.reason, /lineage declaration is unsound/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
