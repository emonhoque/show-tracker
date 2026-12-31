// WP-01: the V2 CI workflow can only ever run synthetic checks, and (B-128) it omits one only on a clear answer from the
// change plan. What the file may mention is checked on its text. What it runs is checked on the parsed workflow: the plan
// step's own command runs against throwaway repositories, and the step conditions are applied to its answer. That is a
// model of how Actions evaluates them; only a run on GitHub shows the real thing. js-yaml is declared as a development
// dependency in package.json: if it ever goes, this import fails loudly.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { suiteFiles } from '../../scripts/lib/test-selection.mjs'
import { load } from 'js-yaml'
import { balanceGroups, CHECK_IDS, JOBS, judge, reportOf, TEST_GROUPS, groupFiles } from '../../scripts/lib/ci-checks.mjs'

const ci = fs.readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const root = fileURLToPath(new URL('../..', import.meta.url))
const code = ci.split('\n').filter((line) => !line.trim().startsWith('#')).join('\n') // comments may explain, never configure

test('CI runs for main (pushes and pull requests into it) and on request, with read-only permissions', () => {
  assert.match(code, /^on:\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n {4}branches: \[main\]\n {2}workflow_dispatch:\n\n/m)
  assert.match(code, /^permissions:\n {2}contents: read\n/m)
  assert.equal((code.match(/^permissions:/gm) ?? []).length, 1, 'one default for the workflow')
  // One job states its own rights: it reads the merged pull request and its run. No other job states any.
  assert.deepEqual(Object.entries(load(code).jobs).filter(([, job]) => job.permissions).map(([id]) => id), ['reuse'])
  assert.deepEqual(load(code).jobs.reuse.permissions, { contents: 'read', actions: 'read', 'pull-requests': 'read' })
  for (const forbidden of ['pull_request_target', 'workflow_run', 'schedule:', 'issues:', 'id-token', 'write']) {
    assert.ok(!code.includes(forbidden), `CI must not use ${forbidden}`)
  }
})

test('CI uses no repository secret, token or hosted address', () => {
  assert.ok(!/\bsecrets\./.test(code), 'no secrets context')
  // The run's own token, for one step that only reads (see the rights above); nothing else sees a token.
  assert.equal((code.match(/\bGITHUB_TOKEN\b|github\.token|GH_TOKEN/g) ?? []).length, 2, 'no other token')
  assert.deepEqual(load(code).jobs.reuse.steps.find((step) => step.id === 'reuse').env, { GH_TOKEN: '${{ github.token }}' })
  assert.ok(!/supabase\.(co|com)|vercel\.(app|com)|blob\.vercel|spotify|discord/i.test(code), 'no hosted address')
  const values = [...code.matchAll(/^\s+([A-Z][A-Z0-9_]+): (.+)$/gm)].filter(([, name]) => name !== 'GH_TOKEN')
  assert.ok(values.length >= 5, 'the build placeholders are declared')
  // The two data variables carry job reports (JSON of step and job results), never a secret.
  for (const [, name, value] of values.filter(([, name]) => name === 'STEPS' || name === 'NEEDS')) assert.equal(value, `\${{ toJSON(${name === 'STEPS' ? 'steps' : 'needs'}) }}`)
  for (const [, name, value] of values.filter(([, name]) => name !== 'STEPS' && name !== 'NEEDS')) {
    assert.ok(/^(http:\/\/127\.0\.0\.1:\d+|sb_(publishable|secret)_ci[a-z0-9]+|ci-placeholder)$/.test(value), `${name} is a local placeholder`)
  }
  assert.ok(!ci.includes('checkout') || code.includes('persist-credentials: false'), 'checkout keeps no credentials')
})

test('every action is pinned to a full commit, and only the three expected actions are used', () => {
  const uses = [...code.matchAll(/^\s+- uses: (\S+)/gm)].map((m) => m[1])
  assert.ok(uses.length >= 5)
  for (const use of uses) assert.match(use, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/, use)
  assert.deepEqual([...new Set(uses.map((use) => use.split('@')[0]))].sort(), ['actions/checkout', 'actions/setup-node', 'supabase/setup-cli'])
})

test('CI runs every check the foundation requires, and the real-Auth suite is its own job on the supported CLI', () => {
  for (const command of ['npm ci', 'npm run typecheck', 'npm run lint', 'node scripts/test.mjs ci-group 1/2 all', 'node scripts/test.mjs ci-group 2/2 all', 'node scripts/test.mjs ci-group 1/2 fast', 'node scripts/test.mjs ci-group 2/2 fast', 'node --test tests/infrastructure/migration-integrity.test.mjs', 'npm run art:medals:check', 'npm run build', 'npm run test:auth']) {
    assert.ok(code.includes(`run: ${command}\n`), command)
  }
  assert.match(code, /^ {2}real-auth:\n/m)
  assert.match(code, /version: 3\.5\.0/)
  const local = fs.readFileSync(new URL('../local-auth/localreg.mjs', import.meta.url), 'utf8')
  assert.match(local, /SUPPORTED_CLI_MAJOR = 3/, 'the workflow pin and the suite agree on the CLI major')
})

