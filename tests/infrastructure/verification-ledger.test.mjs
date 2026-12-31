// What counts as verification evidence (scripts/lib/verification.mjs) and how `node scripts/test.mjs changed` uses it. Trusting too much
// is the dangerous mistake: a checkpoint, a result or a CI run must be refused unless its applicability can be shown, so most of this
// is about what must NOT be reused.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { selectSuites } from '../../scripts/lib/test-selection.mjs'
import {
  CI_REQUIRED, MAX_RECORDS, appendRecord, candidates, chooseCheckpoint, ciTimings, coverage, fingerprint, judgeCiRun, ledgerPath, meets, readLedger, recordedStep,
  requiredSteps, sameEnvironment, workTree,
} from '../../scripts/lib/verification.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const NOW = Date.parse('2026-12-17T12:00:00Z')
const ENV = { node: '24.19.0', nodeMajor: 24, platform: 'linux', arch: 'x64', lock: 'aaaa', toolchain: { typescript: '5.9.0', next: '16.5.0', eslint: '9.0.0' } }
const GIT = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.test', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.test', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' }
// A nested `node --test` inside a test inherits NODE_TEST_CONTEXT and then reports nothing and exits 0.
const CLEAN = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'NODE_TEST_CONTEXT'))
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, ...GIT } }).trim()
const step = (name, seconds = 10) => ({ step: name, ok: true, seconds })
const record = (tree, steps, extra = {}) => ({ v: 1, kind: 'changed', at: '2026-12-17T11:00:00Z', commit: 'c'.repeat(40), tree, dirty: false, env: ENV, steps: steps.map((name) => step(name)), ...extra })
const ALL = ['types', 'lint', 'fast', 'db', 'art', 'build', 'auth', 'demo-full']
const sel = (...paths) => selectSuites(paths)

test('a selection owes types, lint and fast always, and the rest as the selection says; an identical tree owes nothing', () => {
  assert.deepEqual(requiredSteps(sel('README.md')), ['types', 'lint', 'fast'])
  assert.deepEqual(requiredSteps(sel('components/A.tsx')), ['types', 'lint', 'fast', 'db', 'build'])
  assert.deepEqual(requiredSteps(sel('proxy.ts')), ALL.filter((step) => step !== 'art'))
  assert.deepEqual(requiredSteps(sel('proxy.ts', 'lib/achievements/catalogue.ts')), ALL)
  assert.deepEqual(requiredSteps(sel('demo/seed.mjs')), ['types', 'lint', 'fast', 'db', 'build', 'demo'])
  assert.deepEqual(requiredSteps(null), [])
  assert.equal(meets(new Set(['demo-full']), 'demo'), true, 'the full demo check meets the plain one')
  assert.equal(meets(new Set(['demo']), 'demo-full'), false, 'the plain demo check never meets the full one')
})

test('a result counts only for its own tree, in a compatible environment, while it is recent, and only when it passed in full', () => {
  const base = [record('t1', ['types', 'lint', 'fast'])]
  assert.deepEqual([...coverage(base, 't1', ENV, NOW).keys()], ['types', 'lint', 'fast'])
  assert.equal(coverage(base, 't2', ENV, NOW).size, 0, 'another tree')
  for (const [why, env] of [['Node', { ...ENV, nodeMajor: 22 }], ['lock file', { ...ENV, lock: 'bbbb' }], ['platform', { ...ENV, platform: 'win32' }], ['TypeScript', { ...ENV, toolchain: { ...ENV.toolchain, typescript: '6.0.0' } }],
    ['unknown lock file', { ...ENV, lock: null }], ['unknown toolchain', { ...ENV, toolchain: { typescript: null, next: null, eslint: null } }]]) {
    assert.equal(coverage(base, 't1', env, NOW).size, 0, why)
  }
  assert.equal(coverage(base, 't1', ENV, NOW + 15 * 864e5).size, 0, 'stale after the age limit')
  assert.equal(coverage([{ ...base[0], invalid: 'the tree changed while the checks ran' }], 't1', ENV, NOW).size, 0, 'a run whose tree changed')
  assert.equal(coverage([{ ...base[0], kind: 'quick' }], 't1', ENV, NOW).size, 0, 'the development loop is never evidence')
  assert.equal(coverage([{ ...base[0], steps: [{ step: 'db', ok: false, seconds: 1 }, { step: 'fast', ok: true, seconds: 1, whole: false }] }], 't1', ENV, NOW).size, 0, 'a failed step or a part of a suite')
})

