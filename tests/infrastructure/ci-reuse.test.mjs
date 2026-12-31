// V-01: a push to main may rest on the merged pull request's run only when every condition holds. Each test here puts one fault
// into an otherwise accepted case; the answer must then be that everything runs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { load } from 'js-yaml'
import { AUTH_JOB, AUTH_STEP, GATE_JOB, judgeReuse, proofStep, scopeOf } from '../../scripts/lib/ci-reuse.mjs'
import { JOBS, judge, SUITES } from '../../scripts/lib/ci-checks.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const SHA = 'a'.repeat(40), TREE = 'b'.repeat(40), HEAD = 'c'.repeat(40)
const NOW = Date.parse('2027-01-10T00:00:00Z')

/** The accepted case, then `change` applied to it. */
function judged(change = () => {}) {
  const world = {
    sha: SHA, tree: TREE, now: NOW,
    pulls: [{ number: 7, merged_at: '2027-01-09T00:00:00Z', base: { ref: 'main' }, merge_commit_sha: SHA, head: { sha: HEAD } }],
    runs: [{ id: 1, path: '.github/workflows/ci.yml', event: 'pull_request', head_sha: HEAD, status: 'completed', conclusion: 'success', created_at: '2027-01-08T00:00:00Z' }],
    jobList: [
      { name: GATE_JOB, conclusion: 'success', steps: [{ name: proofStep('full', TREE), conclusion: 'success' }] },
      { name: AUTH_JOB, conclusion: 'success', steps: [{ name: AUTH_STEP, conclusion: 'success' }] },
    ],
  }
  change(world)
  return judgeReuse({ ...world, jobs: () => world.jobList })
}

test('the merged pull request that proved exactly this tree with every suite is accepted', () => {
  assert.equal(judged().proven, true)
})

test('any one missing condition means everything runs', () => {
  const faults = {
    'another tree than the run tested': (w) => { w.tree = 'd'.repeat(40) },
    'a narrowed run': (w) => { w.jobList[0].steps[0].name = proofStep('narrowed', TREE) },
    'a run that names no tree': (w) => { w.jobList[0].steps = [] },
    'the proof step left out': (w) => { w.jobList[0].steps[0].conclusion = 'skipped' },
    'the gate failed': (w) => { w.jobList[0].conclusion = 'failure' },
    'the real-Auth check failed': (w) => { w.jobList[1].conclusion = 'failure' },
    'the real-Auth suite left out': (w) => { w.jobList[1].steps[0].conclusion = 'skipped' },
    'a job missing': (w) => { w.jobList.pop() },
    'a run older than 14 days': (w) => { w.runs[0].created_at = '2026-12-20T00:00:00Z' },
    'a run with no readable date': (w) => { delete w.runs[0].created_at },
    'a newer failed run after the green one': (w) => { w.runs.push({ ...w.runs[0], id: 2, conclusion: 'failure', created_at: '2027-01-09T00:00:00Z' }) },
    'a run still going': (w) => { w.runs[0].status = 'in_progress'; w.runs[0].conclusion = null },
    'a manual run only': (w) => { w.runs[0].event = 'workflow_dispatch' },
    'another workflow': (w) => { w.runs[0].path = '.github/workflows/other.yml' },
    'a run of another commit': (w) => { w.runs[0].head_sha = SHA },
    'no run': (w) => { w.runs = [] },
    'a pushed commit no pull request ends in': (w) => { w.pulls[0].merge_commit_sha = 'd'.repeat(40) },
    'a pull request that was not merged': (w) => { w.pulls[0].merged_at = null },
    'a pull request into another branch': (w) => { w.pulls[0].base.ref = 'topic' },
    'two pull requests': (w) => { w.pulls.push({ ...w.pulls[0], number: 8 }) },
    'no answer about pull requests': (w) => { w.pulls = undefined },
    'an unknown tree': (w) => { w.tree = '' },
  }
  for (const [what, fault] of Object.entries(faults)) assert.equal(judged(fault).proven, false, what)
})

test('a run may claim every suite only when its plan owed them; unchanged artwork does not narrow it', () => {
  const needs = (off = []) => Object.fromEntries(Object.keys(JOBS).map((name) => [name, { outputs: { answer: SUITES.map((suite) => `${suite}=${!off.includes(suite)}`).join(',') } }]))
  assert.equal(scopeOf(needs()), 'full')
  assert.equal(scopeOf(needs(['art', 'demo'])), 'full')
  for (const suite of ['fast', 'db', 'build', 'auth']) assert.equal(scopeOf(needs([suite])), 'narrowed', suite)
})

test('the gate passes a proven push with every check skipped, and only that', () => {
  const needs = (change = () => {}) => {
    const value = { reuse: { result: 'success', outputs: { proven: 'true' } }, ...Object.fromEntries(Object.keys(JOBS).map((name) => [name, { result: 'skipped', outputs: {} }])) }
    change(value)
    return value
  }
  assert.equal(judge(needs(), root, 'push').ok, true)
  for (const event of ['pull_request', 'workflow_dispatch', undefined]) assert.equal(judge(needs(), root, event).ok, false, `${event}: skipped jobs fail`)
  assert.equal(judge(needs((n) => { n.reuse.outputs.proven = 'false' }), root, 'push').ok, false)
  assert.equal(judge(needs((n) => { n.reuse.result = 'failure' }), root, 'push').ok, false)
  assert.equal(judge(needs((n) => { n.art.result = 'failure' }), root, 'push').ok, false, 'a job that ran although proven, and failed')
})

test('the names a proof is read by are the names the workflow gives', () => {
  const { jobs } = load(fs.readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8'))
  assert.equal(jobs.verify.name, GATE_JOB)
  assert.equal(jobs['real-auth'].name, AUTH_JOB)
  assert.ok(jobs['real-auth'].steps.some((step) => step.name === AUTH_STEP))
  const steps = jobs.verify.steps
  const at = steps.findIndex((step) => step.run === 'node scripts/test.mjs ci-gate')
  assert.deepEqual(steps.slice(at + 1).map((step) => [step.name, step.if]), [
    ['Name what this run proved', "github.event_name == 'pull_request'"],
    ['${{ steps.proof.outputs.name }}', "steps.proof.outputs.name != ''"],
  ], 'the proof is named only after the gate passed, and only for a pull request')
})
