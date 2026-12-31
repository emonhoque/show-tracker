// One checkpoint: everything that can be measured of one finished build, in one folder with the facts of the computer it ran on.
//
//   node scripts/perf/checkpoint.mjs <label> [checkout=.] [--reps 7] [--only bundles,endpoints,far,soak,pages,memory] [--browser] [--rounds 12]
//
// Before it: the stack started and seeded (stack.mjs) and the checkout built (build.mjs). It starts the latency proxy and the server itself, with
// the probe that reads processor time and memory, and stops both at the end. Results go to <PERF_DIR>/results/<label>/. Compare two
// folders with compare.mjs. Nothing hosted is reached: it refuses a database or an application that is not on this computer.
//
// Without --browser the browser's parts (pages, memory) are left out and the checkpoint says that they were not measured.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { API, DIR, PROXY_PORT, psql } from './stack.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const args = process.argv.slice(2)
const option = (name, fallback) => { const at = args.indexOf(`--${name}`); return at === -1 ? fallback : args.splice(at, 2)[1] }
const flag = (name) => { const at = args.indexOf(`--${name}`); if (at !== -1) args.splice(at, 1); return at !== -1 }
const reps = option('reps', '7'), rounds = option('rounds', '12'), only = option('only', null)?.split(','), withBrowser = flag('browser')
const [label, checkoutText = '.'] = args
if (!/^[a-z0-9][a-z0-9.-]*$/i.test(label ?? '')) throw new Error('Name the checkpoint, for example v2.3.1-a')
const checkout = path.resolve(checkoutText)
const parts = (only ?? ['bundles', 'endpoints', 'far', 'soak', ...(withBrowser ? ['pages', 'memory'] : [])])
const results = path.join(DIR, 'results', label)
if (existsSync(path.join(results, 'checkpoint.json')) && !only) throw new Error(`${results} has a checkpoint already: choose another label`)
mkdirSync(results, { recursive: true })

const APP_PORT = 3460, PROBE_PORT = PROXY_PORT + 1
const settings = Object.fromEntries([...readFileSync(path.join(DIR, 'app.env'), 'utf8').matchAll(/^export (\w+)='(.*)'$/gm)].map(([, name, value]) => [name, value]))
for (const address of [API, settings.SUPABASE_URL]) if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(address)) throw new Error('This measures only the throwaway stack on this computer')
const build = JSON.parse(readFileSync(path.join(checkout, '.next', 'perf-build.json'), 'utf8'))
const bench = JSON.parse(readFileSync(path.join(DIR, 'bench.json'), 'utf8'))

const started = []
const start = (name, command, env = {}, cwd = checkout) => { const child = spawn(process.execPath, command, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] }); started.push(child); child.on('exit', (code) => { if (!stopping && code) console.log(`${name} ended with ${code}`) }); return child }
let stopping = false
const stop = () => { stopping = true; for (const child of started) child.kill() }
process.on('exit', stop)
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(1))
/** The tools run while this process waits, so a kept connection would be closed on the other side by the next question: each asks on its own. */
const ask = (url, more = {}) => fetch(url, { headers: { connection: 'close' }, ...more })
const delay = (ms) => ask(`http://127.0.0.1:${PROXY_PORT}/__delay?ms=${ms}`)
const answers = async (url, seconds = 40) => { for (let i = 0; i < seconds * 5; i++) { try { await ask(url); return } catch { await new Promise((done) => setTimeout(done, 200)) } } throw new Error(`${url} does not answer`) }
const free = async (port) => { try { await ask(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(500) }) } catch (error) { if (error.name !== 'TimeoutError') return } throw new Error(`Port ${port} is in use: stop what runs there first`) }
const tool = (name, ...words) => {
  console.log(`\n== ${name} ${words.join(' ')}`)
  const began = Date.now()
  const { status } = spawnSync(process.execPath, [path.join(HERE, `${name}.mjs`), ...words], { stdio: 'inherit', env: { ...process.env, PERF_RESULTS: results, PERF_APP: `http://127.0.0.1:${APP_PORT}`, PERF_PROBE_PORT: String(PROBE_PORT) } })
  done[words.at(0) === label ? name : `${name} ${words[0]}`] = { ok: status === 0, seconds: Math.round((Date.now() - began) / 1000) }
}
const done = {}
const load = () => os.loadavg()[0]
const loadBefore = load()