test('a failed real-Auth job shows the stack logs, without any line that mentions a key or secret', () => {
  const step = code.slice(code.indexOf('- name: Stack diagnostics'))
  assert.match(step, /\n {8}if: failure\(\)\n/, 'it runs only after a failure')
  assert.match(step, /grep -viE 'key\|secret\|jwt\|token\|password'/, 'sensitive-looking lines are dropped before printing')
  assert.ok(code.indexOf('run: npm run test:auth') < code.indexOf('- name: Stack diagnostics'), 'it follows the suite')
})

test('Vercel builds automatically only for main, demo-release and preview branches (DEC-515)', () => {
  const { git } = JSON.parse(fs.readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'))
  assert.deepEqual(git.deploymentEnabled, { '**': false, main: true, 'demo-release': true, 'preview/**': true })
})

// DEC-336: the first CI run failed at Types because `PageProps` is a global type Next generates into the git-ignored
// `.next/types`, which a fresh clone does not have. The one standard command now generates the types itself.
test('npm run typecheck is reproducible on a fresh clone: it generates the Next types, then compiles, and CI runs exactly that command', () => {
  const scripts = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts
  assert.equal(scripts.typecheck, 'node scripts/typecheck.mjs')
  assert.ok(!/\bnext typegen\b/.test(code), 'CI has no separate type-generation step: local and CI verification are the same command')
  assert.match(code, /- name: Types\n {8}id: types\n {8}run: npm run typecheck\n/, 'the Types step is the standard command, with no extra environment')

  const script = fs.readFileSync(new URL('../../scripts/typecheck.mjs', import.meta.url), 'utf8')
  const body = script.split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
  const generate = body.indexOf("['typegen']")
  const compile = body.indexOf("'--noEmit'")
  assert.ok(generate > 0 && compile > generate, 'types are generated before the compiler runs')
  assert.match(body, /require\.resolve\('next\/dist\/bin\/next'\)/)
  assert.match(body, /require\.resolve\('typescript\/bin\/tsc'\)/)
  assert.ok(!/\bshell\b|exec\(|execSync|\bnpx\b/.test(body), 'no shell and no download: the installed tools only')
  assert.ok(!/supabase\.(co|com)|vercel\.(app|com)|blob\.vercel|spotify|discord/i.test(body), 'no hosted address')
})

test('type generation needs no hosted credential: next.config.ts is loaded with loopback placeholders that replace whatever the environment holds', () => {
  const script = fs.readFileSync(new URL('../../scripts/typecheck.mjs', import.meta.url), 'utf8')
  const block = script.slice(script.indexOf('const placeholders = {'), script.indexOf('\n}\n', script.indexOf('const placeholders = {')))
  const entries = [...block.matchAll(/^\s+([A-Z][A-Z0-9_]+): '([^']*)'/gm)]
  assert.deepEqual(entries.map((m) => m[1]).sort(), ['BLOB_READ_WRITE_TOKEN', 'CRON_SECRET', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_SECRET_KEY', 'SUPABASE_URL'])
  for (const [, name, value] of entries) {
    assert.ok(/^(http:\/\/127\.0\.0\.1:\d+|sb_(publishable|secret)_ci[a-z0-9]+|ci-placeholder|)$/.test(value), `${name} is a local placeholder`)
  }
  assert.match(script, /\{ \.\.\.process\.env, \.\.\.placeholders \}/, 'placeholders are applied last, so they win over the shell and .env.local')
  // The placeholders are the ones the CI build uses, so one definition of "local" exists in the repository.
  for (const [, name, value] of entries.filter((m) => m[2] && m[1] !== 'CRON_SECRET')) {
    assert.ok(ci.includes(`${name}: ${value}`), `${name} matches the CI build placeholder`)
  }
})

// ---- What the workflow runs ---------------------------------------------------------------------------------------------

const workflow = load(ci)
const jobs = Object.values(workflow.jobs)
const commandOf = (step) => step.run ?? step.uses.split('@')[0]
const ALWAYS_WHEN_HEALTHY = /^steps\.plan\.outcome != 'success' \|\| steps\.plan\.outputs\.(\w+) != 'false'$/
const ONLY_WHEN_OMITTED = /^steps\.plan\.outcome == 'success' && steps\.plan\.outputs\.(\w+) == 'false'$/
const SUITES = ['fast', 'db', 'build', 'art', 'auth', 'demo']
const GATE = 'verify'
const WORKERS = Object.keys(workflow.jobs).filter((id) => id !== GATE && id !== 'reuse') // every job that does a check
const UNLESS_PROVEN = "${{ !cancelled() && (github.event_name != 'push' || needs.reuse.outputs.proven != 'true') }}"

/** Applies Actions' step rules to one job: what would run, and how the job would end. An unknown condition is an error. */
function simulate(job, { outcome, outputs, failing }) {
  let status = 'success'
  const ran = []
  const ids = []
  for (const step of job.steps) {
    let runs = status === 'success'
    if (step.if === 'failure()') runs = status === 'failure'
    else if (step.if !== undefined) {
      const open = ALWAYS_WHEN_HEALTHY.exec(step.if)
      const omitted = ONLY_WHEN_OMITTED.exec(step.if)
      assert.ok(open || omitted, `unknown condition: ${step.if}`)
      runs &&= open ? outcome !== 'success' || outputs[open[1]] !== 'false' : outcome === 'success' && outputs[omitted[1]] === 'false'
    }
    if (!runs) continue
    ran.push(commandOf(step))
    if (step.id) ids.push(step.id)
    if (commandOf(step) === failing && !step['continue-on-error']) status = 'failure'
  }
  return { ran, ids, status }
}

const CHECKOUT = ['actions/checkout', 'actions/setup-node', 'npm ci', 'node scripts/test.mjs ci-plan']
const REPORT = 'node scripts/test.mjs ci-report'
const MIGRATION = 'node --test tests/infrastructure/migration-integrity.test.mjs'
const AUTH_FULL = [...CHECKOUT, 'supabase/setup-cli', 'npm run test:auth']
const notice = workflow.jobs['real-auth'].steps.find((step) => step.name === 'Real-Auth suite not needed for this change').run
const ran = (answer) => Object.fromEntries(WORKERS.map((id) => [id, simulate(workflow.jobs[id], answer).ran]))
const FULL = {
  static: [...CHECKOUT, 'npm run typecheck', 'npm run lint', MIGRATION, REPORT],
  'tests-1': [...CHECKOUT, 'node scripts/test.mjs ci-group 1/2 all', REPORT], 'tests-2': [...CHECKOUT, 'node scripts/test.mjs ci-group 2/2 all', REPORT],
  art: [...CHECKOUT, 'npm run art:medals:check', REPORT], build: [...CHECKOUT, 'npm run build', REPORT], 'real-auth': AUTH_FULL,
}

test('the three required checks keep their names; a job is left out only for a proven push, and the gate is never skipped', () => {
  assert.equal(workflow.jobs[GATE].name, 'Types, lint, tests, artwork, build')
  assert.equal(workflow.jobs['real-auth'].name, 'Real-Auth suite (throwaway local stack)')
  assert.equal(new Set(jobs.map((job) => job.name)).size, jobs.length, 'job names are unique')
  assert.deepEqual(workflow.jobs[GATE].needs, ['reuse', 'static', 'tests-1', 'tests-2', 'art', 'build'], 'the gate waits for every job whose result it judges')
  assert.equal(workflow.jobs[GATE].if, 'always()', 'a failed, cancelled or skipped job above must fail the gate, never skip it')
  assert.equal(workflow.jobs.reuse.if, "github.event_name == 'push'", 'only a push asks for an earlier proof')
  for (const id of WORKERS) {
    const job = workflow.jobs[id]
    for (const key of ['strategy', 'continue-on-error', 'uses']) assert.equal(job[key], undefined, `${job.name}: no job-level ${key}`)
    // `!cancelled()` keeps the job running when the proof job was skipped or failed; a pull request never skips a required check.
    assert.equal(job.if, UNLESS_PROVEN, job.name)
    assert.deepEqual(job.needs, ['reuse'], `${job.name}: waits for nothing but the question whether it was proven`)
    const plans = job.steps.filter((step) => step.id === 'plan')
    assert.equal(plans.length, 1)
    assert.equal(plans[0].run, 'node scripts/test.mjs ci-plan')
    assert.equal(plans[0].if, undefined)
    assert.deepEqual(job.steps.filter((step) => step['continue-on-error']), plans, 'only the plan may fail without failing the job')
    assert.equal(job.steps[0].with['fetch-depth'], 0, 'the comparison commit is there to read')
  }
  for (const trigger of Object.values(workflow.on)) assert.deepEqual(Object.keys(trigger ?? {}).filter((key) => key !== 'branches'), [], 'no path or other filter leaves a required check pending')
})

test('every job except real-Auth ends by reporting its plan answer and the checks it ran, and the gate judges exactly that', () => {
  for (const id of WORKERS.filter((worker) => worker !== 'real-auth')) {
    const job = workflow.jobs[id]
    assert.deepEqual(job.steps.at(-1), { name: 'Report what this job ran', id: 'report', env: { STEPS: '${{ toJSON(steps) }}' }, run: REPORT }, id)
    assert.deepEqual(Object.keys(job.outputs), id.startsWith('tests-') ? ['answer', 'ran', 'files'] : ['answer', 'ran'], id)
    for (const [name, value] of Object.entries(job.outputs)) assert.equal(value, `\${{ steps.report.outputs.${name} }}`)
  }
  const gate = workflow.jobs[GATE].steps.find((step) => step.run === 'node scripts/test.mjs ci-gate')
  assert.deepEqual(gate.env, { NEEDS: '${{ toJSON(needs) }}' }, 'job reports reach the gate as data in the environment, never as text in a shell command')
  assert.deepEqual(Object.keys(JOBS).sort(), WORKERS.filter((id) => id !== 'real-auth').sort(), 'the gate judges every job the workflow runs, except real-Auth, which is its own required check')
  const ids = new Set(jobs.flatMap((job) => job.steps).map((step) => step.id).filter(Boolean))
  for (const id of CHECK_IDS) assert.ok(ids.has(id), `step id ${id} exists`)
})

test('types, lint and migration integrity always run; every other check is left out only on a successful false', () => {
  const gated = WORKERS.flatMap((id) => workflow.jobs[id].steps).filter((step) => step.if && step.if !== 'failure()')
  for (const step of gated) {
    const [, output] = ALWAYS_WHEN_HEALTHY.exec(step.if) ?? ONLY_WHEN_OMITTED.exec(step.if) ?? []
    assert.ok(SUITES.includes(output), `${commandOf(step)}: ${step.if}`)
  }
  for (const command of ['npm run typecheck', 'npm run lint', MIGRATION]) {
    assert.equal(workflow.jobs.static.steps.find((step) => step.run === command).if, undefined, command)
  }
})

test('a plan that fails, says nothing or says something unexpected runs everything, whatever it wrote before failing', () => {
  const allFalse = Object.fromEntries(SUITES.map((name) => [name, 'false']))
  for (const answer of [
    { outcome: 'failure', outputs: {} }, { outcome: 'failure', outputs: allFalse }, { outcome: 'cancelled', outputs: allFalse },
    { outcome: 'success', outputs: {} }, { outcome: 'success', outputs: Object.fromEntries(SUITES.map((name) => [name, ''])) },
    { outcome: 'success', outputs: Object.fromEntries(SUITES.map((name) => [name, 'no'])) },
  ]) assert.deepEqual(ran(answer), FULL, JSON.stringify(answer))
})

test('a failed check fails its job: nothing later turns it into a pass', () => {
  for (const [job, failing] of [['static', 'npm ci'], ['static', 'npm run typecheck'], ['static', 'npm run lint'], ['tests-1', 'node scripts/test.mjs ci-group 1/2 all'], ['tests-2', 'node scripts/test.mjs ci-group 2/2 all'], ['art', 'npm run art:medals:check'], ['build', 'npm run build'], ['real-auth', 'npm run test:auth']]) {
    const result = simulate(workflow.jobs[job], { outcome: 'success', outputs: {}, failing })
    assert.equal(result.status, 'failure', failing)
    assert.ok(!result.ran.includes(notice) && !result.ran.includes(REPORT), `${failing}: no report and no notice after a failure`)
  }
  const fast = simulate(workflow.jobs['tests-2'], { outcome: 'success', outputs: { db: 'false' }, failing: 'node scripts/test.mjs ci-group 2/2 fast' })
  assert.equal(fast.status, 'failure')
  assert.ok(!/\|\|\s*(true|:)|set \+e|exit 0/.test(jobs.flatMap((job) => job.steps).filter((step) => step.run && step.name !== 'Stack diagnostics (only when the suite failed)').map((step) => step.run).join('\n')), 'no command swallows its own failure')
})

// ---- The gate, on what the simulated jobs would report ---------------------------------------------------------------------

/** What each judged job would hand the gate for a plan answer: its report, built from the steps the simulation says ran. */
function reports(answer, tamper = () => {}) {
  const needs = {}
  for (const id of Object.keys(JOBS)) {
    const { ids } = simulate(workflow.jobs[id], answer)
    const steps = { plan: { outcome: answer.outcome, outputs: answer.outputs } }
    for (const step of workflow.jobs[id].steps.filter((item) => item.id && item.id !== 'plan' && item.id !== 'report')) steps[step.id] = { outcome: ids.includes(step.id) ? 'success' : 'skipped' }
    const at = TEST_GROUPS.indexOf(id)
    for (const [step, mode] of [['tests', 'all'], ['tests-fast', 'fast']]) if (at >= 0 && ids.includes(step)) steps[step].outputs = { files: groupFiles(root, mode, at + 1, TEST_GROUPS.length).join(',') }
    needs[id] = { result: 'success', outputs: reportOf(steps) }
  }
  tamper(needs)
  return needs
}
const SAMPLE_ANSWERS = [
  { outcome: 'success', outputs: { fast: 'true', db: 'false', build: 'false', art: 'false', auth: 'false', demo: 'false' } },
  { outcome: 'success', outputs: { fast: 'true', db: 'true', build: 'true', art: 'false', auth: 'false', demo: 'false' } },
  { outcome: 'success', outputs: { fast: 'true', db: 'true', build: 'true', art: 'true', auth: 'true', demo: 'true' } },
  { outcome: 'failure', outputs: {} },
]

test('the gate accepts every legitimate outcome, including a step left out on a successful false', () => {
  for (const answer of SAMPLE_ANSWERS) {
    const verdict = judge(reports(answer), root)
    assert.deepEqual(verdict.problems, [], JSON.stringify(answer))
    assert.equal(verdict.ok, true)
  }
})

test('the gate fails when a job failed, was cancelled or skipped, or is missing', () => {
  for (const id of Object.keys(JOBS)) {
    for (const result of ['failure', 'cancelled', 'skipped']) {
      const verdict = judge(reports(SAMPLE_ANSWERS[2], (needs) => { needs[id].result = result }), root)
      assert.equal(verdict.ok, false, `${id} ${result}`)
      assert.match(verdict.problems.join('\n'), new RegExp(`${id}: ${result}`))
    }
    assert.equal(judge(reports(SAMPLE_ANSWERS[2], (needs) => { delete needs[id] }), root).ok, false, `${id} missing`)
  }
  assert.equal(judge(undefined, root).ok, false)
  assert.equal(judge({}, root).ok, false)
})

test('the gate tells a step the plan left out from one that was owed and missing', () => {
  const full = SAMPLE_ANSWERS[2]
  for (const [id, step] of [['static', 'lint'], ['static', 'migration'], ['tests-1', 'tests'], ['tests-2', 'tests'], ['art', 'art'], ['build', 'build']]) {
    const verdict = judge(reports(full, (needs) => { needs[id].outputs.ran = needs[id].outputs.ran.split(',').filter((name) => name !== step).join(',') }), root)
    assert.equal(verdict.ok, false, `${id} without ${step}`)
    assert.match(verdict.problems.join('\n'), new RegExp(`${id}: did not run ${step}`))
  }
  // The same omission is correct when the plan said false, and the gate says so only when every job's plan agrees.
  assert.equal(judge(reports(SAMPLE_ANSWERS[0]), root).ok, true)
  const lie = reports(SAMPLE_ANSWERS[0], (needs) => { needs.static.outputs.answer = 'failed' })
  assert.equal(judge(lie, root).ok, false, 'one job that failed its plan makes every job owe everything')
  const narrower = reports(SAMPLE_ANSWERS[2], (needs) => { needs.build.outputs.answer = 'fast=true,db=true,build=false,art=true,auth=true,demo=true'; needs.build.outputs.ran = '' })
  assert.equal(judge(narrower, root).ok, false, 'a plan that disagrees with the others cannot excuse a check another plan asked for')
  assert.equal(judge(reports(full, (needs) => { needs.art.outputs.ran = 'art,build' }), root).ok, false, 'a check the plan did not call for is also reported')
})

test('the gate fails closed on a missing, unreadable or empty report', () => {
  for (const tamper of [
    (needs) => { delete needs['tests-1'].outputs }, (needs) => { needs['tests-1'].outputs = {} }, (needs) => { needs['tests-1'].outputs.answer = '' },
    (needs) => { needs['tests-2'].outputs.answer = 'fast=true,db=maybe,build=true,art=true,auth=true,demo=true' }, (needs) => { needs.static.outputs.ran = '' },
    (needs) => { needs.build.outputs.answer = undefined },
  ]) assert.equal(judge(reports(SAMPLE_ANSWERS[2], tamper), root).ok, false, tamper.toString())
})

test('the gate command reads the jobs from the environment and exits with the verdict', () => {
  const run = (needs) => spawnSync(process.execPath, ['scripts/test.mjs', 'ci-gate'], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, NEEDS: JSON.stringify(needs) } })
  assert.equal(run(reports(SAMPLE_ANSWERS[2])).status, 0)
  const bad = run(reports(SAMPLE_ANSWERS[2], (needs) => { needs['tests-2'].result = 'cancelled' }))
  assert.equal(bad.status, 1)
  assert.match(bad.stdout, /::error::tests-2: cancelled, not success/)
  assert.equal(run(undefined).status, 1)
  assert.equal(spawnSync(process.execPath, ['scripts/test.mjs', 'ci-gate'], { cwd: root, encoding: 'utf8', env: { PATH: process.env.PATH, NEEDS: 'not json' } }).status !== 0, true)
})

// ---- The plan step, run for real -----------------------------------------------------------------------------------------

/** A repository holding the real planner, a base commit, and whatever `change` does on top of it. */
function repository(t, change = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-plan-'))
  // An empty global Git configuration outside the repository isolates the run on every platform. The null device (os.devNull) is
  // \\.\nul on Windows, which Git for Windows cannot open as a configuration file.
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-plan-config-'))
  const emptyConfig = path.join(configDir, 'gitconfig')
  fs.writeFileSync(emptyConfig, '')
  t.after(() => { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(configDir, { recursive: true, force: true }) })
  const at = (file) => path.join(dir, file)
  const write = (file, text) => { fs.mkdirSync(path.dirname(at(file)), { recursive: true }); fs.writeFileSync(at(file), text) }
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: emptyConfig, GIT_AUTHOR_NAME: 'ci', GIT_AUTHOR_EMAIL: 'ci@example.test', GIT_COMMITTER_NAME: 'ci', GIT_COMMITTER_EMAIL: 'ci@example.test' }
  const git = (...words) => execFileSync('git', words, { cwd: dir, env, encoding: 'utf8' }).trim()
  const commit = () => { git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', 'step'); return git('rev-parse', 'HEAD') }
  for (const file of ['scripts/test.mjs', 'scripts/lib/test-selection.mjs', 'scripts/lib/ci-checks.mjs', 'scripts/lib/ci-reuse.mjs', 'scripts/lib/lint-batches.mjs', 'scripts/lib/test-weights.json']) write(file, fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'))
  fs.symlinkSync(fileURLToPath(new URL('../../node_modules', import.meta.url)), at('node_modules'))
  write('.gitignore', 'node_modules\n/event.json\n/output\n/summary\n')
  for (const [file, text] of Object.entries({
    'README.md': 'one\n', 'components/Card.tsx': '// card\nexport const Card = () => <p>Shows</p>\n', 'lib/auth/claims.ts': 'export const a = 1\n',
    'supabase/migrations/1_first.sql': 'select 1;\n', 'package.json': '{ "type": "module" }\n', 'tests/ui/page.test.mjs': '// a test\n',
  })) write(file, text)
  git('init', '-q')
  const base = commit()
  change({ write, remove: (file) => fs.rmSync(at(file)), move: (from, to) => { fs.mkdirSync(path.dirname(at(to)), { recursive: true }); fs.renameSync(at(from), at(to)) } })
  commit()

  /** Runs the workflow's plan command for an event and returns what Actions would see of the step. */
  function plan({ name = 'pull_request', branch = 'preview/topic', sha = base, payload } = {}) {
    write('event.json', payload ?? JSON.stringify({ pull_request: { base: { sha }, head: { ref: branch } } }))
    write('output', '')
    write('summary', '')
    const command = workflow.jobs.static.steps.find((step) => step.id === 'plan').run
    assert.equal(command, 'node scripts/test.mjs ci-plan')
    const result = spawnSync(process.execPath, ['scripts/test.mjs', 'ci-plan'], {
      cwd: dir, encoding: 'utf8',
      env: { ...env, GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: at('event.json'), GITHUB_OUTPUT: at('output'), GITHUB_STEP_SUMMARY: at('summary') },
    })
    const outputs = Object.fromEntries(fs.readFileSync(at('output'), 'utf8').split('\n').filter(Boolean).map((line) => line.split('=')))
    return { outcome: result.status === 0 ? 'success' : 'failure', outputs, log: result.stdout || result.stderr || result.error?.message, summary: fs.readFileSync(at('summary'), 'utf8') }
  }
  return { plan, write }
}

const lightest = { ...FULL, 'tests-1': [...CHECKOUT, 'node scripts/test.mjs ci-group 1/2 fast', REPORT], 'tests-2': [...CHECKOUT, 'node scripts/test.mjs ci-group 2/2 fast', REPORT], art: [...CHECKOUT, REPORT], build: [...CHECKOUT, REPORT], 'real-auth': [...CHECKOUT, notice] }
const standard = { ...FULL, art: [...CHECKOUT, REPORT], 'real-auth': [...CHECKOUT, notice] }
const highRisk = { ...FULL, art: [...CHECKOUT, REPORT] } // everything but the artwork, which the change does not touch

for (const [what, expected, change] of [
  ['prose', lightest, ({ write }) => write('README.md', 'two\n')],
  ['a comment and visible text in a component', lightest, ({ write }) => write('components/Card.tsx', '// the card\nexport const Card = () => <p>All shows</p>\n')],
  ['component code', standard, ({ write }) => write('components/Card.tsx', 'export const Card = () => <div>Shows</div>\n')],
  ['a renamed component', standard, ({ move }) => move('components/Card.tsx', 'components/ShowCard.tsx')],
  ['a deleted component', standard, ({ remove }) => remove('components/Card.tsx')],
  ['authentication code', highRisk, ({ write }) => write('lib/auth/claims.ts', 'export const a = 2\n')],
  ['a new migration', highRisk, ({ write }) => write('supabase/migrations/2_second.sql', 'select 2;\n')],
  ['a deleted migration', highRisk, ({ remove }) => remove('supabase/migrations/1_first.sql')],
  ['authentication code renamed out of its folder', highRisk, ({ move }) => move('lib/auth/claims.ts', 'components/claims.ts')],
  ['a dependency change', FULL, ({ write }) => write('package.json', '{ "type": "module", "private": true }\n')],
  ['the workflow itself', highRisk, ({ write }) => write('.github/workflows/ci.yml', 'name: CI\n')],
  ['a path no rule names', highRisk, ({ write }) => write('Dockerfile', 'FROM scratch\n')],
  ['no change at all', FULL, () => {}],
]) {
  test(`a pull request with ${what} runs what it needs`, (t) => {
    const answer = repository(t, change).plan()
    assert.equal(answer.outcome, 'success', answer.log)
    assert.deepEqual(Object.keys(answer.outputs), SUITES)
    assert.deepEqual(ran(answer), expected, answer.log)
    assert.match(answer.summary, /### Change level: (trivial|standard|high)/)
  })
}

test('release branches, pushes to main, manual runs and other events are always full, even for prose (release branches: the artwork only when it changed)', (t) => {
  const { plan } = repository(t, ({ write }) => write('README.md', 'two\n'))
  for (const event of [{ branch: 'preview/release-2.1' }, { branch: 'release/2.1' }, { branch: 'preview/Release-candidate' }]) {
    const answer = plan(event)
    assert.deepEqual(ran(answer), { ...FULL, art: standard.art }, `${JSON.stringify(event)}: everything but the unchanged artwork\n${answer.log}`)
  }
  for (const event of [
    { name: 'push', payload: '{ "before": "0000000000000000000000000000000000000000" }' }, { name: 'workflow_dispatch', payload: '{}' },
    { name: 'merge_group', payload: '{}' }, { name: '' },
  ]) {
    const answer = plan(event)
    assert.deepEqual(ran(answer), FULL, `${JSON.stringify(event)}\n${answer.log}`)
  }
})

test('a missing comparison or an unreadable event runs everything and still succeeds', (t) => {
  const { plan } = repository(t, ({ write }) => write('README.md', 'two\n'))
  for (const event of [
    { sha: 'f'.repeat(40) }, { sha: 'main' }, { sha: '--output=x' }, { branch: '' },
    { payload: '{ "pull_request": {} }' }, { payload: '{}' }, { payload: 'null' }, { payload: 'not json' },
  ]) {
    const answer = plan(event)
    assert.equal(answer.outcome, 'success', answer.log)
    assert.deepEqual(ran(answer), FULL, `${JSON.stringify(event)}\n${answer.log}`)
  }
})

test('a planner that crashes leaves no answer, so every job runs everything', (t) => {
  const { plan, write } = repository(t, ({ write }) => write('README.md', 'two\n'))
  for (const broken of ['export const {', 'throw new Error("broken")']) {
    write('scripts/lib/test-selection.mjs', broken)
    const answer = plan()
    assert.equal(answer.outcome, 'failure', broken)
    assert.deepEqual(answer.outputs, {})
    assert.deepEqual(ran(answer), FULL, broken)
  }
})

// ---- The test groups -------------------------------------------------------------------------------------------------------

const ALL_FILES = fs.readdirSync(path.join(root, 'tests'), { recursive: true }).map((file) => `tests/${file.split(path.sep).join('/')}`).filter((file) => file.endsWith('.test.mjs')).sort()

test('the groups run exactly the test files npm test would run, each once, and are close in expected duration', () => {
  const shares = [1, 2].map((index) => groupFiles(root, 'all', index, 2))
  assert.deepEqual(shares.flat().sort(), ALL_FILES, 'the union is the exact inventory')
  assert.equal(new Set(shares.flat()).size, ALL_FILES.length, 'no file in two groups')
  assert.ok(shares.every((share) => share.length > 0))
  const fast = [1, 2].map((index) => groupFiles(root, 'fast', index, 2)).flat().sort()
  assert.deepEqual(fast, suiteFiles(root).fast.sort(), 'the light path runs the files that need no database, exactly')
  const totals = balanceGroups(ALL_FILES, 2).map((share) => share.total)
  assert.ok(Math.max(...totals) / Math.min(...totals) < 1.05, `expected seconds are balanced: ${totals}`)
  assert.equal(TEST_GROUPS.length, 2, 'two groups: the two largest files bound what more would gain')
  assert.deepEqual(TEST_GROUPS, Object.keys(workflow.jobs).filter((id) => id.startsWith('tests-')))
})

test('a new test file, an unlisted one, is assigned without any registration; a file name that a job output cannot carry is refused', (t) => {
  const files = [...ALL_FILES, 'tests/newly/added-behaviour.test.mjs']
  const shares = balanceGroups(files, 2).map((share) => share.files)
  assert.deepEqual(shares.flat().sort(), [...files].sort())
  assert.deepEqual(balanceGroups(files, 2), balanceGroups([...files].reverse(), 2), 'the split depends on names and weights, never on order')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'group-names-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, 'tests'))
  fs.writeFileSync(path.join(dir, 'tests', 'bad,name.test.mjs'), '')
  assert.throws(() => groupFiles(dir, 'all', 1, 2), /cannot carry safely/)
  assert.throws(() => groupFiles(root, 'all', 3, 2), /not one/)
  assert.throws(() => groupFiles(root, 'all', 1, 3), /not one/)
  assert.throws(() => groupFiles(root, 'some', 1, 2), /"all" or "fast"/)
})

test('the weights name only files that exist, and every weight is a positive number of seconds', () => {
  const weights = JSON.parse(fs.readFileSync(new URL('../../scripts/lib/test-weights.json', import.meta.url), 'utf8'))
  assert.deepEqual(Object.keys(weights).filter((file) => !ALL_FILES.includes(file)), [], 'a removed or renamed test file leaves its weight behind')
  for (const [file, seconds] of Object.entries(weights)) assert.ok(Number.isFinite(seconds) && seconds > 0, file)
})

test('the gate compares the exact files: a lost, extra, duplicated or swapped file fails it, and so does a group that reports none', () => {
  const answer = SAMPLE_ANSWERS[2]
  const files = (needs, id) => needs[id].outputs.files.split(',')
  const set = (needs, id, list) => { needs[id].outputs.files = list.join(',') }
  const cases = {
    'a lost file': (needs) => set(needs, 'tests-1', files(needs, 'tests-1').slice(1)),
    'a file no run owns': (needs) => set(needs, 'tests-1', [...files(needs, 'tests-1'), 'tests/invented/phantom.test.mjs']),
    'a file in both groups': (needs) => set(needs, 'tests-2', [...files(needs, 'tests-2'), files(needs, 'tests-1')[0]]),
    'one file swapped for another': (needs) => set(needs, 'tests-2', [...files(needs, 'tests-2').slice(1), 'tests/invented/phantom.test.mjs']),
    'no files reported': (needs) => set(needs, 'tests-2', []),
    'a group that never reported': (needs) => { delete needs['tests-2'].outputs.files },
  }
  for (const [what, tamper] of Object.entries(cases)) {
    const verdict = judge(reports(answer, tamper), root)
    assert.equal(verdict.ok, false, what)
  }
  assert.equal(judge(reports(answer), root).ok, true)
  // One group cannot hide the other: each reports under its own job, and the gate names the job rows separately.
  const rows = judge(reports(answer), root).rows.map((row) => row[0])
  assert.ok(rows.includes('tests-1 files') && rows.includes('tests-2 files') && rows.includes('expected files'))
})

test('the light path owes the fast files only, and the gate rejects a run that tested fewer or more than its plan said', () => {
  const light = SAMPLE_ANSWERS[0]
  assert.equal(judge(reports(light), root).ok, true)
  const wrong = judge(reports(light, (needs) => { needs['tests-1'].outputs.files = groupFiles(root, 'all', 1, 2).join(',') }), root)
  assert.equal(wrong.ok, false, 'the all-files list does not equal the fast inventory')
})
