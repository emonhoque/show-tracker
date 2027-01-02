// A database request that is never answered ends once, as a failed request; sign-in requests are left alone. The real client
// library runs against a local double, because it repeats failed reads by itself.
import assert from 'node:assert/strict'
import { getEventListeners } from 'node:events'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createClient, isAuthRetryableFetchError } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'

const { limitedFetch, DATABASE_LIMIT_MS, SESSION_CHECK_LIMIT_MS } = await import('../../lib/supabase/database-limit.ts')
const BASE = 'https://limit.show-tracker.invalid'

/** Nothing is ever answered; the limit is shortened. Like the real fetch, a request ends when its signal does. */
function silentService(t) {
  const seen = []
  const limits = []
  const realTimeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms) => { limits.push(ms); return realTimeout(20) })
  t.mock.method(console, 'error', () => {})
  t.mock.method(globalThis, 'fetch', (url, init) => {
    seen.push({ url: String(url), signal: init?.signal })
    return new Promise((_, reject) => {
      if (init?.signal?.aborted) reject(init.signal.reason)
      init?.signal?.addEventListener('abort', () => reject(init.signal.reason))
    })
  })
  const alive = setInterval(() => {}, 1000)
  t.after(() => clearInterval(alive))
  return { seen, limits, client: createClient(BASE, 'fixture-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: limitedFetch } }) }
}

test('a read, a write and a function that are never answered end once and are not repeated', async (t) => {
  const { seen, limits, client } = silentService(t)
  for (const [name, call] of [
    ['read', () => client.from('shows').select('id')],
    ['write', () => client.from('shows').insert({ title: 'Fixture' })],
    ['function', () => client.rpc('fixture')],
  ]) {
    seen.length = 0
    const { data, error } = await call()
    assert.equal(data, null, name)
    assert.match(error.message, /did not answer in time/, name)
    assert.equal(seen.length, 1, `${name}: asked once`)
  }
  assert.deepEqual([...new Set(limits)], [DATABASE_LIMIT_MS])
  assert.ok(DATABASE_LIMIT_MS > 8000 * 2 && DATABASE_LIMIT_MS < 60_000, 'well past the 8 seconds a statement may take, inside the shortest route limit')
})

test('a read whose answer begins and never ends is given up too', async (t) => {
  const { client } = silentService(t)
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ start(stream) { stream.enqueue(new TextEncoder().encode('[')) } })))
  const { error } = await client.from('shows').select('id')
  assert.match(error.message, /did not answer in time/)
})

test('a read is asked for without a signal, so a page shares one answer between its parts; a write carries the limit', async (t) => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    seen.push([init.method, init.signal instanceof AbortSignal])
    return init.method === 'HEAD' ? new Response(null, { headers: { 'content-range': '*/7' } }) : init.method === 'POST' ? new Response(null, { status: 204 })
      : Response.json([{ id: 1 }], { headers: { 'content-range': '0-0/1' } })
  })
  const client = createClient(BASE, 'fixture-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: limitedFetch } })
  const read = await client.from('shows').select('id', { count: 'exact' })
  assert.deepEqual([read.data, read.count, read.status], [[{ id: 1 }], 1, 200], 'the answer arrives whole, with its status and headers')
  assert.equal((await client.from('shows').select('id', { count: 'exact', head: true })).count, 7)
  assert.equal((await client.from('shows').insert({ title: 'Fixture' })).error, null)
  assert.deepEqual(seen, [['GET', false], ['HEAD', false], ['POST', true]])
})

test('an answered read is let go at once: nothing waits for the limit any more', async (t) => {
  const limits = []
  const realTimeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms) => { const limit = realTimeout(ms); limits.push(limit); return limit })
  t.mock.method(globalThis, 'fetch', async (url) => { if (String(url).includes('lost')) throw new TypeError('fetch failed'); return Response.json([{ id: 1 }]) })
  assert.deepEqual(await (await limitedFetch(`${BASE}/rest/v1/shows`)).json(), [{ id: 1 }])
  await assert.rejects(limitedFetch(`${BASE}/rest/v1/lost`), /fetch failed/)
  assert.deepEqual(limits.map((limit) => getEventListeners(limit, 'abort').length), [0, 0], 'a listener would keep the whole answer in memory for 30 seconds')
})

