// Runs the part of the checks a change needs, and remembers what has passed on exactly which code. The rules of which checks a change
// needs are in scripts/lib/test-selection.mjs; what counts as evidence is in scripts/lib/verification.mjs; tests/README.md explains both.
//
//   npm run test:fast                    every test that needs no database
//   npm run test:db                      the tests that run on PGlite, the in-process PostgreSQL
//   npm run test:feature -- <name ...>   the tests of one folder or file: administration, auth/proxy-gates, tests/ui
//   node scripts/test.mjs quick          the development loop: types, lint of the changed files, the tests that name them and the rules for the whole source (never evidence)
//   npm run test:changed                 what this change needs, measured from the newest trustworthy verified checkpoint, else from main
//     -- --plan                          only print the choice and why
//     -- --only <step,...>               run just these steps (types lint fast db art build): a rerun while fixing, never evidence
//     -- --from <step>                   run the planned steps from this one on, after a failure: the same
//     -- --fresh                         also rerun steps that already passed on this exact tree
//     -- --no-checkpoint                 measure from main only
//     -- --base <commit>                 measure from this commit, which must be a verified ancestor (otherwise main is used)
//     -- --release                       a release candidate: everything, from main
//   node scripts/test.mjs record auth -- <command>   run a command that ends in `npm run test:auth` and record its result
//   node scripts/test.mjs record demo -- <command>   the same for `npm run demo:check` (`-- --full` is recorded as the full run)
//   node scripts/test.mjs weights <log of a CI run>   refresh the weights the two CI test groups are balanced by
//   node scripts/test.mjs evidence [--release] [--log]   what has passed on this exact tree and what is still owed (exit 1 if not enough)
//   node scripts/test.mjs trust-ci [<commit>]       record a green CI run of that commit, after checking it (the only command that uses the network)
//
// `npm test` remains the complete in-process suite (fast and db together). `test:changed` runs the in-process checks and the build, then
// names the suites that need Docker or a browser, which are started with `record`.
// `node scripts/test.mjs ci-plan` is what .github/workflows/ci.yml asks: the same selection for a pull request, written to
// $GITHUB_OUTPUT. Pushes to main, manual runs and release branches are always everything.
// `ci-group <n>/<count> <all|fast>` is one share of the test files in CI, balanced by recorded duration (scripts/lib/test-weights.json).
// `ci-report` ends every CI job: it states what the job's plan answered and which checks ran. `ci-gate` is the last CI job: it passes
// only when every job succeeded and ran what the plan owed it (scripts/lib/ci-checks.mjs).
import { lintBatches } from './lib/lint-batches.mjs'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { judge, reportOf, groupFiles, weightsFrom } from './lib/ci-checks.mjs'
import { judgeReuse, proofStep, scopeOf } from './lib/ci-reuse.mjs'
import { drawingVersions, sameExceptWording, selectForEvent, selectSuites, sourceWideTests, suiteFiles, testFiles } from './lib/test-selection.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const [command, ...args] = process.argv.slice(2)
const git = (...words) => execFileSync('git', words, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const lines = (text) => text.split('\0').filter(Boolean)

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

// Windows reference runs from the 2.3.9 verification measurements. These warnings never change the check's result.
const windowsReferenceSeconds = new Map([
  ['types', 7], ['lint', 71], ['fast and db together', 251], ['db', 139],
  ['art', 144], ['build', 62], ['auth', 243], ['demo-full', 117],
])

/**
 * The median of three full manual CI runs of one commit on 2027-01-01: 347, 359 and 451 s from start to end. With or without the artwork: its
 * job runs beside the two test groups and ends long before them. So the warning starts at 467 s. Measure again when the workflow changes.
 */
const ciReferenceSeconds = 359

function warnSlow(label, seconds, reference) {
  if (reference !== undefined && seconds > reference + Math.max(15, reference * 0.3)) {
    console.log(`Warning: ${label} took ${Math.round(seconds)} s (reference ${reference} s).`)
  }
}

/** Runs one command in the repository. `capture` also keeps the end of its output, for the counts a test run prints. */
function run(label, words, { env = {}, capture = false } = {}) {
  console.log(`\n== ${label}`)
  const started = Date.now()
  return new Promise((resolve) => {
    let finished = false
    let tail = ''
    const done = (status) => {
      if (finished) return
      finished = true
      const seconds = (Date.now() - started) / 1000
      console.log(`== ${label}: ${status === 0 ? 'passed' : 'FAILED'} in ${seconds.toFixed(1)} s`)
      resolve({ status, seconds, tail })
    }
    const child = spawn(words[0], words.slice(1), { cwd: root, stdio: ['inherit', capture ? 'pipe' : 'inherit', 'inherit'], env: { ...process.env, ...env }, shell: words[0].endsWith('.cmd') })
    if (capture) child.stdout.on('data', (chunk) => { process.stdout.write(chunk); tail = (tail + chunk).slice(-8000) })
    child.on('error', () => done(1))
    child.on('close', (code) => done(code ?? 1))
  })
}

/** Runs test files in one `node --test` process pool, with the environment guard; reports the counts and which files failed. */
async function runTests(label, files) {
  const folder = mkdtempSync(join(tmpdir(), 'tests-'))
  const seconds = join(folder, 'seconds.tsv')
  const result = await run(`${label} (${files.length} files)`, [process.execPath, '--test', '--import', './tests/helpers/env/test-env-guard.mjs',
    '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=./scripts/lib/file-seconds-reporter.mjs', `--test-reporter-destination=${seconds}`, ...files], { capture: true })
  const rows = existsSync(seconds) ? readFileSync(seconds, 'utf8').split('\n').filter(Boolean).map((row) => row.split('\t')) : []
  rmSync(folder, { recursive: true, force: true })
  const count = result.tail.match(/ℹ tests (\d+)/)?.[1]
  return { ...result, files: files.length, tests: count ? Number(count) : null, failed: rows.filter((row) => row[2] === 'fail').map((row) => relative(root, row[1]).split('\\').join('/')) }
}

/** The way back after a failed test run: only the files that failed, not everything again. */
function hintFailedFiles(result) {
  if (result.status !== 0 && result.failed?.length) console.log(`\nRerun only the failed files: npm run test:feature -- ${result.failed.join(' ')}`)
  return result.status
}

/** The changed paths between `base` and the working tree (or `head`), and a proof that a file changed in wording only. */
async function changes(base, head) {
  const from = head ? git('merge-base', base, head).trim() : git('merge-base', base, 'HEAD').trim()
  const paths = lines(git('diff', '--name-only', '--no-renames', '-z', from, ...(head ? [head] : [])))
  if (!head) paths.push(...lines(git('ls-files', '--others', '--exclude-standard', '-z')))
  const ts = await import('typescript').then((module) => module.default, () => null) // absent before npm ci: nothing is proven
  const wordingOnly = (path) => {
    if (!ts) return false
    try {
      return sameExceptWording(ts, git('show', `${from}:${path}`), head ? git('show', `${head}:${path}`) : readFileSync(join(root, path), 'utf8'), path)
    } catch { return false } // added, deleted or unreadable
  }
  const drawingChanged = () => {
    try {
      const after = head ? git('show', `${head}:package-lock.json`) : readFileSync(join(root, 'package-lock.json'), 'utf8')
      return drawingVersions(git('show', `${from}:package-lock.json`)) !== drawingVersions(after)
    } catch { return true }
  }
  return { paths: [...new Set(paths)].sort(), wordingOnly, drawingChanged }
}

/**
 * The released code a change is measured from: `main`, or `origin/main` when that is newer. Nobody works on `main`, so the local branch
 * falls behind, and a one-line change would then be measured with a whole release in it.
 */
function releasedRef() {
  const base = (ref) => { try { return git('merge-base', ref, 'HEAD').trim() } catch { return null } }
  const [local, remote] = [base('main'), base('origin/main')]
  if (!remote || local === remote) return 'main'
  if (!local) return 'origin/main'
  try { git('merge-base', '--is-ancestor', local, remote); return 'origin/main' } catch { return 'main' }
}

function report({ level, reasons, suites }, { runs = false } = {}) {
  console.log(`Change level: ${level}`)
  for (const reason of reasons.slice(0, 40)) console.log(`  ${reason}`)
  if (reasons.length > 40) console.log(`  and ${reasons.length - 40} more`)
  if (runs) console.log(`Runs: types, lint, ${Object.keys(suites).filter((name) => suites[name]).join(', ')}`)
}

// ---- Verification: what to run, what has passed, what is still owed ------------------------------------------------------

const BUILD_ENV = { // Placeholders, as in CI: no real project is needed.
  NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_ciplaceholder0000000000',
  SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_SECRET_KEY: 'sb_secret_ciplaceholder00000000000000', CRON_SECRET: 'ci-placeholder',
}
/** The fast and database suites in one process pool: the same files and guard as two pools in a row, measured 9% faster (299 s against 328 s, two runs each, tests/README.md). */
const POOL_FAST_AND_DB = true
const SEPARATE = { auth: 'node scripts/test.mjs record auth -- npm run test:auth', demo: 'node scripts/test.mjs record demo -- npm run demo:check', 'demo-full': 'node scripts/test.mjs record demo -- npm run demo:check -- --full' }
const flagValue = (name) => { const at = args.indexOf(name); return at === -1 ? null : (args[at + 1] ?? null) }
const ago = (iso) => { const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000)); return minutes < 90 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago` }
const stepRunners = {
  types: () => run('types', [npm, 'run', 'typecheck']),
  lint: () => run('lint', [npm, 'run', 'lint']),
  fast: () => runTests('fast', suiteFiles(root).fast),
  db: () => runTests('db', suiteFiles(root).db),
  art: () => run('achievement artwork', [npm, 'run', 'art:medals:check']),
  build: async () => {
    // The build stamps the service worker; the committed file is put back.
    const worker = join(root, 'public/sw.js')
    const before = readFileSync(worker)
    try { return await run('build', [npm, 'run', 'build'], { env: BUILD_ENV }) } finally { writeFileSync(worker, before) }
  },
}

/** Where a result came from, in a few words. */
const provenance = (info) => `${info.kind === 'ci' ? `CI run ${info.source?.run}` : `local ${info.kind}`}, ${ago(info.at)}${info.inherited ? `, carried from ${info.inherited.slice(0, 7)}` : ''}`

/** The options each command knows. An unknown one is refused: `changed --help` once started the complete run. */
const OPTIONS = {
  changed: ['--plan', '--only', '--from', '--fresh', '--no-checkpoint', '--base', '--release'],
  quick: ['--no-checkpoint', '--base'], evidence: ['--release', '--log'], record: [], 'trust-ci': [],
}

async function verification() {
  const own = args.includes('--') ? args.slice(0, args.indexOf('--')) : args
  const strange = own.filter((word) => word.startsWith('-') && !OPTIONS[command].includes(word))
  if (strange.length) { console.error(`${command} does not know ${strange.join(', ')}; nothing was run. Options: ${OPTIONS[command].join(' ') || 'none'}`); return 2 }
  const V = await import('./lib/verification.mjs')
  const environment = V.fingerprint(root)
  const ledger = V.ledgerPath(root)
  const records = V.readLedger(ledger)
  const here = V.workTree(root)
  const release = args.includes('--release')
  const released = releasedRef()
  // CI runs everything but the demo check on a pull request and on main, so a commit that is already on GitHub need not be run again here.
  const ciHint = (owed) => {
    if (here.dirty || !owed.some((step) => V.CI_STEPS.includes(step))) return
    try { if (!git('branch', '-r', '--contains', here.commit).trim()) return } catch { return }
    console.log(`This commit is on GitHub. Once its CI run is green, \`node scripts/test.mjs trust-ci\` records ${V.CI_STEPS.join(', ')} for it: do not run those again here.`)
  }
  const keepStill = () => console.log('Leave this worktree unchanged until the run ends: any edit makes the result worthless.')

  if (command === 'evidence') {
    if (args.includes('--log')) {
      for (const record of records.slice(-20)) console.log(`${record.at.slice(5, 16)}  ${record.kind.padEnd(7)} ${record.commit.slice(0, 7)}${record.dirty ? '+' : ' '} tree ${record.tree.slice(0, 10)}  ${(record.steps ?? []).map((step) => `${step.step}${step.ok ? '' : ' FAILED'}${step.seconds == null ? '' : ` ${Math.round(step.seconds)}s`}`).join(', ')}${record.invalid ? `  INVALID: ${record.invalid}` : ''}`)
      console.log(`${records.length} records in ${ledger}`)
      return 0
    }
    const have = V.coverage(records, here.tree, environment, Date.now(), 0, new Set(), !release)
    let selection
    try { const main = await changes(released); selection = selectSuites(main.paths, { release, wordingOnly: main.wordingOnly, drawingChanged: main.drawingChanged }) } catch { selection = selectSuites(null) }
    const owed = V.requiredSteps(selection)
    const names = new Set(have.keys())
    const missing = owed.filter((step) => !V.meets(names, step))
    console.log(`Tree ${here.tree.slice(0, 12)} (${here.dirty ? 'uncommitted changes on' : 'clean,'} HEAD ${here.commit.slice(0, 7)}); Node ${environment.node} ${environment.platform}, lock ${environment.lock?.slice(0, 8) ?? 'unknown'}`)
    console.log(`Cumulative change owes (${release ? 'release candidate' : `${selection.level} vs main`}): ${owed.join(', ')}`)
    for (const [step, info] of have) console.log(`  ${step.padEnd(9)} passed  ${provenance(info)}${info.seconds ? `, ${Math.round(info.seconds)} s` : ''}`)
    if (!have.size) console.log('  nothing has passed on this exact tree (a change since the last run, or no run yet)')
    console.log(missing.length ? `INCOMPLETE: still owed ${missing.join(', ')}` : 'COMPLETE: every check the whole change owes has passed on this exact tree')
    ciHint(missing)
    return missing.length ? 1 : 0
  }

  if (command === 'trust-ci') {
    const commit = git('rev-parse', `${args[0] ?? 'HEAD'}^{commit}`).trim()
    const tree = git('rev-parse', `${commit}^{tree}`).trim()
    const gh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }))
    const runs = gh(`repos/{owner}/{repo}/actions/runs?head_sha=${commit}&status=completed&per_page=30`).workflow_runs.filter((candidate) => candidate.name === 'CI').sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    const isAncestor = (base) => { try { git('merge-base', '--is-ancestor', base, commit); return true } catch { return false } }
    // CI leaves the artwork step out when nothing the pictures are drawn from differs from the released code; in doubt it is owed.
    let artOwed = true
    try {
      const main = await changes(releasedRef(), commit)
      artOwed = selectSuites(main.paths, { drawingChanged: main.drawingChanged }).suites.art
    } catch { /* unknown: owed */ }
    const problems = []
    for (const candidate of runs.slice(0, 5)) {
      const jobs = gh(`repos/{owner}/{repo}/actions/runs/${candidate.id}/jobs?per_page=100`).jobs
      const verdict = V.judgeCiRun({ run: candidate, jobs, commit, isAncestor, artOwed })
      if (!verdict.ok) { problems.push(`run ${candidate.id}: ${verdict.problems.join('; ')}`); continue }
      const lock = git('show', `${commit}:package-lock.json`)
      const engines = JSON.parse(git('show', `${commit}:package.json`)).engines?.node ?? ''
      const nodeMajor = Number(engines.match(/\d+/)?.[0])
      const ran = V.CI_STEPS.filter((step) => !verdict.skipped.includes(step))
      const timing = V.ciTimings(candidate, jobs)
      const stepNames = { types: 'Types', lint: 'Lint', art: 'Achievement artwork is current', build: 'Build', auth: 'Real-Auth checks and ACL guard' }
      V.appendRecord(ledger, { kind: 'ci', at: candidate.updated_at, commit, tree, dirty: false, env: { nodeMajor, lock: V.lockHash(lock), platform: 'ci' },
        mode: 'comprehensive', plan: ran, steps: ran.map((step) => ({ step, ok: true, seconds: timing.suites[stepNames[step]] ?? null })),
        timing: { ...timing, machine: verdict.seconds }, source: { run: candidate.id, event: candidate.event, url: candidate.html_url } })
      for (const [step, seconds] of Object.entries(timing.suites)) console.log(`  ${step}: ${seconds} s`)
      if (timing.elapsed !== null) {
        console.log(`  CI: ${timing.elapsed} s elapsed, ${verdict.seconds} s across jobs`)
        warnSlow('CI elapsed', timing.elapsed, ciReferenceSeconds)
      }
      console.log(`Recorded CI run ${candidate.id} (${candidate.event}) as verification of ${commit.slice(0, 7)}: ${ran.join(', ')}. CI does not run the demo check.`)
      return 0
    }
    console.log(`Not recorded. ${runs.length ? problems.join('\n') : 'No completed CI run was found for this commit (push it first, or wait for the run).'}`)
    return 1
  }

  if (command === 'record') {
    const name = args[0]
    const split = args.indexOf('--')
    const words = split === -1 ? [] : args.slice(split + 1)
    const linked = git('rev-parse', '--git-dir').trim() !== git('rev-parse', '--git-common-dir').trim()
    const step = V.recordedStep(name, words, linked)
    if (!step) {
      console.error(`record ${name ?? ''}: the command must end in ${name === 'auth' ? '`npm run test:auth`' : name === 'demo' ? '`npm run demo:check` (with `-- --full` for the full check)' : 'a known check'}, so that what is recorded is what ran.${name === 'auth' && linked ? ' (show-tracker-test-auth tests the main checkout, so it is not accepted from a linked worktree.)' : ''}`)
      return 2
    }
    keepStill()
    // On Windows the npm executable is npm.cmd; the recorded words stay `npm run ...` so the record names what ran.
    const result = await run(`${step} (${words.join(' ')})`, words[0] === 'npm' ? [npm, ...words.slice(1)] : words)
    if (process.platform === 'win32') warnSlow(step, result.seconds, windowsReferenceSeconds.get(step))
    const after = V.workTree(root)
    const record = { kind: 'record', at: new Date().toISOString(), commit: here.commit, tree: here.tree, dirty: here.dirty, env: environment, mode: 'partial', steps: [{ step, ok: result.status === 0, seconds: Math.round(result.seconds) }] }
    if (after.tree !== here.tree) { record.invalid = 'the tree changed while the check ran'; console.log(`Not counted: ${record.invalid}.`) }
    V.appendRecord(ledger, record)
    return result.status
  }

  // changed and quick: measured from the best checkpoint
  const flag = (name) => args.includes(name)
  const only = flagValue('--only')?.split(',').filter(Boolean) ?? null
  const from = flagValue('--from')
  const explicitBase = flagValue('--base')
  if ((only && from) || (flag('--only') && !only?.length) || (flag('--from') && !from)) { console.error('Use --only <step,...> or --from <step>, not both.'); return 2 }
  const unknown = [...(only ?? []), ...(from ? [from] : [])].filter((step) => !V.LOCAL_STEPS.includes(step))
  if (unknown.length) { console.error(`Unknown step ${unknown.join(', ')}. Steps: ${V.LOCAL_STEPS.join(' ')} (auth and demo are recorded with \`record\`).`); return 2 }

  let main = null
  let cumulative
  try { main = await changes(released); cumulative = selectSuites(main.paths, { release, wordingOnly: main.wordingOnly, drawingChanged: main.drawingChanged }) } catch (error) {
    console.log(`The change against main could not be read, so everything is owed (${String(error.message).split('\n')[0]}).`)
    cumulative = selectSuites(null)
  }
  let choice = { checkpoint: null, steps: V.requiredSteps(cumulative), carried: [], extra: [], selection: cumulative, notes: [], files: main?.paths.length ?? 0 }
  let fallback = release ? 'a release candidate is always measured from main' : flag('--no-checkpoint') ? '--no-checkpoint' : null
  let tried = new Map()
  if (!fallback) {
    try {
      let found = V.candidates(root, records, environment)
      if (explicitBase) {
        const commit = git('rev-parse', `${explicitBase}^{commit}`).trim()
        const onMain = (() => { try { git('merge-base', '--is-ancestor', commit, git('merge-base', released, 'HEAD').trim()); return true } catch { return false } })()
        found = found.filter((candidate) => candidate.commit === commit)
        if (onMain) fallback = `--base ${explicitBase} is on main's history, which the cumulative selection already measures`
        else if (!found.length) fallback = `--base ${explicitBase} has no usable verification evidence: it must be an ancestor of HEAD with a passing record for its exact content, in this environment, within ${V.MAX_AGE_DAYS} days`
      }
      for (const candidate of fallback ? [] : found.slice(0, 8)) {
        const delta = await changes(candidate.commit)
        tried.set(candidate.commit, { selection: delta.paths.length ? selectSuites(delta.paths, { wordingOnly: delta.wordingOnly, drawingChanged: delta.drawingChanged }) : null, files: delta.paths.length })
      }
      if (!fallback && found.length) choice = V.chooseCheckpoint({ cumulative, found, records, environment, delta: (candidate) => tried.get(candidate.commit) })
      else if (!fallback) fallback = 'no verified checkpoint: nothing in the ledger matches an ancestor of HEAD in this environment'
    } catch (error) { fallback = `the checkpoint search failed (${String(error.message).split('\n')[0]})` }
  }
  if (choice.checkpoint === null && !fallback) fallback = 'no verified checkpoint would save work: what this change owes since each of them is not less than the cumulative set'

  // Print the decision.
  const used = choice.selection ?? { level: 'none', reasons: [], suites: {} }
  console.log(`Cumulative vs main: ${cumulative.level} (${main?.paths.length ?? 'unknown number of'} files)`)
  if (released !== 'main') console.log(`Main is read from ${released}: the local main is an older release`)
  if (choice.checkpoint) {
    const c = choice.checkpoint
    const info = V.coverage(records, c.tree, environment)
    console.log(`Incremental vs checkpoint ${c.commit.slice(0, 7)}: ${choice.selection ? choice.selection.level : 'identical content'} (${choice.files} files)`)
    console.log(`Checkpoint trusted: an ancestor of HEAD with this very content on a clean commit; passed there: ${[...info.keys()].join(', ')}; same Node ${environment.nodeMajor}, platform, lock file and toolchain; newest result ${ago([...info.values()].map((x) => x.at).sort().at(-1))}`)
    if (choice.carried.length) console.log(`Carried forward from it (this change owes them no more than it did): ${choice.carried.join(', ')}`)
    if (choice.extra.length) console.log(`Also owed, because the whole change owes it and the checkpoint has no result for it: ${choice.extra.join(', ')}`)
  } else console.log(`Measured from main: ${fallback}`)
  if (choice.selection) report(choice.selection)

  if (command === 'quick') return quick(V, here, environment, ledger, choice)

  // What this exact tree has already passed is not run again.
  const have = V.coverage(records, here.tree, environment, Date.now(), 0, new Set(), !release)
  const names = new Set(have.keys())
  const reused = flag('--fresh') ? [] : choice.steps.filter((step) => V.meets(names, step))
  const owed = choice.steps.filter((step) => !reused.includes(step))
  if (reused.length) console.log(`Already passed on this exact tree (not run again): ${reused.map((step) => `${step} (${provenance(have.get(step) ?? have.get('demo-full'))})`).join('; ')}`)
  const localOwed = owed.filter((step) => V.LOCAL_STEPS.includes(step))
  const separate = owed.filter((step) => !V.LOCAL_STEPS.includes(step))
  let todo = localOwed
  if (only) todo = V.LOCAL_STEPS.filter((step) => only.includes(step))
  else if (from) todo = V.LOCAL_STEPS.filter((step) => localOwed.includes(step) && V.LOCAL_STEPS.indexOf(step) >= V.LOCAL_STEPS.indexOf(from))
  console.log(`Runs now: ${todo.join(', ') || 'nothing'}${separate.length ? `. Also owed, run separately: ${separate.join(', ')}` : ''}`)
  if (only || from) console.log('A partial rerun for the fix loop: it does not complete the change. Evidence needs every owed step on the final tree.')

  if (owed.length) ciHint(owed)
  if (args.includes('--plan')) return 0
  if (todo.length) keepStill()

  // Run.
  const steps = []
  const units = []
  const pooled = POOL_FAST_AND_DB && todo.includes('fast') && todo.includes('db')
  for (const step of todo) {
    if (pooled && step === 'db') continue
    units.push(pooled && step === 'fast' ? ['fast', 'db'] : [step])
  }
  let failedAt = null
  let lastFailed = null
  for (const unit of units) {
    const result = unit.length === 2
      ? await runTests('fast and db together', [...suiteFiles(root).fast, ...suiteFiles(root).db])
      : await stepRunners[unit[0]]()
    const ok = result.status === 0
    if (process.platform === 'win32') {
      const label = unit.length === 2 ? 'fast and db together' : unit[0]
      warnSlow(label, result.seconds, windowsReferenceSeconds.get(label))
    }
    for (const step of unit) steps.push({ step, ok, seconds: Math.round(result.seconds * 10) / 10, ...(result.tests != null ? { tests: result.tests } : {}), ...(unit.length === 2 ? { pooled: true } : {}) })
    if (!ok) { failedAt = unit[0]; lastFailed = result; break }
  }
  const end = V.workTree(root)
  const record = { kind: 'changed', at: new Date().toISOString(), commit: here.commit, tree: here.tree, dirty: here.dirty, env: environment,
    mode: only || from || failedAt ? 'partial' : choice.checkpoint ? 'incremental' : 'comprehensive',
    cumulative: { level: cumulative.level, files: main?.paths.length ?? null }, selected: { level: used.level, files: choice.files },
    plan: choice.steps, ...(choice.checkpoint ? { checkpoint: { commit: choice.checkpoint.commit, tree: choice.checkpoint.tree } } : {}), steps }
  if (end.tree !== here.tree) { record.invalid = 'the tree changed while the checks ran'; console.log('\nThe working tree changed while the checks ran, so this run is not counted as evidence.') }
  if (steps.length) V.appendRecord(ledger, record)
  const total = steps.reduce((sum, step) => sum + (step.pooled && step.step === 'db' ? 0 : step.seconds), 0)
  console.log(`\nRecorded ${steps.length} step${steps.length === 1 ? '' : 's'} (${Math.round(total)} s) in the verification ledger; \`node scripts/test.mjs evidence\` shows what has passed on this tree.`)

  if (failedAt) {
    hintFailedFiles(lastFailed)
    console.log(`\n${failedAt} FAILED. Do not run everything again:`)
    console.log(`  one file:   npm run test:feature -- <file>   (or: npm run lint -- <file>, for lint)`)
    console.log(`  this step:  node scripts/test.mjs changed --only ${failedAt}`)
    console.log(`  continue:   node scripts/test.mjs changed --from ${failedAt}   (the fix loop; evidence needs every owed step on the final tree, and a plain \`changed\` then runs only what has not passed on it)`)
    return 1
  }
  if (only || from) { console.log('\nPassed. This was a partial run; run `npm run test:changed` once on the final tree.'); return 0 }
  if (separate.length) {
    console.log(`\nPassed so far. This change also owes, on this tree:\n${separate.map((step) => `  ${SEPARATE[step]}${step === 'auth' ? ' (needs Docker)' : ''}`).join('\n')}`)
    return 0
  }
  console.log('\nEverything this change needs has passed on this exact tree.')
  return 0
}

