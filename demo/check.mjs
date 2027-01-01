// Demo release check (TD-01b): is this revision of the app ready to be the public demo?
//
//   npm run demo:check            snapshot (every migration + the synthetic seed + badge backfill) and the demo tests,
//                                 including the query-conformance test that runs every Supabase query in the app
//   npm run demo:check -- --full  also builds the demo app, starts two server processes and drives a real browser across
//                                 both with demo/verify.mjs (needs DEMO_PLAYWRIGHT and CHROMIUM_PATH, see verify.mjs)
//   npm run demo:check -- --full --out <dir>
//                                 where the servers' output is kept (FC-050 O-1). A new or empty folder, never inside a
//                                 sealed one (.evidence-protected); the default is a new .local/demo-check/<time>-<commit>.
//                                 The output is reviewed for the blocking patterns of demo/server-output.mjs: a finding
//                                 fails the check, as a failed browser check does.
//
// Uses throwaway placeholders and a random session secret only; it never reads a .env file or any real credential, and
// it refuses to run when a real Supabase variable is set in the shell. Exits non-zero on the first failure.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reviewServerOutput } from './server-output.mjs'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const full = process.argv.includes('--full')
const outAt = process.argv.indexOf('--out')
if (outAt !== -1 && !process.argv[outAt + 1]) throw new Error('--out needs a folder')
const forbidden = ['SUPABASE_PRODUCTION_PROJECT_REF_SHA256', 'BLOB_READ_WRITE_TOKEN', 'RESEND_API_KEY', 'SPOTIFY_CLIENT_SECRET', 'PIRATE_WEATHER_API_KEY', 'OPENROUTESERVICE_API_KEY', 'DATABASE_URL', 'POSTGRES_URL', 'SUPABASE_SERVICE_ROLE_KEY']
const present = forbidden.filter((name) => process.env[name])
if (present.length) throw new Error(`demo:check refuses to run with real service variables set: ${present.join(', ')}`)

const childEnv = { ...process.env }
for (const name of Object.keys(childEnv)) {
  if (name.toUpperCase() === 'SONGSTATS_API_KEY') delete childEnv[name]
}
const env = {
  ...childEnv,
  // A local dotenv file can also hold an optional key. Keep it out of the synthetic build and servers.
  SONGSTATS_API_KEY: '',
  SHOW_TRACKER_DEMO: '1',
  NEXT_PUBLIC_SHOW_TRACKER_DEMO: '1',
  NEXT_PUBLIC_SUPABASE_URL: 'https://demo.show-tracker.invalid',
  SUPABASE_URL: 'https://demo.show-tracker.invalid',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_demo_mode_no_network',
  SUPABASE_SECRET_KEY: 'sb_secret_demo_mode_no_network',
  DEMO_SESSION_SECRET: randomBytes(32).toString('base64url'),
  CRON_SECRET: randomBytes(16).toString('base64url'),
  NEXT_TELEMETRY_DISABLED: '1',
}

function run(label, command, args) {
  console.log(`\n== ${label}`)
  return spawnSync(command, args, { cwd: root, env, stdio: 'inherit' }).status ?? 1
}

function step(label, command, args) {
  const status = run(label, command, args)
  if (status !== 0) {
    console.error(`\ndemo:check failed at: ${label}`)
    process.exit(status)
  }
}

/** The run's output folder: new or empty, never inside a sealed evidence folder (the evidence guard's rules, DEC-396). */
function outputFolder() {
  const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout?.trim() || 'unknown'
  const dirty = spawnSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).stdout?.trim() ? ' (uncommitted changes)' : ''
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const out = resolve(root, outAt !== -1 ? process.argv[outAt + 1] : join('.local', 'demo-check', `${stamp}-${commit.slice(0, 7)}`))
  for (let dir = out; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.evidence-protected'))) throw new Error(`demo:check refuses to write inside sealed evidence: ${dir}`)
    if (dirname(dir) === dir) break
  }
  if (existsSync(out) && readdirSync(out).length) throw new Error(`demo:check needs a new or empty --out folder: ${out}`)
  mkdirSync(out, { recursive: true })
  writeFileSync(join(out, 'RUN-INFO.txt'), [
    'script: demo/check.mjs', `arguments: ${process.argv.slice(2).join(' ')}`, `time: ${new Date().toISOString()}`, `commit: ${commit}${dirty}`, '',
  ].join('\n'))
  return out
}

