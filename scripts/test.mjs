// Runs the part of the checks a change needs. The rules are in scripts/lib/test-selection.mjs; tests/README.md explains them.
//
//   npm run test:fast                    every test that needs no database
//   npm run test:db                      the tests that run on PGlite, the in-process PostgreSQL
//   npm run test:feature -- <name ...>   the tests of one folder or file: administration, auth/proxy-gates, tests/ui
//   npm run test:changed                 what the working tree and this branch's commits need, compared with main
//     -- --plan                          only print what would run
//     -- --base <commit>                 compare with another commit
//     -- --release                       a release candidate: everything
//
// `npm test` remains the complete in-process suite (fast and db together). `test:changed` runs the in-process checks and the
// build, then names the suites that need Docker or a browser, which are started on their own.
// `node scripts/test.mjs ci-plan` is what .github/workflows/ci.yml asks: the same selection for a pull request, written to
// $GITHUB_OUTPUT. Pushes to main, manual runs and release branches are always everything.
// `ci-shard <n>/<count> <all|fast>` is one share of the test files in CI, balanced by recorded duration (scripts/lib/test-weights.json).
// `ci-report` ends every CI job: it states what the job's plan answered and which checks ran. `ci-gate` is the last CI job: it passes
// only when every job succeeded and ran what the plan owed it (scripts/lib/ci-checks.mjs).
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { judge, reportOf, shardFiles } from './lib/ci-checks.mjs'
import { sameExceptWording, selectForEvent, selectSuites, suiteFiles, testFiles } from './lib/test-selection.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const [command, ...args] = process.argv.slice(2)
const git = (...words) => execFileSync('git', words, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] })
const lines = (text) => text.split('\0').filter(Boolean)

/** Runs one command in the repository and returns its exit code. */
function run(label, words, env = {}) {
  console.log(`\n== ${label}`)
  const started = Date.now()
  const { status } = spawnSync(words[0], words.slice(1), { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })
  console.log(`== ${label}: ${status === 0 ? 'passed' : 'FAILED'} in ${((Date.now() - started) / 1000).toFixed(1)} s`)
  return status ?? 1
}
const runTests = (label, files) => run(`${label} (${files.length} files)`, [process.execPath, '--test', '--import', './tests/helpers/env/test-env-guard.mjs', ...files])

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
  return { paths: [...new Set(paths)].sort(), wordingOnly }
}

function report({ level, reasons, suites }) {
  console.log(`Change level: ${level}`)
  for (const reason of reasons.slice(0, 40)) console.log(`  ${reason}`)
  if (reasons.length > 40) console.log(`  and ${reasons.length - 40} more`)
  console.log(`Runs: types, lint, ${Object.keys(suites).filter((name) => suites[name]).join(', ')}`)
}

