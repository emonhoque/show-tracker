// Which workflow job owes which check, and how the aggregate gate judges the jobs' reports (B-128, DEC-537).
//
// .github/workflows/ci.yml runs its checks in parallel jobs. Every job asks the change plan (`node scripts/test.mjs ci-plan`) what it
// needs and ends with `ci-report`, which says what it answered and which checks actually ran. The job named after the required check
// `Types, lint, tests, artwork, build` runs last, always, and calls `judge`: it passes only when every job succeeded and ran exactly what
// the plan owed it. This file is the one place that says what each job owes; the selection itself stays in test-selection.mjs.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { suiteFiles, testFiles } from './test-selection.mjs'

export const SUITES = ['fast', 'db', 'build', 'art', 'auth', 'demo']

/** The ids of the workflow steps that perform a check. A step that was left out is "skipped", never "succeeded". */
export const CHECK_IDS = ['types', 'lint', 'migration', 'tests', 'tests-fast', 'art', 'build']

/** What each job owes for a plan answer (`suites`, true or false per suite). Real-Auth is its own required check and is not judged here. */
export const JOBS = {
  static: () => ['types', 'lint', 'migration'],
  'tests-1': (suites) => [suites.db ? 'tests' : 'tests-fast'],
  'tests-2': (suites) => [suites.db ? 'tests' : 'tests-fast'],
  art: (suites) => (suites.art ? ['art'] : []),
  build: (suites) => (suites.build ? ['build'] : []),
}

/** The jobs that each run one share of the test files. Two: the largest test file bounds what more would gain (CI-PERFORMANCE-REVIEW.md). */
export const TEST_GROUPS = ['tests-1', 'tests-2']

const WEIGHTS = JSON.parse(readFileSync(new URL('./test-weights.json', import.meta.url), 'utf8'))

/**
 * New weights for the test groups from what a CI run printed (`gh run view <id> --log`), or any text with `<seconds> <test file>`
 * lines. Each file also gets one second for the start of its process, without which many small files count for too little. A file the
 * text does not name keeps no weight and counts as the median.
 */
export function weightsFrom(text, files) {
  const seconds = new Map()
  for (const [, value, path] of text.matchAll(/(?<![\w.])(\d+\.\d)\s+(tests[\\/][A-Za-z0-9._\\/-]+\.test\.mjs)/g)) seconds.set(path.replaceAll('\\', '/'), Number(value))
  return Object.fromEntries(files.filter((file) => seconds.has(file)).sort().map((file) => [file, Math.round((seconds.get(file) + 1) * 10) / 10]))
}

/**
 * Splits test files into `count` shares of about equal duration: heaviest first, each into the lightest share so far. A file with no
 * recorded duration weighs the median, so a new file needs no registration. The result depends only on the file names and the weights.
 */
export function balanceGroups(files, count, weights = WEIGHTS) {
  const known = Object.values(weights).sort((a, b) => a - b)
  const fallback = known.length ? known[Math.floor(known.length / 2)] : 1
  const weight = (file) => weights[file] ?? fallback
  const shares = Array.from({ length: count }, () => ({ files: [], total: 0 }))
  for (const file of [...files].sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const lightest = shares.reduce((best, share) => (share.total < best.total ? share : best))
    lightest.files.push(file)
    lightest.total += weight(file)
  }
  return shares.map((share) => ({ files: share.files.sort(), total: share.total }))
}

/** The test files group `index` of `count` runs: all of them, or only those that need no database. */
export function groupFiles(root, mode, index, count) {
  if (!['all', 'fast'].includes(mode)) throw new Error(`The test set is "all" or "fast", not "${mode}"`)
  if (count !== TEST_GROUPS.length || !Number.isInteger(index) || index < 1 || index > count) throw new Error(`The workflow has ${TEST_GROUPS.length} test groups; "${index}/${count}" is not one`)
  const wanted = mode === 'all' ? testFiles(root) : suiteFiles(root).fast
  // File names travel as a comma-separated job output, so only plain path characters are accepted.
  const odd = wanted.find((file) => !/^tests\/[A-Za-z0-9._/-]+\.test\.mjs$/.test(file))
  if (odd) throw new Error(`Test file name "${odd.replace(/[^ -~]/g, '?')}" has characters a job output cannot carry safely`)
  return balanceGroups(wanted, count)[index - 1].files
}

const EVERYTHING = Object.fromEntries(SUITES.map((name) => [name, true]))

/** A job's plan answer as one string, or `failed` when the plan did not succeed or answered anything but true or false for a suite. */
export function answerOf(outcome, outputs) {
  if (outcome !== 'success' || !outputs) return 'failed'
  const values = SUITES.map((name) => outputs[name])
  return values.every((value) => value === 'true' || value === 'false') ? SUITES.map((name, at) => `${name}=${values[at]}`).join(',') : 'failed'
}