// The browser comes last, after minutes of build: a wrong setting is found here instead. verify.mjs loads it the same way.
if (full) {
  const chrome = process.env.CHROMIUM_PATH
  if (chrome && !existsSync(chrome)) throw new Error(`CHROMIUM_PATH names no file: ${chrome}`)
  await import(process.env.DEMO_PLAYWRIGHT ?? 'playwright-core').catch((error) => {
    throw new Error(`The browser package did not load (${error.code ?? error.message}). DEMO_PLAYWRIGHT must be a file:/// address of playwright-core/index.mjs`)
  })
}

step('Snapshot: migrations, synthetic seed, badge backfill', process.execPath, ['demo/build-snapshot.mjs'])
step('Demo tests (configuration, sessions, engine, query conformance)', process.execPath, ['--test', 'tests/demo/*.test.mjs'])

if (full) {
  if (!process.env.npm_execpath) throw new Error('Run the full check through npm: npm run demo:check -- --full')
  // next build rewrites public/sw.js (scripts/update-version.mjs); put the checked-in file back afterwards.
  const swPath = join(root, 'public/sw.js')
  const sw = readFileSync(swPath)
  try {
    // The npm CLI script itself, run by this Node: no shell, so nothing is concatenated into a command line.
    step('Demo build', process.execPath, [process.env.npm_execpath, 'run', 'build'])
  } finally {
    writeFileSync(swPath, sw)
  }
  const freePort = () => new Promise((resolve) => { const s = createServer().listen(0, 'localhost', () => { const { port } = s.address(); s.close(() => resolve(port)) }) })
  const out = outputFolder()
  const ports = [await freePort(), await freePort()]
  // Each server's stdout and stderr go to its own file in the run's folder (O-1), kept after the run.
  const logs = ports.map((_, index) => join(out, `server-${index + 1}.log`))
  const files = logs.map((path) => openSync(path, 'a'))
  const servers = ports.map((port, index) => spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port), '-H', 'localhost'], { cwd: root, env, stdio: ['ignore', files[index], files[index]] }))
  const exited = servers.map((server) => new Promise((done) => server.once('exit', done)))
  let browser = 1
  try {
    for (const port of ports) {
      for (let i = 0; ; i++) {
        try { if ((await fetch(`http://localhost:${port}/auth/login`)).ok) break } catch { /* starting */ }
        if (i > 120) throw new Error(`the demo server on port ${port} did not start`)
        await new Promise((r) => setTimeout(r, 500))
      }
    }
    browser = run('Browser verification across two server processes', process.execPath, ['demo/verify.mjs', `http://localhost:${ports[0]}`, '--second', `http://localhost:${ports[1]}`])
  } finally {
    for (const server of servers) server.kill()
    await Promise.all(exited)
    for (const file of files) closeSync(file)
  }

  console.log('\n== Server output review')
  const findings = logs.flatMap((path) => reviewServerOutput(readFileSync(path, 'utf8')).map((finding) => ({ log: path, ...finding })))
  const report = findings.length
    ? findings.map(({ log, line, text, meaning }) => `${log}:${line}  ${meaning}\n    ${text}`).join('\n')
    : 'No blocking pattern in the server output.'
  writeFileSync(join(out, 'server-output-review.txt'), report + '\n')
  console.log(report)
  console.log(`Server output kept in ${out}`)
  if (browser !== 0) {
    console.error('\ndemo:check failed at: Browser verification across two server processes')
    process.exit(browser)
  }
  if (findings.length) {
    console.error(`\ndemo:check failed at: Server output review (${findings.length} finding${findings.length === 1 ? '' : 's'})`)
    process.exit(1)
  }
}

console.log('\ndemo:check passed')
