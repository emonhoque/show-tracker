// What has already been verified, on exactly which code, and what a change still owes. Used by `node scripts/test.mjs`
// (`changed`, `quick`, `record`, `evidence`, `trust-ci`); the rules of which checks a change needs stay in test-selection.mjs.
//
// The ledger is one JSON line per run in `<git common dir>/show-tracker-verification.jsonl`: outside the working tree (nothing to ignore
// or commit), shared by every worktree of this clone, never pushed, bounded to MAX_RECORDS. It protects against honest mistakes, not
// against someone editing the file; the pull request's CI and the release candidate remain the independent checks.
//
// Evidence belongs to a TREE (the content of the working tree, committed or not), never to a branch name or to HEAD. A dirty tree has
// its own identity, so it cannot be mistaken for its commit, and a commit made from a verified dirty tree inherits the result.
//   * A step counts only if it ran as a whole suite on that tree, in a compatible environment, recently, and passed.
//   * A run that checked only a delta carries the checkpoint's results forward for the steps the delta did not owe, and only when
//     every step of its own plan passed. A run that stopped early, `--only` runs and `quick` runs never complete anything.
//   * A checkpoint is trusted only when it is an ancestor of HEAD (or this very tree), has such coverage and a matching environment.
//     What the cumulative change owes and the checkpoint lacks is still run. Anything unclear falls back to `main`.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const SCHEMA = 1
export const MAX_RECORDS = 400
const KEEP_RECORDS = 300
export const MAX_AGE_DAYS = 14
/** Steps `test:changed` runs itself, in order; `auth` and `demo` are recorded by `record`, or by `trust-ci` for CI's own run. */
export const LOCAL_STEPS = ['types', 'lint', 'fast', 'db', 'art', 'build']
/** Rough seconds, used only to choose between two trustworthy checkpoints. */
const COST = { types: 5, lint: 40, fast: 110, db: 225, art: 55, build: 35, auth: 170, demo: 25, 'demo-full': 60 }

const git = (root, args, env) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'], env: env ? { ...process.env, ...env } : process.env }).trim()
const sha = (text) => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex').slice(0, 16)
/** The identity of a lock file's content, whatever its line endings. */
export const lockHash = sha

// ---- Which steps a selection owes ------------------------------------------------------------------------------------------

/** The steps a selection owes, in running order. A selection of null is an identical tree: nothing. */
export function requiredSteps(selection) {
  if (!selection) return []
  const { suites, level } = selection
  return ['types', 'lint', 'fast', suites.db && 'db', suites.art && 'art', suites.build && 'build', suites.auth && 'auth',
    suites.demo && (level === 'high' ? 'demo-full' : 'demo')].filter(Boolean)
}

/** `demo` is met by either demo run; every other step only by itself. */
export const meets = (have, step) => (step === 'demo' ? have.has('demo') || have.has('demo-full') : have.has(step))
const family = (step) => step.split('-')[0]

// ---- Identity of a tree and of an environment -----------------------------------------------------------------------------

/**
 * The content of the working tree as a git tree id, without touching the real index: HEAD's tree when clean, another id when not.
 * A fresh temporary index is filled from the files themselves. Copying the real index would be quicker, but a copy loses git's protection
 * against a file edited within the same timestamp tick, and an identity that can miss an edit is worse than a second of hashing.
 */
export function workTree(root) {
  const commit = git(root, ['rev-parse', 'HEAD'])
  const headTree = git(root, ['rev-parse', 'HEAD^{tree}'])
  const folder = mkdtempSync(join(tmpdir(), 'st-tree-'))
  try {
    const env = { GIT_INDEX_FILE: join(folder, 'index') }
    git(root, ['read-tree', 'HEAD'], env)
    git(root, ['add', '-A', '--', '.'], env)
    const tree = git(root, ['write-tree'], env)
    return { commit, tree, headTree, dirty: tree !== headTree }
  } finally { rmSync(folder, { recursive: true, force: true }) }
}