if (parts.includes('bundles')) tool('bundles', label, checkout)
if (parts.some((part) => part !== 'bundles')) {
  for (const port of [APP_PORT, PROXY_PORT, PROBE_PORT]) await free(port)
  start('proxy', [path.join(HERE, 'latency-proxy.mjs')])
  await answers(`http://127.0.0.1:${PROXY_PORT}/__delay?ms=40`)
  // The probe is loaded by the server alone: its variables are not given to anything else.
  const server = () => start('server', ['node_modules/next/dist/bin/next', 'start', '-p', String(APP_PORT), '-H', '127.0.0.1'], { ...settings, NODE_ENV: 'production', NODE_OPTIONS: `--import=${new URL('./probe.mjs', import.meta.url).href}`, PERF_PROBE_PORT: String(PROBE_PORT) })
  const began = Date.now()
  let running = server()
  await answers(`http://127.0.0.1:${APP_PORT}/auth/login`)
  done.start = { ok: true, ms: Date.now() - began }
  const fresh = async () => { stopping = true; running.kill(); await new Promise((next) => running.once('exit', next)); stopping = false; running = server(); await answers(`http://127.0.0.1:${APP_PORT}/auth/login`) }
  if (parts.includes('endpoints')) tool('endpoints', label, 'ordinary,extreme', reps)
  // A database as far away as the hosted development one is from its functions.
  if (parts.includes('far')) { await delay(150); tool('endpoints', `${label}-far`, 'ordinary', '3', '', 'page'); await delay(40) }
  if (parts.includes('soak')) { await fresh(); tool('soak', label, rounds) }
  if (parts.includes('pages')) for (const [profile, lanes] of [['recent', '4'], ['good', '4'], ['slow', '4']]) tool('pages', `${label}-${profile}`, 'both', 'ordinary', '5', '', profile, lanes)
  if (parts.includes('memory')) tool('memory', label)
}

const image = (name) => { try { return execFileSync('docker', ['inspect', '--format', '{{.Config.Image}}', name], { encoding: 'utf8' }).trim() } catch { return null } }
const project = 'st-perf-bench-60'
writeFileSync(path.join(results, 'checkpoint.json'), JSON.stringify({
  format: 1, label, at: new Date().toISOString(), build, data: { seed: bench.seed ?? null, counts: bench.counts, big: Boolean(bench.big) },
  computer: { processor: os.cpus()[0]?.model, cores: os.cpus().length, memoryGb: Math.round(os.totalmem() / 2 ** 30), system: `${os.platform()} ${os.release()}`, node: process.version, loadBefore, loadAfter: load() },
  stack: { postgres: image(`supabase_db_${project}`), postgrest: image(`supabase_rest_${project}`), auth: image(`supabase_auth_${project}`), databaseMb: Math.round(Number(psql('select pg_database_size(current_database())')) / 1048576) },
  settings: { delayMs: 40, farDelayMs: 150, reps: Number(reps), soakRounds: Number(rounds) }, browser: withBrowser ? 'measured' : 'not measured', parts: done,
}, null, 1))
stop()
const failed = Object.entries(done).filter(([, part]) => !part.ok).map(([name]) => name)
console.log(`\n${label}: ${results}${failed.length ? `\nFAILED: ${failed.join(', ')}` : ''}${withBrowser ? '' : '\nThe browser figures (pages, taps, memory of the page) were not measured.'}`)
process.exit(failed.length ? 1 : 0)
