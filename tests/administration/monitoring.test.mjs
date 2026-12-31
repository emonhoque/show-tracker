// The outside monitors (lib/monitoring): the signal after a scheduled run, who tells a failure, and the two health addresses. Healthchecks.io and the database
// are local doubles; nothing leaves the machine and no key is real.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const KEY = 'fixture-ping-key-fixture', SECRET = 'fixture-cron-secret'
const lab = globalThis.monitoringTest = { demo: false, after: [], rpc: [], answer: async () => ({ data: 'closed', error: null }) }
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      'server-only': 'export {}',
      '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.monitoringTest.demo; export const assertV2SupabaseEnv = () => {}',
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { throw new Error("not before an alert is on") }',
      '@/lib/after-answer': 'export const afterAnswer = (label, work) => { globalThis.monitoringTest.after.push(work) }',
      '@supabase/supabase-js': `export const createClient = (url, key, options) => ({ rpc: (name, args) => {
        globalThis.monitoringTest.rpc.push({ key, name, args, options }); const answer = globalThis.monitoringTest.answer(); return { abortSignal: () => answer } } })`,
    }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { createHeartbeat, readPingKey } = await import('../../lib/monitoring/heartbeat.server.ts')
const { jobOfPath, runEnded } = await import('../../lib/monitoring/scheduled-runs.server.ts')
const { createDatabaseCheck, healthAnswer, healthChecksOn } = await import('../../lib/monitoring/health.server.ts')
const { cronRoute } = await import('../../lib/cron-route.server.ts')
const { JOB_NAMES } = await import('../../lib/job-runs.ts')
const application = await import('../../app/api/health/route.ts')
const database = await import('../../app/api/health/database/route.ts')

const realFetch = globalThis.fetch, realError = console.error
let logged
beforeEach(() => {
  logged = []; console.error = (...line) => { logged.push(JSON.stringify(line)) }
  Object.assign(lab, { demo: false, after: [], rpc: [], answer: async () => ({ data: 'closed', error: null }) })
  Object.assign(process.env, { CRON_SECRET: SECRET, NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321', NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixturefixturefixture' })
})
afterEach(() => {
  globalThis.fetch = realFetch; console.error = realError
  for (const name of ['HEALTHCHECKS_PING_KEY', 'HEALTH_CHECKS_ENABLED', 'VERCEL_ENV']) delete process.env[name]
  for (const line of logged) assert.ok(!line.includes(KEY), 'the ping key is not logged')
})

test('without a key, outside production and in the demo there is no heartbeat', () => {
  const production = { HEALTHCHECKS_PING_KEY: ` ${KEY} `, VERCEL_ENV: 'production' }
  assert.equal(readPingKey(production), KEY)
  for (const env of [{}, { ...production, HEALTHCHECKS_PING_KEY: 'https://hc-ping.com/x' }, { ...production, VERCEL_ENV: 'preview' }, { HEALTHCHECKS_PING_KEY: KEY }]) assert.equal(readPingKey(env), null)
  lab.demo = true
  assert.equal(readPingKey(production), null)
})

test('a heartbeat is one request without a body to the check of the job, and never fails its caller', async () => {
  const asked = []
  const beat = (answer) => createHeartbeat(KEY, { fetch: async (url, init) => { asked.push([url, init.method, init.body, init.redirect, init.signal instanceof AbortSignal]); return answer() } })
  assert.equal(await beat(() => new Response('OK'))('notifications', 'ran'), true)
  assert.equal(await beat(() => new Response('OK'))('artist-pictures', 'failed'), true)
  assert.deepEqual(asked, [[`https://hc-ping.com/${KEY}/show-tracker-notifications`, 'POST', undefined, 'error', true], [`https://hc-ping.com/${KEY}/show-tracker-artist-pictures/fail`, 'POST', undefined, 'error', true]])
  for (const broken of [() => new Response('not found', { status: 404 }), () => new Response('x', { status: 500 }), () => { throw new TypeError(`fetch failed https://hc-ping.com/${KEY}`) }]) assert.equal(await beat(broken)('notifications', 'ran'), false)
  assert.equal(asked.length, 5, 'nothing is repeated')
})

test('a failed run is told once: by the alert if it is on, else by the heartbeat, and by neither while the database is away', async () => {
  const run = async (how, outcome) => {
    const said = []
    await runEnded('notifications', how, { report: async () => { said.push('failure'); return outcome }, over: async () => { said.push('works'); return outcome }, heartbeat: () => async (job, signal) => { said.push(signal); return true } })
    return said.join()
  }
  for (const outcome of [{ status: 'delivered' }, { status: 'quiet', reason: 'threshold' }, { status: 'quiet', reason: 'told' }]) assert.equal(await run('failed', outcome), 'failure,ran')
  for (const outcome of [{ status: 'disabled', reason: 'reserved' }, { status: 'disabled', reason: 'category' }, { status: 'failed', failure: 'rejected' }, { status: 'quiet', reason: 'paused' }, { status: 'quiet', reason: 'limit' }, { status: 'quiet', reason: 'retry' }, { status: 'invalid' }]) assert.equal(await run('failed', outcome), 'failure,failed')
  assert.equal(await run('failed', { status: 'failed', failure: 'store' }), 'failure')
  for (const outcome of [{ status: 'quiet', reason: 'nothing' }, { status: 'failed', failure: 'store' }]) assert.equal(await run('worked', outcome), 'works,ran')
})