/** Runtime and dependency identity: a result is not reused under another Node, platform, lock file or toolchain. */
export function fingerprint(root) {
  const version = (name) => { try { return JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version } catch { return null } }
  let lock = null
  try { lock = sha(readFileSync(join(root, 'package-lock.json'), 'utf8')) } catch { /* unknown: nothing will match */ }
  return { node: process.versions.node, nodeMajor: Number(process.versions.node.split('.')[0]), platform: process.platform, arch: process.arch, lock,
    toolchain: { typescript: version('typescript'), next: version('next'), eslint: version('eslint') } }
}

/** CI's own environment is only known by its Node major and the lock file of the commit it ran; a local record must match in full. */
export function sameEnvironment(recorded, current, kind) {
  if (!recorded || !current?.lock || !recorded.lock || recorded.lock !== current.lock || recorded.nodeMajor !== current.nodeMajor) return false
  if (kind === 'ci') return true
  const same = (a, b) => a != null && a === b
  return same(recorded.platform, current.platform) && same(recorded.arch, current.arch) &&
    ['typescript', 'next', 'eslint'].every((name) => same(recorded.toolchain?.[name], current.toolchain?.[name]))
}

// ---- The ledger ----------------------------------------------------------------------------------------------------------

export function ledgerPath(root) {
  return join(resolve(root, git(root, ['rev-parse', '--git-common-dir'])), 'show-tracker-verification.jsonl')
}

export function readLedger(path) {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8').split('\n').filter(Boolean).flatMap((line) => {
    try { const record = JSON.parse(line); return record?.v === SCHEMA ? [record] : [] } catch { return [] } // a damaged line is ignored: less evidence, never more
  })
}

export function appendRecord(path, record) {
  appendFileSync(path, `${JSON.stringify({ v: SCHEMA, ...record })}\n`)
  const lines = readFileSync(path, 'utf8').split('\n').filter(Boolean)
  if (lines.length > MAX_RECORDS) {
    const next = `${path}.${process.pid}.tmp`
    writeFileSync(next, `${lines.slice(-KEEP_RECORDS).join('\n')}\n`)
    renameSync(next, path)
  }
}

// ---- What a tree has been verified for ------------------------------------------------------------------------------------

const ageDays = (record, now) => (now - Date.parse(record.at)) / 864e5

/**
 * The steps that passed on `tree`, as a Map from step to where the result came from. Own results first; then the results of the
 * checkpoint a delta run was based on, for the steps that delta did not owe, but only when the whole plan of that run passed.
 * A release candidate passes `inherit = false`: it accepts only what ran on this exact tree.
 */
export function coverage(records, tree, environment, now = Date.now(), depth = 0, seen = new Set(), inherit = true) {
  const usable = records.filter((record) => record.tree === tree && record.kind !== 'quick' && !record.invalid && ageDays(record, now) <= MAX_AGE_DAYS &&
    sameEnvironment(record.env, environment, record.kind))
  const have = new Map()
  for (const record of usable) {
    for (const step of record.steps ?? []) {
      if (step.ok && step.whole !== false) have.set(step.step, { at: record.at, seconds: step.seconds, kind: record.kind, source: record.source ?? null })
    }
  }
  if (inherit && depth < 12 && !seen.has(tree)) {
    seen.add(tree)
    const names = new Set(have.keys())
    for (const record of usable) {
      if (!record.checkpoint?.tree || !Array.isArray(record.plan) || !record.plan.length || !record.plan.every((step) => meets(names, step))) continue
      for (const [step, info] of coverage(records, record.checkpoint.tree, environment, now, depth + 1, seen, inherit)) {
        if (!have.has(step) && !record.plan.some((planned) => family(planned) === family(step))) have.set(step, { ...info, inherited: record.checkpoint.commit })
      }
    }
    seen.delete(tree)
  }
  return have
}

