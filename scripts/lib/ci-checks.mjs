// Which workflow job owes which check, and how the aggregate gate judges the jobs' reports (B-128, DEC-537).
//
// .github/workflows/ci.yml runs its checks in parallel jobs. Every job asks the change plan (`node scripts/test.mjs ci-plan`) what it
// needs and ends with `ci-report`, which says what it answered and which checks actually ran. The job named after the required check
// `Types, lint, tests, artwork, build` runs last, always, and calls `judge`: it passes only when every job succeeded and ran exactly what
// the plan owed it. This file is the one place that says what each job owes; the selection itself stays in test-selection.mjs.
import { createHash } from 'node:crypto'
import { suiteFiles, testFiles } from './test-selection.mjs'

export const SUITES = ['fast', 'db', 'build', 'art', 'auth', 'demo']

/** The ids of the workflow steps that perform a check. A step that was left out is "skipped", never "succeeded". */
export const CHECK_IDS = ['types', 'lint', 'migration', 'tests', 'tests-fast', 'art', 'build']

/** What each job owes for a plan answer (`suites`, true or false per suite). Real-Auth is its own required check and is not judged here. */
export const JOBS = {
  static: () => ['types', 'lint', 'migration'],
  tests: (suites) => [suites.db ? 'tests' : 'tests-fast'],
  art: (suites) => (suites.art ? ['art'] : []),
  build: (suites) => (suites.build ? ['build'] : []),
}

/** The jobs that each run one share of the test files; none in an unsharded workflow. */
export const SHARDS = []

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
  const files = (steps?.tests ?? steps?.['tests-fast'])?.outputs?.files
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
 * @returns {{ ok: boolean, problems: string[], rows: string[][] }}
 */
export function judge(needs, root) {
  const problems = []
  const rows = []
  const jobs = Object.keys(JOBS)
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
  if (SHARDS.length) {
    const wanted = suites.db ? testFiles(root) : suiteFiles(root).fast
    const shares = SHARDS.map((name) => list(needs?.[name]?.outputs?.files))
    const got = shares.flat()
    const missing = difference(wanted, got)
    const extra = difference(got, wanted)
    const twice = got.filter((file, at) => got.indexOf(file) !== at)
    if (missing.length) problems.push(`test files that no shard ran (${missing.length}): ${missing.slice(0, 5).join(', ')}`)
    if (extra.length) problems.push(`test files a shard ran that this run does not own (${extra.length}): ${extra.slice(0, 5).join(', ')}`)
    if (twice.length) problems.push(`test files that ran in more than one shard (${twice.length}): ${twice.slice(0, 5).join(', ')}`)
    SHARDS.forEach((name, at) => rows.push([`${name} files`, String(shares[at].length), digest(shares[at]), '']))
    rows.push(['expected files', String(wanted.length), digest(wanted), ''])
  }
  return { ok: problems.length === 0, problems, rows }
}
