// The V2.2 performance bench: a THROWAWAY local Supabase stack (real Auth, PostgREST, Postgres 17) with synthetic histories of four sizes.
//
//   node scripts/perf/stack.mjs start                      builds the empty stack from supabase/migrations (about 40 seconds)
//   node scripts/perf/stack.mjs seed [shows] [upcoming]    creates the members and the data in it (a few seconds; once for each start)
//   node scripts/perf/stack.mjs stop                       removes the stack and its data
//
// The members small, ordinary, large (an administrator) and extreme went to 1, 8, 40 and 100 percent of the past shows.
// It writes <folder>/app.env (what the application under test needs) and <folder>/bench.json (the measured members and addresses). Both hold
// throwaway keys of this local stack only. The folder is .local/perf-stack and is git-ignored. Slot 60 of the port scheme of tests/local-auth:
// nothing is shared with the real-Auth suite. The application reaches the database through scripts/perf/latency-proxy.mjs, which adds the
// round trip a hosted database costs; without it every saved call looks free.
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SLOT = 60
const PROJECT = `st-perf-bench-${SLOT}`
const BASE = 54420 + 10 * SLOT
export const DIR = process.env.PERF_DIR ?? path.join(ROOT, '.local', 'perf-stack')
export const API = `http://127.0.0.1:${BASE + 1}`
export const PROXY_PORT = BASE + 8
export const DB = `supabase_db_${PROJECT}`
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(NEXT_PUBLIC_)?SUPABASE_|^DATABASE_URL$|^POSTGRES_|^PG[A-Z]*$|^VERCEL_|^BLOB_/i.test(name)))

const cli = (args) => {
  const log = fs.openSync(path.join(DIR, `${args[0]}.log`), 'w')
  const done = spawnSync('supabase', [...args, '--workdir', DIR], { stdio: ['ignore', log, log], env: childEnv })
  fs.closeSync(log)
  return done.status ?? 1
}

export function psql(sql, flags = []) {
  const done = spawnSync('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', ...flags], { input: sql, encoding: 'utf8', maxBuffer: 64e6 })
  if (done.status !== 0) throw new Error(done.stderr.slice(0, 2000))
  return done.stdout.trim()
}

// The share of the past shows each measured member went to.
const MEMBERS = [['small', 0.01], ['ordinary', 0.08], ['large', 0.4], ['extreme', 1]]

function start() {
  fs.mkdirSync(path.join(DIR, 'supabase', 'migrations'), { recursive: true })
  if (fs.existsSync(path.join(DIR, 'supabase', 'config.toml'))) cli(['stop', '--no-backup'])
  fs.rmSync(path.join(DIR, 'supabase', 'migrations'), { recursive: true, force: true })
  fs.mkdirSync(path.join(DIR, 'supabase', 'migrations'), { recursive: true })
  const config = fs.readFileSync(path.join(ROOT, 'tests/local-auth/config.toml'), 'utf8').replace(/^project_id = ".*"/m, `project_id = "${PROJECT}"`)
    .replace(/^(\s*\w*port\s*=\s*)(5442\d)(\s*)$/gm, (_all, before, port, after) => before + (Number(port) + 10 * SLOT) + after)
  fs.writeFileSync(path.join(DIR, 'supabase', 'config.toml'), config)
  const source = path.join(ROOT, 'supabase', 'migrations')
  for (const file of fs.readdirSync(source).filter((f) => f.endsWith('.sql'))) fs.copyFileSync(path.join(source, file), path.join(DIR, 'supabase', 'migrations', file))
  if (cli(['start', '-x', 'studio,imgproxy,edge-runtime,logflare,vector,postgres-meta,realtime,storage-api']) !== 0) throw new Error(`supabase start failed: ${path.join(DIR, 'start.log')}`)
}

async function seed(shows, upcoming) {
  const status = spawnSync('supabase', ['status', '-o', 'env', '--workdir', DIR], { encoding: 'utf8', env: childEnv })
  const env = Object.fromEntries(status.stdout.split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m[1], m[2]]))
  if (env.API_URL !== API) throw new Error('Not the bench stack')

  psql("delete from auth.users where email like '%@example.test'; update private.registration_policy set mode = 'open'") // this throwaway database only: the members below need no invitation
  const password = `Bench-${crypto.randomBytes(9).toString('hex')}`
  const create = async (name, display) => {
    const answer = await fetch(`${API}/auth/v1/admin/users`, {
      method: 'POST', headers: { apikey: env.SECRET_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ email: `${name}@example.test`, password, email_confirm: true, user_metadata: { profile_setup_complete: true, display_name: display } }),
    })
    const user = await answer.json()
    if (!user.id) throw new Error(`could not create ${name}: ${JSON.stringify(user).slice(0, 300)}`)
    return [name, user.id]
  }
  // Forty more accounts, so that attendee lists and community reads have the size of a real group.
  const crowd = Promise.all(Array.from({ length: 40 }, (_, i) => create(`crowd${i + 1}`, `Crowd ${i + 1}`)))
  const users = Object.fromEntries(await Promise.all(MEMBERS.map(([name]) => create(name, `Bench ${name}`))))
  await crowd
  const members = MEMBERS.map(([name, share]) => `('${users[name]}'::uuid, '${name}', ${share})`).join(', ')
  const out = psql(`create table if not exists private.bench_members (id uuid, name text, share numeric); truncate private.bench_members; insert into private.bench_members values ${members};\n`
    + fs.readFileSync(path.join(ROOT, 'scripts/perf/seed.sql'), 'utf8'), ['-1', '-v', `shows=${shows}`, '-v', `upcoming=${upcoming}`])
  const facts = JSON.parse(out.split('\n').filter((line) => line.startsWith('{')).at(-1))
  fs.writeFileSync(path.join(DIR, 'bench.json'), JSON.stringify({ password, users, ...facts }, null, 2))
  const proxied = `http://127.0.0.1:${PROXY_PORT}`
  fs.writeFileSync(path.join(DIR, 'app.env'), Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: proxied, SUPABASE_URL: proxied, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: env.PUBLISHABLE_KEY, SUPABASE_SECRET_KEY: env.SECRET_KEY,
    CRON_SECRET: 'perf-bench-only', NEXT_TELEMETRY_DISABLED: '1', SPOTIFY_CLIENT_ID: '', SPOTIFY_CLIENT_SECRET: '', DISCORD_BOT_API_URL: '', BLOB_READ_WRITE_TOKEN: '',
  }).map(([k, v]) => `export ${k}='${v}'`).join('\n') + '\n')
  console.log(JSON.stringify(facts))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [command, shows = '900', upcoming = '60'] = process.argv.slice(2)
  if (command === 'start') start()
  else if (command === 'seed') await seed(Number(shows), Number(upcoming))
  else if (command === 'stop') { cli(['stop', '--no-backup']); console.log('stopped') }
  else throw new Error('start, seed or stop')
}