/** The ancestors of HEAD (nearest first) whose tree has any usable record. A tree is identified by content, so an amended or rebased commit still matches. */
export function candidates(root, records, environment, now = Date.now(), limit = 400) {
  const trees = new Set(records.filter((record) => record.kind !== 'quick' && !record.invalid && ageDays(record, now) <= MAX_AGE_DAYS && sameEnvironment(record.env, environment, record.kind)).map((record) => record.tree))
  if (!trees.size) return []
  const seen = new Set()
  return git(root, ['log', `-n${limit}`, '--format=%H %T', 'HEAD']).split('\n').map((line) => line.split(' ')).filter(([, tree]) => trees.has(tree) && !seen.has(tree) && seen.add(tree)).map(([commit, tree]) => ({ commit, tree }))
}

const ORDER = ['types', 'lint', 'fast', 'db', 'art', 'build', 'auth', 'demo', 'demo-full']
const cost = (steps) => steps.reduce((total, step) => total + (COST[step] ?? 100), 0)

/**
 * Chooses what to run. `cumulative` is the selection against main; `delta(candidate)` returns `{ selection, files }` for the change since
 * that checkpoint (`selection: null` when the content is identical). The steps to run are what the delta owes plus whatever the whole
 * change owes that the checkpoint has no result for; the checkpoint is used only when that is cheaper than running the cumulative set.
 * @returns {{ checkpoint: object | null, steps: string[], carried: string[], extra: string[], selection: object | null, notes: string[] }}
 */
export function chooseCheckpoint({ cumulative, found, records, environment, delta, now = Date.now(), maxTried = 8 }) {
  const owed = requiredSteps(cumulative)
  let best = { checkpoint: null, steps: owed, carried: [], extra: [], selection: cumulative, files: Infinity, notes: [] }
  const notes = []
  for (const candidate of found.slice(0, maxTried)) {
    const have = new Set(coverage(records, candidate.tree, environment, now).keys())
    const { selection, files } = delta(candidate)
    const increment = requiredSteps(selection)
    const extra = owed.filter((step) => !meets(have, step) && !increment.includes(step))
    // What the delta owes, plus what the whole change owes and the checkpoint has no result for. A delta can owe something the
    // cumulative change does not (a file changed back), and that runs too. `demo-full` makes a plain `demo` redundant.
    let steps = ORDER.filter((step) => increment.includes(step) || extra.includes(step))
    if (steps.includes('demo-full')) steps = steps.filter((step) => step !== 'demo')
    const carried = owed.filter((step) => !steps.includes(step) && meets(have, step))
    const better = cost(steps) < cost(best.steps) || (cost(steps) === cost(best.steps) && best.checkpoint && files < best.files)
    notes.push(`${candidate.commit.slice(0, 7)}: ${better ? 'cheaper' : 'not cheaper'} (${steps.length ? steps.join(', ') : 'nothing owed'})`)
    if (better) best = { checkpoint: candidate, steps, carried, extra, selection, files, notes: [] }
  }
  return { ...best, notes }
}

// ---- Commands that may be recorded as auth or demo evidence --------------------------------------------------------------------

/**
 * `record <name> -- <command>` observes a command's exit status. The command must END in the real check, so a wrapper (lock, browser)
 * may precede it and nothing can follow it; `true` cannot pass as a Real-Auth run. Returns the step name, or null.
 * `linked` is true in a linked worktree: the homelab wrapper `show-tracker-test-auth` tests the main checkout, never another tree.
 */
export function recordedStep(name, words, linked = false) {
  const tail = (...expected) => expected.every((word, at) => words[words.length - expected.length + at] === word)
  const basename = (word) => word.split(/[\\/]/).pop()
  if (name === 'auth') {
    if (tail('npm', 'run', 'test:auth') || tail('node', 'tests/local-auth/localreg.mjs')) return 'auth'
    if (!linked && words.length && basename(words.at(-1)) === 'show-tracker-test-auth') return 'auth'
    return null
  }
  if (name === 'demo') {
    if (tail('npm', 'run', 'demo:check', '--', '--full')) return 'demo-full'
    if (tail('npm', 'run', 'demo:check')) return 'demo'
  }
  return null
}

// ---- Trusting a CI run ---------------------------------------------------------------------------------------------------