test('a CI record is compared by Node major and lock file only; a local record by the whole environment', () => {
  assert.equal(sameEnvironment({ nodeMajor: 24, lock: 'aaaa', platform: 'ci' }, ENV, 'ci'), true)
  assert.equal(sameEnvironment({ nodeMajor: 24, lock: 'aaaa', platform: 'ci' }, ENV, 'changed'), false)
  assert.equal(sameEnvironment({ nodeMajor: 24, lock: 'zzzz' }, ENV, 'ci'), false)
  assert.equal(sameEnvironment(undefined, ENV, 'ci'), false)
})

test('CI timings preserve each actual step duration and omit unknown or skipped times', () => {
  const started_at = '2026-12-17T10:00:00Z'
  const run = { run_started_at: started_at, updated_at: '2026-12-17T10:02:30Z' }
  const step = (name, completed_at, conclusion = 'success') => ({ name, started_at, completed_at, conclusion })
  const jobs = [
    { name: 'Types and lint', steps: [step('Types', '2026-12-17T10:00:12Z'), step('Lint', '2026-12-17T10:00:40Z'), step('Migration integrity', undefined)] },
    { name: 'Achievement artwork', steps: [step('Achievement artwork is current', '2026-12-17T10:00:00Z', 'skipped')] },
  ]
  assert.deepEqual(ciTimings(run, jobs), { elapsed: 150, suites: { Types: 12, Lint: 40 } })
  assert.deepEqual(ciTimings({}, []), { elapsed: null, suites: {} })
})

test('a delta run carries the checkpoint forward only for steps its delta did not owe, and only when its whole plan passed', () => {
  const checkpoint = record('base', ALL, { kind: 'changed' })
  const plan = ['types', 'lint', 'fast', 'db', 'build']
  const delta = (steps) => record('next', steps, { plan, checkpoint: { commit: 'b'.repeat(40), tree: 'base' } })
  const full = coverage([checkpoint, delta(plan)], 'next', ENV, NOW)
  assert.deepEqual([...full.keys()].sort(), [...ALL].sort())
  assert.equal(full.get('auth').inherited, 'b'.repeat(40))
  assert.equal(full.get('db').inherited, undefined, 'what the delta ran is its own')
  const stopped = coverage([checkpoint, delta(['types', 'lint', 'fast'])], 'next', ENV, NOW)
  assert.deepEqual([...stopped.keys()].sort(), ['fast', 'lint', 'types'], 'a plan that did not finish inherits nothing and completes nothing')
  const stale = coverage([{ ...checkpoint, at: '2026-11-01T00:00:00Z' }, delta(plan)], 'next', ENV, NOW)
  assert.equal(stale.has('auth'), false, 'a stale checkpoint carries nothing')
  const chained = coverage([checkpoint, delta(plan), record('last', ['types', 'lint', 'fast'], { plan: ['types', 'lint', 'fast'], checkpoint: { commit: 'd'.repeat(40), tree: 'next' } })], 'last', ENV, NOW)
  assert.equal(chained.has('auth'), true, 'a chain of delta runs keeps what the first verified')
  assert.equal(chained.has('db'), true)
  assert.equal(coverage([checkpoint, delta(plan)], 'next', ENV, NOW, 0, new Set(), false).has('auth'), false, 'a release candidate accepts nothing carried forward')
  assert.equal(coverage([checkpoint, delta(plan)], 'next', ENV, NOW, 0, new Set(), false).has('db'), true, 'only what ran on that exact tree')
})