test('a change that the database took back for another one is asked for once more, the same; any other refusal, and a read, is not', async (t) => {
  const refusal = (code, status = 500) => Response.json({ code, message: 'fixture', details: null, hint: null }, { status })
  const asked = []
  let answers
  t.mock.method(globalThis, 'fetch', async (url, init) => { asked.push([init.method, String(url), init.body, init.headers.get?.('Idempotency-Key') ?? null]); return answers.shift() })
  const client = createClient(BASE, 'fixture-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: limitedFetch } })
  const call = async (query, ...given) => { asked.length = 0; answers = given; const { data, error } = await query; return [data, error?.code ?? null, asked.length] }
  const save = () => client.rpc('save_show_checked', { p_show_id: 'x' }).setHeader('Idempotency-Key', 'k')
  assert.deepEqual(await call(save(), refusal('40P01'), Response.json({ id: 'x' })), [{ id: 'x' }, null, 2])
  assert.deepEqual(asked[0], asked[1], 'the same request, with its key')
  assert.deepEqual(await call(client.from('shows').update({ notes: 'x' }).eq('id', 1), refusal('40P01'), new Response(null, { status: 204 })), [null, null, 2])
  assert.deepEqual(await call(save(), refusal('40P01'), refusal('40P01'), Response.json({})), [null, '40P01', 2], 'once, not until it works')
  for (const [code, status] of [['PT409', 409], ['23505', 409], ['57014', 500], ['40001', 500], ['XX000', 500]]) assert.deepEqual(await call(save(), refusal(code, status), Response.json({})), [null, code, 1], code)
  assert.deepEqual((await call(save(), new Response('Bad gateway', { status: 502 }), Response.json({}))).at(-1), 1, 'no answer of the database')
  assert.equal((await call(client.from('shows').select('id'), refusal('40P01', 400), Response.json([]))).at(-1), 1)
})

test('a caller\'s own signal still ends a request, and is not called a timeout', async (t) => {
  const { client } = silentService(t)
  const { error } = await client.from('shows').select('id').abortSignal(AbortSignal.abort())
  assert.doesNotMatch(error.message, /did not answer in time/)
})

test('asking Auth whose session this is ends too, and reads as "could not be checked", never as signed out', async (t) => {
  const { seen, limits, client } = silentService(t)
  const { data, error } = await client.auth.getUser('a.fixture.token')
  assert.equal(data.user, null)
  assert.ok(isAuthRetryableFetchError(error), 'what lib/supabase/server.ts and the proxy take for an outage')
  assert.match(error.message, /did not answer in time/)
  assert.equal(seen.length, 1)
  await assert.rejects(limitedFetch(`${BASE}/auth/v1/.well-known/jwks.json`), { name: 'AbortError' })
  assert.deepEqual([...new Set(limits)], [SESSION_CHECK_LIMIT_MS])
  assert.ok(SESSION_CHECK_LIMIT_MS < 25_000, 'a page is not worth waiting longer for')
})

test('sign-in requests get no limit here', async (t) => {
  const { seen } = silentService(t)
  void limitedFetch(`${BASE}/auth/v1/token?grant_type=refresh_token`, { method: 'POST' })
  void limitedFetch(`${BASE}/auth/v1/user`, { method: 'PUT' })
  assert.deepEqual(seen.map(({ signal }) => signal), [undefined, undefined])
})

test('the server clients and the proxy use the limit, and the client that only signs in does not', () => {
  const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
  for (const file of ['lib/supabase/server.ts', 'lib/supabase/admin.ts']) assert.match(source(file), /isDemoMode\(\) \? demoFetch : (?:heading \? withHeading\(heading\) : )?limitedFetch/, file)
  assert.match(source('lib/supabase/proxy.ts'), /sessionRenewal\(limitedFetch\)/)
  assert.doesNotMatch(source('lib/supabase/link-session.ts'), /limitedFetch/)
})