/** The jobs and steps of the workflow that must all have succeeded, not been skipped, for a CI run to count as a full run. */
export const CI_REQUIRED = {
  'Types and lint': ['Types', 'Lint', 'Migration integrity'],
  'Tests (Group 1)': ['Tests (unit, database, route, source), group 1 of 2'],
  'Tests (Group 2)': ['Tests (unit, database, route, source), group 2 of 2'],
  'Achievement artwork': ['Achievement artwork is current'],
  'Production build': ['Build'],
  'Real-Auth suite (throwaway local stack)': ['Real-Auth checks and ACL guard'],
  'Types, lint, tests, artwork, build': [],
}
export const CI_STEPS = ['types', 'lint', 'fast', 'db', 'art', 'build', 'auth']

/** Each test group covers both suites. Keep its time distinct rather than attributing it to either suite. */
export function ciTimings(run, jobs) {
  const duration = (item) => {
    const seconds = (Date.parse(item?.completed_at) - Date.parse(item?.started_at)) / 1000
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : null
  }
  const suites = {}
  for (const [jobName, checks] of Object.entries(CI_REQUIRED)) {
    const job = jobs.find(({ name }) => name === jobName)
    for (const check of checks) {
      const step = job?.steps?.find(({ name, conclusion }) => name === check && conclusion === 'success')
      const seconds = duration(step)
      if (seconds !== null) suites[check] = seconds
    }
  }
  const elapsed = duration({ started_at: run.run_started_at, completed_at: run.updated_at })
  return { elapsed, suites }
}

/**
 * Judges a GitHub Actions run of `.github/workflows/ci.yml` against a commit. Pure: the caller fetched `run` and `jobs`.
 * A pull request run tests the merge of its head into its base, which has the head's content exactly when the base is already in the
 * head's history; any other case is refused. CI never runs `demo:check`, so the result never covers a demo step.
 * The artwork step may be left out only when `artOwed` is false; `skipped` then names it, and the record must not claim it.
 * @returns {{ ok: boolean, problems: string[], seconds: number, skipped?: string[] }}
 */
export function judgeCiRun({ run, jobs, commit, isAncestor, artOwed = true }) {
  const problems = []
  const skipped = []
  if (!run) return { ok: false, problems: ['no workflow run was found for this commit'], seconds: 0 }
  if (run.name !== 'CI' || run.path !== '.github/workflows/ci.yml') problems.push('the run is not the CI workflow')
  if (run.head_sha !== commit) problems.push('the run tested another commit')
  if (run.status !== 'completed' || run.conclusion !== 'success') problems.push(`the run is ${run.status}/${run.conclusion}, not completed/success`)
  if (run.event === 'pull_request') {
    const base = run.pull_requests?.[0]?.base
    if (base?.ref !== 'main' || !/^[0-9a-f]{40}$/.test(base?.sha ?? '')) problems.push('the pull request run names no base commit on main')
    else if (!isAncestor(base.sha)) problems.push('the base commit of the pull request is not in this commit\'s history, so CI tested a merge, not this content')
  } else if (run.event === 'push') {
    if (run.head_branch !== 'main') problems.push('a push run on a branch other than main')
  } else if (run.event !== 'workflow_dispatch') problems.push(`the event ${run.event} is not accepted`)
  let seconds = 0
  for (const [name, steps] of Object.entries(CI_REQUIRED)) {
    const job = (jobs ?? []).find((candidate) => candidate.name === name)
    if (!job) { problems.push(`job "${name}" is missing`); continue }
    if (job.head_sha && job.head_sha !== commit) problems.push(`job "${name}" ran another commit`)
    if (job.conclusion !== 'success') problems.push(`job "${name}" is ${job.conclusion}`)
    for (const step of steps) {
      const found = job.steps?.find((candidate) => candidate.name === step)
      if (found?.conclusion === 'skipped' && name === 'Achievement artwork' && !artOwed) skipped.push('art')
      else if (found?.conclusion !== 'success') problems.push(`step "${step}" of "${name}" is ${found ? found.conclusion : 'missing'}`)
    }
    if (job.started_at && job.completed_at) seconds += (Date.parse(job.completed_at) - Date.parse(job.started_at)) / 1000
  }
  return { ok: problems.length === 0, problems, seconds: Math.round(seconds), skipped }
}