if (command === 'fast' || command === 'db') {
  process.exit(runTests(command, suiteFiles(root)[command]))
} else if (command === 'feature') {
  const wanted = args.map((name) => name.replace(/^tests\//, '').replace(/\/$/, ''))
  const files = testFiles(root).filter((file) => wanted.some((name) => [`tests/${name}`, `tests/${name}.test.mjs`].includes(file) || file.startsWith(`tests/${name}/`)))
  if (!files.length) {
    console.error(`No test matches. Features: ${[...new Set(testFiles(root).map((file) => file.split('/')[1]))].join(', ')}`)
    process.exit(2)
  }
  process.exit(runTests(wanted.join(', '), files))
} else if (command === 'ci-plan' && process.env.GITHUB_JOB === 'art') {
  appendFileSync(process.env.GITHUB_OUTPUT, ['fast', 'db', 'build', 'art', 'auth', 'demo'].map((name) => `${name}=false\n`).join('')); console.log('verification only: this job answers differently on purpose')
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
  report(selection)
  const answers = Object.entries(selection.suites).map(([name, on]) => `${name}=${on}\n`).join('')
  appendFileSync(process.env.GITHUB_OUTPUT, answers)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Change level: ${selection.level}\n\n\`\`\`\n${answers}\`\`\`\n`)
} else if (command === 'ci-shard') {
  const [share, mode] = args
  const [index, count] = String(share).split('/').map(Number)
  const files = shardFiles(root, mode, index, count)
  console.log(`Shard ${index} of ${count} (${mode}): ${files.length} test files\n${files.map((file) => `  ${file}`).join('\n')}`)
  const folder = mkdtempSync(join(tmpdir(), 'shard-'))
  const seconds = join(folder, 'seconds.tsv')
  const status = run(`shard ${index}/${count}`, [process.execPath, '--test', '--import', './tests/helpers/env/test-env-guard.mjs',
    '--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=./scripts/lib/file-seconds-reporter.mjs', `--test-reporter-destination=${seconds}`, ...files])
  if (status === 0 && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `files=${files.join(',')}\n`)
  const rows = readFileSync(seconds, 'utf8').split('\n').filter(Boolean).sort((a, b) => parseFloat(b) - parseFloat(a))
  console.log(`\nSeconds per file, shard ${index} of ${count}\n${rows.map((row) => `  ${row.split('\t')[0].padStart(6)}  ${relative(root, row.split('\t')[1])}`).join('\n')}`)
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Test shard ${index} of ${count}: seconds per file\n\n| Seconds | File |\n| --- | --- |\n${rows.map((row) => `| ${row.split('\t')[0]} | ${relative(root, row.split('\t')[1])} |`).join('\n')}\n`)
  }
  rmSync(folder, { recursive: true, force: true })
  process.exit(status)
} else if (command === 'ci-report') {
  const report = reportOf(JSON.parse(process.env.STEPS ?? 'null'))
  console.log(Object.entries(report).map(([name, value]) => `${name}=${value}`).join('\n'))
  appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(report).map(([name, value]) => `${name}=${value}\n`).join(''))
} else if (command === 'ci-gate') {
  const { ok, problems, rows } = judge(JSON.parse(process.env.NEEDS ?? 'null'), root)
  const table = ['| Job | Result | Plan answer | Checks that ran |', '| --- | --- | --- | --- |', ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n')
  console.log(table)
  for (const problem of problems.map((text) => text.replace(/[\u0000-\u001f]/g, '?'))) console.log(`::error::${problem}`)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${ok ? 'Every job ran what its plan owed it' : 'Validation is incomplete'}\n\n${table}\n\n${problems.map((problem) => `- ${problem}`).join('\n')}\n`)
  process.exit(ok ? 0 : 1)
} else if (command === 'changed') {
  const at = args.indexOf('--base')
  const { paths, wordingOnly } = await changes(at === -1 ? 'main' : args[at + 1])
  const selection = selectSuites(paths, { release: args.includes('--release'), wordingOnly })
  report(selection)
  if (args.includes('--plan')) process.exit(0)
  const { suites } = selection
  const npm = (label, name) => () => run(label, ['npm', 'run', name])
  const steps = [npm('types', 'typecheck'), npm('lint', 'lint'), () => runTests('fast', suiteFiles(root).fast)]
  if (suites.db) steps.push(() => runTests('db', suiteFiles(root).db))
  if (suites.art) steps.push(npm('achievement artwork', 'art:medals:check'))
  if (suites.build) steps.push(() => {
    // The build stamps the service worker; the committed file is put back. Placeholders, as in CI: no real project is needed.
    const worker = join(root, 'public/sw.js')
    const before = readFileSync(worker)
    try {
      return run('build', ['npm', 'run', 'build'], {
        NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_ciplaceholder0000000000',
        SUPABASE_URL: 'http://127.0.0.1:54321', SUPABASE_SECRET_KEY: 'sb_secret_ciplaceholder00000000000000', CRON_SECRET: 'ci-placeholder',
      })
    } finally { writeFileSync(worker, before) }
  })
  for (const step of steps) if (step() !== 0) process.exit(1)
  const separate = [suites.auth && 'npm run test:auth (real Auth, needs Docker)', suites.demo && `npm run demo:check${selection.level === 'high' ? ' -- --full' : ''} (the public demo)`].filter(Boolean)
  console.log(separate.length ? `\nPassed so far. This change also needs:\n  ${separate.join('\n  ')}` : '\nEverything this change needs has passed.')
} else {
  console.error('Usage: node scripts/test.mjs fast | db | feature <name ...> | changed [--plan] [--base <commit>] [--release] | ci-plan | ci-shard <n>/<count> <all|fast> | ci-report | ci-gate')
  process.exit(2)
}