const call = (path, result, secret = SECRET) => cronRoute('a job', 'failed', async () => { if (result instanceof Error) throw result; return { status: result } })(new Request(`https://x.example/api/cron/${path}`, { method: 'POST', headers: { authorization: `Bearer ${secret}` } }))
const settle = async () => { for (const work of lab.after.splice(0)) await work() }

test('each scheduled address is a job of the list of runs, and signals after its answer how it ended', async () => {
  for (const job of Object.keys(JOB_NAMES)) assert.equal(jobOfPath(`https://x.example/api/cron/${job}`), job)
  for (const other of ['constructor', 'something', '']) assert.equal(jobOfPath(`https://x.example/api/cron/${other}`), null)
  Object.assign(process.env, { HEALTHCHECKS_PING_KEY: KEY, VERCEL_ENV: 'production' })
  const asked = []
  globalThis.fetch = async (url) => { asked.push(url.replace(`https://hc-ping.com/${KEY}/`, '')); return new Response('OK') }
  const cases = [['succeeded', 200, ['show-tracker-notifications']], ['disabled', 200, ['show-tracker-notifications']], ['failed', 500, ['show-tracker-notifications/fail']], [new Error('x'), 500, ['show-tracker-notifications/fail']], ['busy', 200, []]]
  for (const [result, status, signals] of cases) {
    asked.length = 0
    assert.equal((await call('notifications', result)).status, status)
    assert.deepEqual(asked, [], 'not before the answer')
    await settle()
    assert.deepEqual(asked, signals, String(result))
  }
  asked.length = 0
  assert.equal((await call('notifications', 'succeeded', 'wrong')).status, 401)
  assert.equal((await call('something-else', 'succeeded')).status, 200)
  await settle()
  assert.deepEqual(asked, [])
})

test('with nothing set up a scheduled run asks nobody', async () => {
  globalThis.fetch = () => assert.fail('no request')
  for (const result of ['succeeded', 'failed']) await call('notifications', result)
  await settle()
  assert.deepEqual(logged, [])
})

test('a monitor that is away changes neither the answer nor the run', async () => {
  Object.assign(process.env, { HEALTHCHECKS_PING_KEY: KEY, VERCEL_ENV: 'production' })
  globalThis.fetch = async () => { throw new TypeError('fetch failed') }
  const answer = await call('notifications', 'succeeded')
  assert.deepEqual([answer.status, await answer.json()], [200, { status: 'succeeded' }])
  await settle()
})

test('the health addresses are not there until they are turned on, and never in the demo', async () => {
  assert.deepEqual([healthChecksOn({}), healthChecksOn({ HEALTH_CHECKS_ENABLED: 'true' }), healthChecksOn({ HEALTH_CHECKS_ENABLED: '1' })], [false, false, true])
  for (const demo of [false, true]) {
    if (demo) { lab.demo = true; process.env.HEALTH_CHECKS_ENABLED = '1' }
    for (const answer of [application.GET(), await database.GET()]) assert.deepEqual([answer.status, await answer.text()], [404, ''])
  }
  assert.deepEqual(lab.rpc, [])
})

test('turned on they say "ok" or "unavailable" and nothing else; only a good answer is kept, by the network alone, for a minute', async () => {
  process.env.HEALTH_CHECKS_ENABLED = '1'
  const alive = application.GET()
  assert.deepEqual([alive.status, await alive.text(), alive.headers.get('cache-control'), alive.headers.get('vercel-cdn-cache-control'), lab.rpc.length], [200, '{"status":"ok"}', 'public, max-age=0, must-revalidate', 'max-age=60', 0])
  const away = healthAnswer('unavailable')
  assert.deepEqual([away.status, await away.text(), away.headers.get('cache-control'), away.headers.get('vercel-cdn-cache-control')], [503, '{"status":"unavailable"}', 'no-store', null])
  const fine = await database.GET()
  assert.deepEqual([fine.status, await fine.text()], [200, '{"status":"ok"}'])
  assert.deepEqual(lab.rpc.map(({ key, name, args, options }) => [key, name, args, options.auth.persistSession]), [['sb_publishable_fixturefixturefixture', 'get_registration_mode', undefined, false]], 'the public key, no session, one function a visitor may run')
  assert.ok(!(await (await database.GET()).text()).includes('closed'), 'what the database answered is not passed on')
})

test('the database is asked once for all callers of thirty seconds, sooner after a failure, and every failure is only "unavailable"', async () => {
  let now = 0, asked = 0, answer = async () => true
  const check = createDatabaseCheck(() => { asked += 1; return answer() }, () => now)
  assert.deepEqual([await Promise.all([check(), check(), check()]), asked], [[true, true, true], 1])
  now = 29_999; await check(); assert.equal(asked, 1)
  answer = async () => { throw new Error('connection to 10.0.0.1 refused') }
  now = 30_000; assert.deepEqual([await check(), asked], [false, 2])
  now = 34_000; assert.deepEqual([await check(), asked], [false, 2])
  answer = async () => true
  now = 35_001; assert.deepEqual([await check(), asked], [true, 3])
  assert.ok(logged.length === 1 && !logged[0].includes('10.0.0.1'))
})
