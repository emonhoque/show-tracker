// The use of the infrastructure (FT-0411): only a narrow key is used, what is not known is never a number, and nothing about the account gets out. Every answer of a
// provider here is made up in the form its documentation shows; no request leaves this process.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const lab = globalThis.infrastructureTest = {}
const stubs = {
  'server-only': 'export {}',
  '@/lib/admin-session.server': `export const adminReply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
    export const adminSession = async () => (globalThis.infrastructureTest.administrator ? { ok: true } : { ok: false, response: adminReply({ error: 'no' }, 403) })`,
  '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.infrastructureTest.demo',
  '@/lib/blob-store.server': `export class BlobTargetError extends Error {}
    export const getBlobWriteTarget = () => { if (globalThis.infrastructureTest.store === null) throw new BlobTargetError('x'); return { credentials: { token: 't' } } }
    export const storeProblem = (error) => error.problem ?? null
    export const withinStoreLimit = (work) => work(AbortSignal.timeout(1000))`,
  '@vercel/blob': 'export const list = async ({ cursor }) => { const { store } = globalThis.infrastructureTest; store.asked++; if (store.problem) throw Object.assign(new Error("x"), { problem: store.problem }); return store.pages[cursor ?? "first"] }',
}
registerHooks({ resolve(specifier, context, next) { return specifier in stubs ? { shortCircuit: true, url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}` } : next(specifier, context) } })
const { INFRASTRUCTURE, MONITORING_APPROVED, amount, infrastructureWords, jobRequests, monitoringRequests } = await import('../../lib/infrastructure/figures.ts')
const { meterReading, metersOf, readMeters, readUsageKey } = await import('../../lib/infrastructure/supabase.server.ts')
const { readInfrastructure } = await import('../../lib/infrastructure/usage.server.ts')
const { GET } = await import('../../app/api/admin/infrastructure/route.ts')

const PROJECT = 'abcdefghijklmnopqrst', TOKEN = 'sbp_fcFixtureFixtureFixture'
const env = { SUPABASE_USAGE_TOKEN: TOKEN, SUPABASE_ORGANIZATION: 'fixture-org', SUPABASE_URL: `https://${PROJECT}.supabase.co` }
const catalog = { data: [['database_size', 'MB', 1e6], ['storage_size', 'GB', 1e9], ['egress', 'GB', 1e9], ['monthly_active_users', 'MAU', 1]].map(([id, display_unit, display_divisor]) => ({ type: 'usage_meter', id, attributes: { display_unit, display_divisor } })) }
const meter = (id, aggregation, quantity, buckets = []) => ({ data: { type: 'organization_usage_meter', id, attributes: { granularity: 'day', aggregation, summary: { quantity, breakdown: [], variants: [] }, buckets } } })
const answers = { database_size: meter('database_size', 'last', 41_000_000), storage_size: meter('storage_size', 'max', 0), egress: meter('egress', 'sum', 1.2e9, [{ start_at: '2026-12-30T00:00:00Z', end_at: '2026-12-31T00:00:00Z', quantity: 4e8 }]), monthly_active_users: meter('monthly_active_users', 'last', 10) }
/** Supabase, as documented. */
const provider = (change = {}) => async (url, init) => {
  lab.requests.push([String(url), init])
  const id = new URL(url).pathname.split('/').at(-1), body = { 'usage-meter-catalog': catalog, ...answers, ...change }[id]
  return body instanceof Response ? body.clone() : Response.json(body)
}
const now = new Date('2026-12-31T12:00:00Z'), realFetch = globalThis.fetch, realError = console.error
const read = (change, key = readUsageKey(env)) => readMeters(Object.keys(answers), { now, days: 30, key, fetch: provider(change) })
let clock = now.getTime()
beforeEach(() => {
  console.error = () => {}
  Object.assign(lab, { administrator: true, demo: false, requests: [], store: { asked: 0, pages: { first: { blobs: [{ size: 1_000_000 }, { size: 500_000 }], hasMore: true, cursor: 'b' }, b: { blobs: [{ size: 250_000 }], hasMore: false } } } })
  clock += 3_600_000
})
afterEach(() => { globalThis.fetch = realFetch; console.error = realError; for (const name of Object.keys(env)) delete process.env[name] })

test('only a scoped key is used: a full-access one is refused before anything is sent, and nothing is asked without one', async () => {
  assert.deepEqual(readUsageKey(env), { ready: true, token: TOKEN, organization: 'fixture-org', project: PROJECT })
  for (const [change, why] of [[{ SUPABASE_USAGE_TOKEN: undefined }, 'not_set_up'], [{ SUPABASE_USAGE_TOKEN: 'sbp_full_access_fixture' }, 'too_broad'], [{ SUPABASE_USAGE_TOKEN: 'sb_secret_x' }, 'too_broad'],
    [{ SUPABASE_ORGANIZATION: undefined }, 'not_set_up'], [{ SUPABASE_ORGANIZATION: '../projects' }, 'not_set_up'], [{ SUPABASE_URL: 'https://demo.invalid' }, 'not_set_up']]) {
    const key = readUsageKey({ ...env, ...change })
    assert.deepEqual(key, { ready: false, why }, JSON.stringify(change))
    assert.deepEqual(Object.values(await read({}, key)).map((reading) => reading.why), Array(4).fill(why))
  }
  assert.equal(lab.requests.length, 0)
})

test('the meters: one request each and one for their units, read only, for this project and thirty days', async () => {
  const got = await read()
  assert.deepEqual(got.database_size, { state: 'read', kind: 'now', unit: 'MB', quantity: 41, course: [] })
  assert.deepEqual(got.egress, { state: 'read', kind: 'sum', unit: 'GB', quantity: 1.2, course: [{ from: '2026-12-30T00:00:00Z', quantity: 0.4 }] })
  assert.equal(infrastructureWords(got.storage_size, 30), '0 GB, the highest of the last 30 days', 'zero is a number the provider gave')
  assert.equal(lab.requests.length, 5)
  for (const [url, init] of lab.requests) {
    assert.ok(url.startsWith('https://api.supabase.com/v2/') && !url.includes(TOKEN) && (init.method ?? 'GET') === 'GET')
    assert.deepEqual([init.headers.Authorization, init.redirect], [`Bearer ${TOKEN}`, 'error'])
  }
  const { searchParams } = new URL(lab.requests[1][0])
  assert.deepEqual(Object.fromEntries(searchParams), { start_at: '2026-12-01T12:00:00.000Z', end_at: '2026-12-31T12:00:00.000Z', project_refs: PROJECT })
})

test('what a provider refuses, holds back or says in another form is not available, with its reason, and the others stay', async () => {
  for (const [body, why] of [[new Response(null, { status: 401 }), 'refused'], [new Response(null, { status: 403 }), 'refused'], [new Response(null, { status: 429 }), 'rate_limited'], [new Response(null, { status: 503 }), 'no_answer'],
    [new Response(null, { status: 404 }), 'unreadable'], [new Response('<html>'), 'unreadable'], [{}, 'unreadable'], [meter('storage_size', 'sum', 1), 'unreadable'], [meter('egress', 'average', 1), 'unreadable'],
    [meter('egress', 'sum', null), 'unreadable'], [meter('egress', 'sum', '12'), 'unreadable'], [meter('egress', 'sum', -1), 'unreadable'], [meter('egress', 'sum', 1, [{ start_at: 'x', quantity: 1 }]), 'unreadable']]) {
    const got = await read({ egress: body })
    assert.deepEqual(got.egress, { state: 'unavailable', why })
    assert.equal(got.database_size.quantity, 41)
    assert.doesNotMatch(infrastructureWords(got.egress, 30), /\d/)
  }
  const without = await read({ 'usage-meter-catalog': { data: catalog.data.slice(1) } })
  assert.deepEqual([without.database_size.why, without.egress.quantity], ['unreadable', 1.2], 'a meter whose unit is not told')
  lab.requests = []
  assert.deepEqual(Object.values(await read({ 'usage-meter-catalog': new Response(null, { status: 401 }) })).map(({ why }) => why), Array(4).fill('refused'))
  assert.equal(lab.requests.length, 1, 'no further request after a refusal')
  assert.throws(() => metersOf({ data: [{ id: 'x', attributes: { display_unit: '<b>', display_divisor: 1 } }] }))
  assert.throws(() => meterReading(meter('egress', 'constructor', 1), 'egress', { unit: 'GB', divisor: 1 }))
})

test('the page’s answer: the store is added up page by page, Vercel’s own figures say why they are missing, and asking again within a minute asks nobody', async () => {
  Object.assign(process.env, env); globalThis.fetch = provider()
  const usage = await readInfrastructure(new Date(clock))
  assert.deepEqual(usage.figures.picture_store, { state: 'read', kind: 'now', quantity: 1.75, unit: 'MB', files: 3, course: [] })
  assert.equal(infrastructureWords(usage.figures.picture_store, 30), '1.75 MB in 3 files')
  assert.equal(usage.figures.active_cpu.why, 'no_interface')
  assert.deepEqual(Object.keys(usage.figures), INFRASTRUCTURE.map(({ id }) => id))
  await readInfrastructure(new Date(clock + 59_000))
  assert.deepEqual([lab.requests.length, lab.store.asked], [5, 2])
  await readInfrastructure(new Date(clock + 60_000))
  assert.deepEqual([lab.requests.length, lab.store.asked], [10, 4])
})

test('a store that is not there, refuses, waits or breaks off gives no number; the demo reads nothing', async () => {
  for (const [store, why] of [[null, 'not_set_up'], [{ asked: 0, problem: 'credentials' }, 'refused'], [{ asked: 0, problem: 'rate_limited' }, 'rate_limited'], [{ asked: 0, problem: 'timeout' }, 'no_answer'],
    [{ asked: 0, pages: { first: { blobs: [{ size: 5 }], hasMore: true } } }, 'unreadable'], [{ asked: 0, pages: { first: { blobs: [{}], hasMore: false } } }, 'unreadable'],
    [{ asked: 0, pages: new Proxy({}, { get: (_, name) => ({ blobs: [], hasMore: true, cursor: `${name}x` }) }) }, 'unreadable']]) {
    lab.store = store; clock += 3_600_000
    assert.deepEqual((await readInfrastructure(new Date(clock))).figures.picture_store, { state: 'unavailable', why })
  }
  Object.assign(process.env, env); globalThis.fetch = provider()
  Object.assign(lab, { demo: true, store: { asked: 0, pages: {} } }); clock += 3_600_000
  assert.ok(Object.values((await readInfrastructure(new Date(clock))).figures).every(({ why }) => why === 'demo'))
  assert.deepEqual([lab.requests.length, lab.store.asked], [0, 0])
})

test('the route is for full administrators, and its answer holds no key, address, project or organization', async (t) => {
  Object.assign(process.env, env); globalThis.fetch = provider()
  t.mock.timers.enable({ apis: ['Date'], now: clock })
  const response = await GET(), text = await response.text()
  assert.deepEqual([response.status, response.headers.get('cache-control')], [200, 'no-store'])
  assert.doesNotMatch(text, new RegExp(`sbp_|${PROJECT}|fixture-org|https?:`))
  lab.administrator = false; lab.requests = []
  assert.deepEqual([(await GET()).status, lab.requests.length], [403, 0])
})

test('estimates come from the times alone, and a small amount never reads as nothing', () => {
  assert.equal(monitoringRequests(MONITORING_APPROVED.minutes, MONITORING_APPROVED.places), 17_280)
  assert.equal(monitoringRequests(5, 1), 17_280)
  assert.equal(jobRequests(577), 17_310)
  assert.deepEqual([amount(0, 'GB'), amount(0.0001, 'GB'), amount(1.234, 'GB'), amount(41, 'MB'), amount(1234567, '')], ['0 GB', 'under 0.01 GB', '1.23 GB', '41 MB', '1,234,567'])
})
