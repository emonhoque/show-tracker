// Demo release check (TD-01b): is this revision of the app ready to be the public demo?
//
//   npm run demo:check            snapshot (every migration + the synthetic seed + badge backfill) and the demo tests,
//                                 including the query-conformance test that runs every Supabase query in the app
//   npm run demo:check -- --full  also builds the demo app, starts two server processes and drives a real browser across
//                                 both with demo/verify.mjs (needs DEMO_PLAYWRIGHT and CHROMIUM_PATH, see verify.mjs)
//
// Uses throwaway placeholders and a random session secret only; it never reads a .env file or any real credential, and
// it refuses to run when a real Supabase variable is set in the shell. Exits non-zero on the first failure.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..')
const full = process.argv.includes('--full')
const forbidden = ['SUPABASE_PRODUCTION_PROJECT_REF_SHA256', 'BLOB_READ_WRITE_TOKEN', 'RESEND_API_KEY', 'SPOTIFY_CLIENT_SECRET', 'DATABASE_URL', 'POSTGRES_URL', 'SUPABASE_SERVICE_ROLE_KEY']
const present = forbidden.filter((name) => process.env[name])
if (present.length) throw new Error(`demo:check refuses to run with real service variables set: ${present.join(', ')}`)

const env = {
  ...process.env,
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

function step(label, command, args) {
  console.log(`\n== ${label}`)
  const result = spawnSync(command, args, { cwd: root, env, stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`\ndemo:check failed at: ${label}`)
    process.exit(result.status ?? 1)
  }
}

step('Snapshot: migrations, synthetic seed, badge backfill', process.execPath, ['demo/build-snapshot.mjs'])
step('Demo tests (configuration, sessions, engine, query conformance)', process.execPath, ['--test', 'tests/demo/*.test.mjs'])

if (full) {
  if (!process.env.npm_execpath) throw new Error('Run the full check through npm: npm run demo:check -- --full')
  if (!process.env.DEMO_PLAYWRIGHT && !process.env.CHROMIUM_PATH) console.warn('DEMO_PLAYWRIGHT / CHROMIUM_PATH not set: verify.mjs will try the playwright-core package')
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
  const ports = [await freePort(), await freePort()]
  const servers = ports.map((port) => spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port), '-H', 'localhost'], { cwd: root, env, stdio: 'ignore' }))
  try {
    for (const port of ports) {
      for (let i = 0; ; i++) {
        try { if ((await fetch(`http://localhost:${port}/auth/login`)).ok) break } catch { /* starting */ }
        if (i > 120) throw new Error(`the demo server on port ${port} did not start`)
        await new Promise((r) => setTimeout(r, 500))
      }
    }
    step('Browser verification across two server processes', process.execPath, ['demo/verify.mjs', `http://localhost:${ports[0]}`, '--second', `http://localhost:${ports[1]}`])
  } finally {
    for (const server of servers) server.kill()
  }
}

console.log('\ndemo:check passed')