/** The suites an answer asks for: `failed` asks for everything; null means the text is not an answer at all. */
export function parseAnswer(text) {
  if (text === 'failed') return EVERYTHING
  const pairs = typeof text === 'string' ? text.split(',').map((pair) => pair.split('=')) : []
  if (pairs.length !== SUITES.length || pairs.some(([name, value], at) => name !== SUITES[at] || (value !== 'true' && value !== 'false'))) return null
  return Object.fromEntries(pairs.map(([name, value]) => [name, value === 'true']))
}

/** What every job must have done: a suite is required when any job's plan asked for it. A plan that failed or is unreadable asks for everything. */
export function requiredSuites(answers) {
  const suites = Object.fromEntries(SUITES.map((name) => [name, false]))
  for (const answer of answers) {
    const asked = parseAnswer(answer) ?? EVERYTHING
    for (const name of SUITES) suites[name] ||= asked[name]
  }
  return suites
}

/** What one job reports from the outcomes of its own steps (`toJSON(steps)`). */
export function reportOf(steps) {
  const files = [steps?.tests, steps?.['tests-fast']].find((step) => step?.outcome === 'success')?.outputs?.files // the step that ran, not the one that was left out
  return {
    answer: answerOf(steps?.plan?.outcome, steps?.plan?.outputs),
    ran: CHECK_IDS.filter((id) => steps?.[id]?.outcome === 'success').join(','),
    ...(files ? { files } : {}),
  }
}

const list = (text) => (typeof text === 'string' ? text.split(',').filter(Boolean) : [])
const difference = (a, b) => a.filter((item) => !b.includes(item))
const digest = (files) => createHash('sha256').update([...files].sort().join('\n')).digest('hex').slice(0, 12)

/**
 * Judges the reports of the jobs the gate waits for.
 * @param {Record<string, { result?: string, outputs?: Record<string, string> }>} needs `toJSON(needs)` of the gate job
 * @param {string} root the repository, at the commit that was tested
 * @param {string} [event] the event of the run. Only a push may rest on another run's proof (scripts/lib/ci-reuse.mjs).
 * @returns {{ ok: boolean, problems: string[], rows: string[][] }}
 */
export function judge(needs, root, event) {
  const problems = []
  const rows = []
  const jobs = Object.keys(JOBS)
  if (event === 'push' && needs?.reuse?.result === 'success' && needs.reuse.outputs?.proven === 'true') {
    for (const name of jobs) {
      if (needs[name]?.result !== 'skipped') problems.push(`${name}: ${needs[name]?.result ?? 'did not take part'}, although the proof of the pull request was accepted`)
      rows.push([name, needs[name]?.result ?? 'none', 'proven by the pull request', 'nothing owed'])
    }
    return { ok: problems.length === 0, problems, rows }
  }
  for (const name of jobs) {
    const job = needs?.[name]
    if (!job) problems.push(`${name}: did not take part in this run`)
    else if (job.result !== 'success') problems.push(`${name}: ${job.result ?? 'no result'}, not success`)
    if (job && parseAnswer(job.outputs?.answer) === null) problems.push(`${name}: no readable plan answer`)
  }
  const suites = requiredSuites(jobs.map((name) => needs?.[name]?.outputs?.answer))
  for (const name of jobs) {
    const job = needs?.[name]
    if (!job) continue
    const owed = JOBS[name](suites)
    const ran = list(job.outputs?.ran)
    const missing = difference(owed, ran)
    const extra = difference(ran, owed)
    if (missing.length) problems.push(`${name}: did not run ${missing.join(', ')}`)
    if (extra.length) problems.push(`${name}: ran ${extra.join(', ')}, which its plan answer did not call for`)
    rows.push([name, job.result ?? 'none', job.outputs?.answer ?? 'none', ran.join(', ') || 'nothing owed'])
  }
  if (TEST_GROUPS.length) {
    const wanted = suites.db ? testFiles(root) : suiteFiles(root).fast
    const shares = TEST_GROUPS.map((name) => list(needs?.[name]?.outputs?.files))
    const got = shares.flat()
    const missing = difference(wanted, got)
    const extra = difference(got, wanted)
    const twice = got.filter((file, at) => got.indexOf(file) !== at)
    if (missing.length) problems.push(`test files that no group ran (${missing.length}): ${missing.slice(0, 5).join(', ')}`)
    if (extra.length) problems.push(`test files a group ran that this run does not own (${extra.length}): ${extra.slice(0, 5).join(', ')}`)
    if (twice.length) problems.push(`test files that ran in more than one group (${twice.length}): ${twice.slice(0, 5).join(', ')}`)
    TEST_GROUPS.forEach((name, at) => rows.push([`${name} files`, String(shares[at].length), digest(shares[at]), '']))
    rows.push(['expected files', String(wanted.length), digest(wanted), ''])
  }
  return { ok: problems.length === 0, problems, rows }
}