/** The development loop: types, lint of the changed files, the tests that name them and the rules for the whole source. A fast aid, never verification evidence. */
async function quick(V, here, environment, ledger, choice) {
  const base = choice.checkpoint?.commit ?? null
  const delta = await changes(base ?? releasedRef())
  const exists = (path) => existsSync(join(root, path))
  const lintable = delta.paths.filter((path) => /\.(tsx?|mjs|js)$/.test(path) && exists(path))
  const tests = testFiles(root)
  const named = new Set(delta.paths.filter((path) => path.endsWith('.test.mjs') && exists(path)))
  for (const path of delta.paths.filter((p) => /^(app|components|lib)\//.test(p))) {
    const stem = path.replace(/\.[a-z]+$/, '')
    const leaf = stem.split('/').pop()
    for (const file of tests) {
      if (readFileSync(join(root, file), 'utf8').includes(stem) || file.split('/').pop() === `${leaf}.test.mjs`) named.add(file)
    }
  }
  const byName = named.size
  if (delta.paths.some((path) => /^(app|components|lib|supabase)\//.test(path))) for (const file of sourceWideTests(root)) named.add(file)
  console.log(`\nDevelopment loop against ${base ? `checkpoint ${base.slice(0, 7)}` : 'main'}: ${delta.paths.length} changed files, ${lintable.length} to lint, ${byName} test files name them, ${named.size - byName} more check the whole source.`)
  const steps = []
  const types = await stepRunners.types()
  steps.push({ step: 'types', ok: types.status === 0, seconds: Math.round(types.seconds), whole: false })
  if (types.status === 0 && lintable.length) {
    // The files go in groups that fit a Windows command line (DR-412), so a large change set lints instead of failing to start.
    let lintSeconds = 0
    let lintOk = true
    for (const group of lintBatches(lintable)) {
      const lint = await run(`lint (${group.length} files)`, [npm, 'run', 'lint', '--', ...group])
      lintSeconds += lint.seconds
      lintOk = lintOk && lint.status === 0
    }
    steps.push({ step: 'lint', ok: lintOk, seconds: Math.round(lintSeconds), whole: false })
  }
  if (steps.every((step) => step.ok) && named.size) {
    const result = await runTests('tests of the changed files', [...named].sort())
    hintFailedFiles(result)
    steps.push({ step: 'tests', ok: result.status === 0, seconds: Math.round(result.seconds), whole: false, ...(result.tests != null ? { tests: result.tests } : {}) })
  } else if (!named.size) console.log('No test file names the changed files; run the feature that owns them: npm run test:feature -- <feature>')
  V.appendRecord(ledger, { kind: 'quick', at: new Date().toISOString(), commit: here.commit, tree: here.tree, dirty: here.dirty, env: environment, mode: 'partial', steps })
  const ok = steps.every((step) => step.ok)
  console.log(`\n${ok ? 'Passed' : 'FAILED'}. This is a development-loop check, not verification: finish with \`npm run test:changed\` on the final tree.`)
  return ok ? 0 : 1
}

if (command === 'fast' || command === 'db') {
  process.exit(hintFailedFiles(await runTests(command, suiteFiles(root)[command])))
} else if (command === 'feature') {
  const wanted = args.map((name) => name.replace(/^tests\//, '').replace(/\/$/, ''))
  const files = testFiles(root).filter((file) => wanted.some((name) => [`tests/${name}`, `tests/${name}.test.mjs`].includes(file) || file.startsWith(`tests/${name}/`)))
  if (!files.length) {
    console.error(`No test matches. Features: ${[...new Set(testFiles(root).map((file) => file.split('/')[1]))].join(', ')}`)
    process.exit(2)
  }
  process.exit(hintFailedFiles(await runTests(wanted.join(', '), files)))
} else if (command === 'ci-plan') {
  // Everything CI passes is read from the event file, never from text placed in a shell command.
  let selection
  try {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'))
    selection = await selectForEvent(process.env.GITHUB_EVENT_NAME, event, (base) => changes(base, 'HEAD'))
  } catch (error) {
    console.log(`::warning::The change could not be read, so everything runs (${error.message.split('\n')[0]}).`)
    selection = selectSuites(null)
  }
  // A file name must not be able to start a line of its own in the log.
  selection.reasons = selection.reasons.map((reason) => reason.replace(/[\u0000-\u001f]/g, '?'))
  report(selection, { runs: true })
  const answers = Object.entries(selection.suites).map(([name, on]) => `${name}=${on}\n`).join('')
  appendFileSync(process.env.GITHUB_OUTPUT, answers)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Change level: ${selection.level}\n\n\`\`\`\n${answers}\`\`\`\n`)
} else if (command === 'ci-group') {
  const [share, mode] = args
  const [index, count] = String(share).split('/').map(Number)
  const files = groupFiles(root, mode, index, count)
  console.log(`Group ${index} of ${count} (${mode}): ${files.length} test files\n${files.map((file) => `  ${file}`).join('\n')}`)
  const folder = mkdtempSync(join(tmpdir(), 'group-'))
  const seconds = join(folder, 'seconds.tsv')
  const { status } = await run(`group ${index}/${count}`, [process.execPath, '--test', '--import', './tests/helpers/env/test-env-guard.mjs',
    '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=./scripts/lib/file-seconds-reporter.mjs', `--test-reporter-destination=${seconds}`, ...files])
  if (status === 0 && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `files=${files.join(',')}\n`)
  const rows = readFileSync(seconds, 'utf8').split('\n').filter(Boolean).sort((a, b) => parseFloat(b) - parseFloat(a))
  console.log(`\nSeconds per file, group ${index} of ${count}\n${rows.map((row) => `  ${row.split('\t')[0].padStart(6)}  ${relative(root, row.split('\t')[1])}`).join('\n')}`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Test group ${index} of ${count}: seconds per file\n\n| Seconds | File |\n| --- | --- |\n${rows.map((row) => `| ${row.split('\t')[0]} | ${relative(root, row.split('\t')[1])} |`).join('\n')}\n`)
  }
  rmSync(folder, { recursive: true, force: true })
  process.exit(status)
} else if (command === 'ci-report') {
  const report = reportOf(JSON.parse(process.env.STEPS ?? 'null'))
  console.log(Object.entries(report).map(([name, value]) => `${name}=${value}`).join('\n'))
  appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(report).map(([name, value]) => `${name}=${value}\n`).join(''))
} else if (command === 'weights') {
  // `gh run view <id> --log > run.log`, then `node scripts/test.mjs weights run.log`: how the two CI test groups are balanced.
  const files = testFiles(root)
  const weights = weightsFrom(readFileSync(args[0], 'utf8'), files)
  const named = Object.keys(weights).length
  if (named < files.length / 2) throw new Error(`${args[0]} names ${named} of ${files.length} test files; that is not a whole run`)
  writeFileSync(join(root, 'scripts/lib/test-weights.json'), `${JSON.stringify(weights, null, 1)}\n`)
  console.log(`Weights for ${named} of ${files.length} test files written.${files.filter((file) => !(file in weights)).map((file) => `\n  no figure: ${file}`).join('')}`)
} else if (command === 'ci-proof') {
  // What this run may be taken to have proven, as the name the gate then gives one of its steps (scripts/lib/ci-reuse.mjs).
  const name = proofStep(scopeOf(JSON.parse(process.env.NEEDS ?? 'null')), git('rev-parse', 'HEAD^{tree}').trim())
  console.log(name)
  appendFileSync(process.env.GITHUB_OUTPUT, `name=${name}\n`)
} else if (command === 'ci-reuse') {
  // A push to main: was exactly this tree already proven by the merged pull request? Any error answers no, and everything runs.
  let answer
  try {
    const gh = (path) => JSON.parse(execFileSync('gh', ['api', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] }))
    const sha = git('rev-parse', 'HEAD').trim()
    const pulls = gh(`repos/{owner}/{repo}/commits/${sha}/pulls?per_page=30`)
    const head = pulls.find((pull) => pull.merge_commit_sha === sha)?.head?.sha
    const runs = head ? gh(`repos/{owner}/{repo}/actions/runs?head_sha=${head}&event=pull_request&per_page=50`).workflow_runs : []
    answer = judgeReuse({ sha, tree: git('rev-parse', 'HEAD^{tree}').trim(), now: Date.now(), pulls, runs, jobs: (run) => gh(`repos/{owner}/{repo}/actions/runs/${run.id}/jobs?per_page=100`).jobs })
  } catch (error) {
    answer = { proven: false, reason: `the proof could not be read (${error.message.split('\n')[0]})` }
  }
  const line = answer.proven ? `Not run again: ${answer.reason}. ${answer.run.html_url}` : `Everything runs: ${answer.reason}.`
  console.log(line)
  appendFileSync(process.env.GITHUB_OUTPUT, `proven=${answer.proven}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Proof of the pull request\n\n${line}\n`)
} else if (command === 'ci-gate') {
  const { ok, problems, rows } = judge(JSON.parse(process.env.NEEDS ?? 'null'), root, process.env.GITHUB_EVENT_NAME)
  const table = ['| Job | Result | Plan answer | Checks that ran |', '| --- | --- | --- | --- |', ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n')
  console.log(table)
  for (const problem of problems.map((text) => text.replace(/[\u0000-\u001f]/g, '?'))) console.log(`::error::${problem}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${ok ? 'Every job ran what its plan owed it' : 'Validation is incomplete'}\n\n${table}\n\n${problems.map((problem) => `- ${problem}`).join('\n')}\n`)
  process.exit(ok ? 0 : 1)
} else if (['changed', 'quick', 'evidence', 'record', 'trust-ci'].includes(command)) {
  process.exit(await verification())
} else {
  console.error('Usage: node scripts/test.mjs fast | db | feature <name ...> | quick | changed [--plan] [--only <step,...>] [--from <step>] [--fresh] [--no-checkpoint] [--base <commit>] [--release] | record auth|demo -- <command> | evidence [--release] [--log] | trust-ci [<commit>] | ci-plan | ci-group <n>/<count> <all|fast> | ci-report | ci-gate')
  process.exit(2)
}