test('a checkpoint is used only for what it covers: the whole change still owes what the checkpoint has no result for', () => {
  const owed = sel('proxy.ts', 'lib/achievements/catalogue.ts') // high, artwork included
  const found = [{ commit: 'c1', tree: 't1' }]
  const delta = () => ({ selection: sel('components/B.tsx'), files: 1 }) // standard
  const pick = (records, over = {}) => chooseCheckpoint({ cumulative: owed, found, records, environment: ENV, delta, now: NOW, ...over })
  const complete = pick([record('t1', ALL)])
  assert.equal(complete.checkpoint.commit, 'c1')
  assert.deepEqual(complete.steps, ['types', 'lint', 'fast', 'db', 'build'])
  assert.deepEqual(complete.carried, ['art', 'auth', 'demo-full'])
  const noAuth = pick([record('t1', ['types', 'lint', 'fast', 'db', 'art', 'build'])])
  assert.deepEqual(noAuth.extra, ['auth', 'demo-full'], 'real Auth and the full demo check are still owed')
  assert.deepEqual(noAuth.steps, ['types', 'lint', 'fast', 'db', 'build', 'auth', 'demo-full'])
  const nothing = pick([record('t1', ['db'])])
  assert.equal(nothing.checkpoint, null, 'a checkpoint that saves nothing is not used')
  assert.deepEqual(nothing.steps, requiredSteps(owed))
  const identical = pick([record('t1', ALL)], { delta: () => ({ selection: null, files: 0 }) })
  assert.deepEqual(identical.steps, [], 'identical content with full evidence owes nothing')
  const highDelta = pick([record('t1', ALL)], { delta: () => ({ selection: sel('app/api/x/route.ts'), files: 1 }) })
  assert.deepEqual(highDelta.steps, requiredSteps(sel('proxy.ts')), 'a delta that touches a high-risk path owes everything, however well verified the checkpoint is')
  const wholeDemo = pick([record('t1', ['types', 'lint', 'fast', 'db', 'art', 'build', 'auth', 'demo'])], { delta: () => ({ selection: sel('demo/seed.mjs'), files: 1 }) })
  assert.ok(wholeDemo.steps.includes('demo-full') && !wholeDemo.steps.includes('demo'), 'a high change owes the full demo check, which also makes the plain one redundant')
})

test('a ledger line that is damaged, from another schema or beyond the bound adds no evidence and the file stays small', () => {
  const folder = mkdtempSync(join(tmpdir(), 'ledger-'))
  try {
    const path = join(folder, 'ledger.jsonl')
    writeFileSync(path, `not json\n${JSON.stringify({ v: 99, tree: 'x' })}\n`)
    appendRecord(path, record('t1', ['types']))
    assert.equal(readLedger(path).length, 1)
    for (let index = 0; index < MAX_RECORDS + 20; index++) appendRecord(path, record(`t${index}`, ['types']))
    const kept = readLedger(path)
    assert.ok(kept.length <= MAX_RECORDS && kept.length >= 280, `kept ${kept.length}`)
    assert.equal(kept.at(-1).tree, `t${MAX_RECORDS + 19}`, 'the newest survive')
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('record accepts only a command that ends in the real check, and never the main-checkout wrapper from a linked worktree', () => {
  assert.equal(recordedStep('auth', ['npm', 'run', 'test:auth']), 'auth')
  assert.equal(recordedStep('auth', ['show-tracker-lock', 'heavy', '--', 'npm', 'run', 'test:auth']), 'auth')
  assert.equal(recordedStep('auth', ['show-tracker-test-auth']), 'auth')
  assert.equal(recordedStep('auth', ['show-tracker-test-auth'], true), null)
  for (const words of [['true'], ['npm', 'run', 'test:auth', '--', '--keep'], ['echo', 'npm run test:auth'], ['npm', 'run', 'test'], []]) assert.equal(recordedStep('auth', words), null, words.join(' '))
  assert.equal(recordedStep('demo', ['show-tracker-lock', 'heavy', '--', 'show-tracker-browser', 'run', '--', 'npm', 'run', 'demo:check', '--', '--full']), 'demo-full')
  assert.equal(recordedStep('demo', ['npm', 'run', 'demo:check']), 'demo')
  assert.equal(recordedStep('types', ['npm', 'run', 'typecheck']), null)
})

// ---- Real git ------------------------------------------------------------------------------------------------------------

function repository() {
  const folder = mkdtempSync(join(tmpdir(), 'verify-repo-'))
  git(folder, 'init', '-q', '-b', 'main')
  const put = (path, text) => { mkdirSync(dirname(join(folder, path)), { recursive: true }); writeFileSync(join(folder, path), text) }
  put('package.json', '{ "name": "x", "engines": { "node": "24.x" } }\n')
  put('package-lock.json', '{ "lockfileVersion": 3 }\n')
  put('lib/a.ts', 'export const a = 1\n')
  for (const name of ['typescript', 'next', 'eslint']) put(`node_modules/${name}/package.json`, `{ "version": "1.0.0" }\n`)
  put('.gitignore', 'node_modules\n')
  git(folder, 'add', '-A'); git(folder, 'commit', '-q', '-m', 'base')
  const commit = (message, path, text) => { put(path, text); git(folder, 'add', '-A'); git(folder, 'commit', '-q', '-m', message); return git(folder, 'rev-parse', 'HEAD') }
  return { folder, put, commit, cleanup: () => rmSync(folder, { recursive: true, force: true }) }
}

test('a working tree has its own identity: unchanged HEAD content gives HEAD\'s tree, any change or new file does not, and the real index is untouched', () => {
  const repo = repository()
  try {
    const clean = workTree(repo.folder)
    assert.equal(clean.dirty, false)
    assert.equal(clean.tree, git(repo.folder, 'rev-parse', 'HEAD^{tree}'))
    repo.put('lib/a.ts', 'export const a = 2\n')
    const edited = workTree(repo.folder)
    assert.equal(edited.dirty, true)
    assert.notEqual(edited.tree, clean.tree)
    repo.put('lib/new.ts', 'export const n = 1\n')
    const added = workTree(repo.folder)
    assert.notEqual(added.tree, edited.tree, 'an untracked file changes the identity')
    assert.equal(git(repo.folder, 'status', '--short', '--untracked-files=no'), 'M lib/a.ts', 'nothing was staged')
    git(repo.folder, 'add', '-A'); git(repo.folder, 'commit', '-q', '-m', 'commit the verified content')
    assert.equal(git(repo.folder, 'rev-parse', 'HEAD^{tree}'), added.tree, 'a commit made from the verified tree has the verified identity')
    assert.equal(git(repo.folder, 'status', '--porcelain'), '')
  } finally { repo.cleanup() }
})

test('only ancestors of HEAD whose exact content has a usable record are candidate checkpoints, nearest first, found by content not by name', () => {
  const repo = repository()
  try {
    const one = repo.commit('one', 'lib/b.ts', 'export const b = 1\n')
    const two = repo.commit('two', 'lib/c.ts', 'export const c = 1\n')
    repo.commit('three', 'lib/d.ts', 'export const d = 1\n')
    const tree = (commit) => git(repo.folder, 'rev-parse', `${commit}^{tree}`)
    const records = [record(tree(one), ['types']), record(tree(two), ['types'])]
    assert.deepEqual(candidates(repo.folder, records, ENV, NOW).map((c) => c.commit), [two, one])
    // another branch that was verified is not an ancestor of HEAD
    git(repo.folder, 'checkout', '-q', '-b', 'other', one)
    const side = repo.commit('side', 'lib/side.ts', 'export const s = 1\n')
    git(repo.folder, 'checkout', '-q', '-')
    assert.equal(candidates(repo.folder, [record(tree(side), ['types'])], ENV, NOW).length, 0)
    // an amended commit has a new hash and the same content: still found
    git(repo.folder, 'commit', '-q', '--amend', '-m', 'three, reworded')
    assert.equal(candidates(repo.folder, [{ ...record(tree('HEAD'), ['types']) }], ENV, NOW)[0].commit, git(repo.folder, 'rev-parse', 'HEAD'))
    assert.equal(candidates(repo.folder, [{ ...records[0], env: { ...ENV, lock: 'other' } }], ENV, NOW).length, 0, 'another environment')
  } finally { repo.cleanup() }
})

test('the ledger lives in the git directory, shared by worktrees and outside the working tree', () => {
  const repo = repository()
  try {
    const path = ledgerPath(repo.folder)
    assert.equal(path, join(repo.folder, '.git', 'show-tracker-verification.jsonl'))
    git(repo.folder, 'worktree', 'add', '-q', '-b', 'second', join(repo.folder, 'wt'))
    assert.equal(ledgerPath(join(repo.folder, 'wt')), path)
    assert.equal(fingerprint(repo.folder).toolchain.typescript, '1.0.0')
  } finally { repo.cleanup() }
})

// ---- node scripts/test.mjs changed --plan, end to end in a throwaway repository -----------------------------------------------------

function planIn(repo, ...flags) {
  const result = spawnSync(process.execPath, ['scripts/test.mjs', 'changed', '--plan', ...flags], { cwd: repo.folder, encoding: 'utf8', env: { ...CLEAN, ...GIT } })
  return result.stdout + result.stderr
}

test('changed --plan names the cumulative and the incremental classification, trusts a verified checkpoint, and says why it measured from main otherwise', () => {
  const repo = repository()
  try {
    for (const file of ['scripts/test.mjs', 'scripts/lib/ci-checks.mjs', 'scripts/lib/ci-reuse.mjs', 'scripts/lib/test-selection.mjs', 'scripts/lib/test-weights.json', 'scripts/lib/verification.mjs', 'scripts/lib/file-seconds-reporter.mjs', 'scripts/lib/lint-batches.mjs']) {
      mkdirSync(dirname(join(repo.folder, file)), { recursive: true }); copyFileSync(join(root, file), join(repo.folder, file))
    }
    git(repo.folder, 'checkout', '-q', '-b', 'work')
    repo.commit('scripts', 'scripts/test.mjs', readFileSync(join(root, 'scripts/test.mjs'), 'utf8') + '\n')
    repo.commit('a catalogue', 'lib/achievements/catalogue.ts', 'export const CATALOGUE = []\n') // so that the artwork check is owed
    const route = repo.commit('a route', 'app/api/x/route.ts', 'export const GET = 1\n')
    repo.commit('a component', 'components/Y.tsx', 'export const Y = 1\n')
    const environment = fingerprint(repo.folder)
    const treeOf = (commit) => git(repo.folder, 'rev-parse', `${commit}^{tree}`)

    let text = planIn(repo)
    assert.match(text, /Cumulative vs main: high/)
    assert.match(text, /Measured from main: no verified checkpoint/)

    const ledger = ledgerPath(repo.folder)
    appendRecord(ledger, { kind: 'changed', at: new Date().toISOString(), commit: route, tree: treeOf(route), dirty: false, env: environment, steps: ['types', 'lint', 'fast', 'db', 'art', 'build'].map((name) => step(name)) })
    text = planIn(repo)
    assert.match(text, /Incremental vs checkpoint [0-9a-f]{7}: standard \(1 files\)/)
    assert.match(text, /Also owed, because the whole change owes it and the checkpoint has no result for it: auth, demo-full/, 'real Auth is not dropped because the delta is small')
    assert.match(text, /Runs now: types, lint, fast, db, build\. Also owed, run separately: auth, demo-full/)

    appendRecord(ledger, { kind: 'record', at: new Date().toISOString(), commit: route, tree: treeOf(route), dirty: false, env: environment, steps: [step('auth'), step('demo-full')] })
    text = planIn(repo)
    assert.match(text, /Carried forward from it.*: art, auth, demo-full/)
    assert.match(text, /Runs now: types, lint, fast, db, build\n/)
    assert.doesNotMatch(text, /Also owed/)

    assert.match(planIn(repo, '--no-checkpoint'), /Measured from main: --no-checkpoint/)
    assert.match(planIn(repo, '--release'), /Measured from main: a release candidate/)
    assert.match(planIn(repo, '--base', 'main'), /Measured from main:.*on main's history/)
    assert.match(planIn(repo, '--base', 'HEAD~2'), /Measured from main: --base HEAD~2 has no usable verification evidence/)

    repo.put('lib/a.ts', 'export const a = 2\n') // uncommitted: still measured from the same checkpoint, with its own identity
    text = planIn(repo)
    assert.match(text, /Incremental vs checkpoint [0-9a-f]{7}: standard \(2 files\)/)

    // a different toolchain: the record no longer applies
    repo.put('node_modules/typescript/package.json', '{ "version": "9.9.9" }\n')
    assert.match(planIn(repo), /Measured from main: no verified checkpoint/)
  } finally { repo.cleanup() }
})

test('a rerun of one step is recorded as partial, names the files that failed, and completes nothing', () => {
  const repo = repository()
  try {
    for (const file of ['scripts/test.mjs', 'scripts/lib/ci-checks.mjs', 'scripts/lib/ci-reuse.mjs', 'scripts/lib/test-selection.mjs', 'scripts/lib/test-weights.json', 'scripts/lib/verification.mjs', 'scripts/lib/file-seconds-reporter.mjs', 'scripts/lib/lint-batches.mjs']) {
      mkdirSync(dirname(join(repo.folder, file)), { recursive: true }); copyFileSync(join(root, file), join(repo.folder, file))
    }
    git(repo.folder, 'checkout', '-q', '-b', 'work')
    repo.put('tests/helpers/env/test-env-guard.mjs', '// stands in for the guard\n')
    repo.put('tests/good.test.mjs', "import test from 'node:test'\ntest('passes', () => {})\n")
    repo.commit('tests', 'tests/bad.test.mjs', "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('fails', () => assert.equal(1, 2))\n")
    const changed = (...flags) => spawnSync(process.execPath, ['scripts/test.mjs', ...flags], { cwd: repo.folder, encoding: 'utf8', env: { ...CLEAN, ...GIT } })
    const failed = changed('changed', '--only', 'fast')
    assert.equal(failed.status, 1)
    assert.match(failed.stdout, /Rerun only the failed files: npm run test:feature -- tests\/bad\.test\.mjs/)
    assert.match(failed.stdout, /fast FAILED\. Do not run everything again/)
    assert.match(failed.stdout, /changed --only fast/)
    const [first] = readLedger(ledgerPath(repo.folder))
    assert.equal(first.mode, 'partial')
    assert.deepEqual(first.steps.map((s) => [s.step, s.ok]), [['fast', false]])
    assert.equal(first.steps[0].tests, 2)

    repo.put('tests/bad.test.mjs', "import test from 'node:test'\ntest('now passes', () => {})\n")
    const fixed = changed('changed', '--only', 'fast')
    assert.equal(fixed.status, 0)
    assert.match(fixed.stdout, /partial run/)
    const tree = workTree(repo.folder).tree
    assert.deepEqual([...coverage(readLedger(ledgerPath(repo.folder)), tree, fingerprint(repo.folder)).keys()], ['fast'], 'one suite passed on this tree')
    const evidence = changed('evidence')
    assert.equal(evidence.status, 1, 'one passing suite is not a complete verification')
    assert.match(evidence.stdout, /INCOMPLETE: still owed types, lint/)
    assert.match(evidence.stdout, /fast\s+passed\s+local changed/)
  } finally { repo.cleanup() }
})

test('a change is measured from the newest release, also when the local main has fallen behind it', () => {
  const repo = repository()
  try {
    for (const file of ['scripts/test.mjs', 'scripts/lib/ci-checks.mjs', 'scripts/lib/ci-reuse.mjs', 'scripts/lib/test-selection.mjs', 'scripts/lib/test-weights.json', 'scripts/lib/verification.mjs', 'scripts/lib/file-seconds-reporter.mjs', 'scripts/lib/lint-batches.mjs']) {
      mkdirSync(dirname(join(repo.folder, file)), { recursive: true }); copyFileSync(join(root, file), join(repo.folder, file))
    }
    git(repo.folder, 'checkout', '-q', '-b', 'work')
    repo.commit('a release', 'app/api/x/route.ts', 'export const GET = 1\n')
    git(repo.folder, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
    repo.commit('a component', 'components/Y.tsx', 'export const Y = 1\n')
    assert.match(planIn(repo), /Cumulative vs main: standard \(1 files\)\nMain is read from origin\/main/)
    // the other way round, an old origin/main never widens or narrows what the local main says
    git(repo.folder, 'update-ref', 'refs/remotes/origin/main', 'main')
    git(repo.folder, 'branch', '-f', 'main', 'HEAD~1')
    assert.match(planIn(repo), /Cumulative vs main: standard \(1 files\)\n(?!Main is read)/)
    // a pushed commit is CI's to verify, and the runner says how to record that
    assert.doesNotMatch(planIn(repo), /trust-ci/)
    git(repo.folder, 'update-ref', 'refs/remotes/origin/work', 'HEAD')
    assert.match(planIn(repo), /This commit is on GitHub.*trust-ci/)
  } finally { repo.cleanup() }
})

test('an option a command does not know is refused before anything runs', () => {
  for (const words of [['changed', '--help'], ['changed', '--relaese'], ['quick', '--release'], ['record', 'auth', '--fresh', '--', 'npm', 'run', 'test:auth'], ['trust-ci', '--force']]) {
    const result = spawnSync(process.execPath, ['scripts/test.mjs', ...words], { cwd: root, encoding: 'utf8', env: CLEAN })
    assert.equal(result.status, 2, words.join(' '))
    assert.match(result.stderr, /does not know .*nothing was run/)
    assert.equal(result.stdout, '')
  }
})

// ---- Trusting CI ---------------------------------------------------------------------------------------------------------------

const COMMIT = 'a'.repeat(40)
const BASE = 'b'.repeat(40)
const goodRun = { name: 'CI', path: '.github/workflows/ci.yml', head_sha: COMMIT, status: 'completed', conclusion: 'success', event: 'pull_request', head_branch: 'preview/x', pull_requests: [{ base: { ref: 'main', sha: BASE } }] }
const goodJobs = () => Object.entries(CI_REQUIRED).map(([name, steps]) => ({ name, head_sha: COMMIT, conclusion: 'success', started_at: '2026-12-17T10:00:00Z', completed_at: '2026-12-17T10:01:00Z', steps: steps.map((stepName) => ({ name: stepName, conclusion: 'success' })) }))
const judged = (over = {}, jobs = goodJobs(), isAncestor = () => true) => judgeCiRun({ run: { ...goodRun, ...over }, jobs, commit: COMMIT, isAncestor })

test('a CI run is trusted only when it is the CI workflow, on exactly this commit, and every required job and step succeeded rather than skipped', () => {
  assert.equal(judged().ok, true)
  assert.equal(judged().seconds, 420)
  assert.equal(judged({ event: 'push', head_branch: 'main', pull_requests: [] }).ok, true)
  for (const [why, run] of [['another commit', { head_sha: 'c'.repeat(40) }], ['another workflow', { name: 'Release' }], ['not green', { conclusion: 'failure' }], ['still running', { status: 'in_progress' }],
    ['a push to another branch', { event: 'push', head_branch: 'x', pull_requests: [] }], ['an event that is not accepted', { event: 'schedule' }], ['no pull request base', { pull_requests: [] }]]) {
    assert.equal(judged(run).ok, false, why)
  }
  assert.equal(judged({}, goodJobs(), () => false).ok, false, 'CI tested a merge that is not this content')
  const skip = (jobName, stepName) => goodJobs().map((job) => (job.name === jobName ? { ...job, steps: job.steps.map((s) => (s.name === stepName ? { ...s, conclusion: 'skipped' } : s)) } : job))
  assert.equal(judged({}, skip('Real-Auth suite (throwaway local stack)', 'Real-Auth checks and ACL guard')).ok, false, 'a narrowed pull request run is not a full run')
  assert.equal(judged({}, skip('Types and lint', 'Lint')).ok, false)
  const undrawn = skip('Achievement artwork', 'Achievement artwork is current')
  assert.equal(judged({}, undrawn).ok, false, 'owed unless the caller knows better')
  const unowed = judgeCiRun({ run: goodRun, jobs: undrawn, commit: COMMIT, isAncestor: () => true, artOwed: false })
  assert.deepEqual([unowed.ok, unowed.skipped], [true, ['art']])
  assert.equal(judged({}, goodJobs().filter((job) => job.name !== 'Production build')).ok, false)
  assert.equal(judged({}, goodJobs().map((job) => (job.name === 'Tests (Group 2)' ? { ...job, conclusion: 'cancelled' } : job))).ok, false)
  assert.equal(judged({}, goodJobs().map((job) => ({ ...job, head_sha: 'c'.repeat(40) }))).ok, false)
  assert.equal(judgeCiRun({ run: null, jobs: [], commit: COMMIT, isAncestor: () => true }).ok, false)
})

test('trust-ci records a CI run only after checking it, and the recorded run becomes a checkpoint that still leaves the demo check owed', { skip: process.platform === 'win32' }, () => {
  const repo = repository()
  try {
    for (const file of ['scripts/test.mjs', 'scripts/lib/ci-checks.mjs', 'scripts/lib/ci-reuse.mjs', 'scripts/lib/test-selection.mjs', 'scripts/lib/test-weights.json', 'scripts/lib/verification.mjs', 'scripts/lib/file-seconds-reporter.mjs', 'scripts/lib/lint-batches.mjs']) {
      mkdirSync(dirname(join(repo.folder, file)), { recursive: true }); copyFileSync(join(root, file), join(repo.folder, file))
    }
    const mainCommit = git(repo.folder, 'rev-parse', 'HEAD')
    git(repo.folder, 'checkout', '-q', '-b', 'work')
    const route = repo.commit('a route', 'app/api/x/route.ts', 'export const GET = 1\n')
    repo.commit('a component', 'components/Y.tsx', 'export const Y = 1\n')
    // A stand-in for the GitHub CLI that serves one fixture; it is the only thing the command reaches.
    const bin = join(repo.folder, '..', `fake-gh-${process.pid}`)
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'gh'), `#!${process.execPath}\nconst fixture = JSON.parse(require('node:fs').readFileSync(process.env.GH_FIXTURE, 'utf8'))\nconst path = process.argv[3]\nprocess.stdout.write(JSON.stringify(path.includes('/jobs') ? { jobs: fixture.jobs } : { workflow_runs: fixture.runs }))\n`, { mode: 0o755 })
    const run = { id: 4242, name: 'CI', path: '.github/workflows/ci.yml', head_sha: route, status: 'completed', conclusion: 'success', event: 'pull_request', head_branch: 'preview/x',
      pull_requests: [{ base: { ref: 'main', sha: mainCommit } }], created_at: '2026-12-17T10:00:00Z', updated_at: new Date().toISOString(), html_url: 'https://example.test/run/4242' }
    const jobs = Object.entries(CI_REQUIRED).map(([name, steps]) => ({ name, head_sha: route, conclusion: 'success', started_at: '2026-12-17T10:00:00Z', completed_at: '2026-12-17T10:01:00Z', steps: steps.map((stepName) => ({ name: stepName, conclusion: 'success' })) }))
    const fixture = join(bin, 'fixture.json')
    const trust = (data) => { writeFileSync(fixture, JSON.stringify(data)); return spawnSync(process.execPath, ['scripts/test.mjs', 'trust-ci', route], { cwd: repo.folder, encoding: 'utf8', env: { ...CLEAN, ...GIT, PATH: `${bin}:${process.env.PATH}`, GH_FIXTURE: fixture } }) }
    const skipped = jobs.map((job) => (job.name === 'Real-Auth suite (throwaway local stack)' ? { ...job, steps: job.steps.map((s) => ({ ...s, conclusion: 'skipped' })) } : job))
    const refused = trust({ runs: [run], jobs: skipped })
    assert.equal(refused.status, 1)
    assert.match(refused.stdout, /Not recorded.*step "Real-Auth checks and ACL guard" of "Real-Auth suite \(throwaway local stack\)" is skipped/)
    assert.equal(readLedger(ledgerPath(repo.folder)).length, 0)
    const accepted = trust({ runs: [run], jobs })
    assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr)
    const [saved] = readLedger(ledgerPath(repo.folder))
    assert.equal(saved.kind, 'ci')
    assert.equal(saved.tree, git(repo.folder, 'rev-parse', `${route}^{tree}`))
    assert.deepEqual(saved.steps.map((s) => s.step), ['types', 'lint', 'fast', 'db', 'art', 'build', 'auth'])
    assert.equal(saved.source.run, 4242)
    // The artwork step left out is accepted here, where nothing it is drawn from changed, and is not claimed.
    const undrawn = jobs.map((job) => (job.name === 'Achievement artwork' ? { ...job, steps: job.steps.map((s) => ({ ...s, conclusion: 'skipped' })) } : job))
    const narrowed = trust({ runs: [run], jobs: undrawn })
    assert.equal(narrowed.status, 0, narrowed.stdout + narrowed.stderr)
    assert.deepEqual(readLedger(ledgerPath(repo.folder)).at(-1).steps.map((s) => s.step), ['types', 'lint', 'fast', 'db', 'build', 'auth'])
    const plan = planIn(repo)
    assert.match(plan, /Incremental vs checkpoint [0-9a-f]{7}: standard \(1 files\)/)
    assert.match(plan, /Carried forward from it.*: auth/)
    assert.match(plan, /Also owed.*: demo-full/, 'CI never runs the demo check, so a CI checkpoint cannot cover it')
    rmSync(bin, { recursive: true, force: true })
  } finally { repo.cleanup() }
})

test('the job and step names a CI run is judged by exist in the workflow, so a rename cannot silently turn trust off or on', () => {
  const workflow = readFileSync(join(root, '.github/workflows/ci.yml'), 'utf8').replace(/\r\n/g, '\n')
  for (const [job, steps] of Object.entries(CI_REQUIRED)) {
    assert.ok(workflow.includes(`name: ${job}\n`), `job ${job}`)
    for (const stepName of steps) assert.ok(workflow.includes(`- name: ${stepName}\n`), `step ${stepName}`)
  }
  assert.ok(existsSync(join(root, 'scripts/lib/verification.mjs')))
})
