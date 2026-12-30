// An evaluation an answer starts belongs to the platform's after(): left running on its own it is frozen with the function once the
// answer is sent, and fails in another request's log ("Could not evaluate badges", production, December 2026).
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const SHOW = '10000000-0000-4000-8000-000000000001'
const events = []
globalThis.afterAnswerTest = { queue: [], events, inRequest: true, fail: false }
const reads = { shows: { date_time: '2020-01-01T17:00:00Z' } }
globalThis.afterAnswerTest.session = { user: { id: 'member' }, supabase: {
  from: (table) => { const query = new Proxy({}, { get: (_, name) => (name === 'then' ? (resolve) => resolve({ data: reads[table], error: null }) : () => query) }); return query },
  rpc: async (name) => { if (name === 'my_features') return { data: { badges: globalThis.afterAnswerTest.badges ?? 'on' }, error: null }; events.push(name); return { data: { id: 'saved' }, error: null } },
} }
const stubs = {
  'server-only': '',
  'next/server': `export { NextResponse, NextRequest } from ${JSON.stringify(new URL('node_modules/next/server.js', root).href)}
    export const after = (work) => { if (!globalThis.afterAnswerTest.inRequest) throw new Error('outside a request'); globalThis.afterAnswerTest.queue.push(work) }`,
  '@/lib/active-member.server': 'export const getActiveMember = async () => globalThis.afterAnswerTest.session',
  '@/lib/badges': `export const evaluateAndUnlockBadges = async (id, years, now, origin) => { const t = globalThis.afterAnswerTest
    t.events.push(['evaluate', id, years, origin]); if (t.fail) throw new Error('fetch failed') }
    export const recentEvaluations = { covered: () => false }`,
}
registerHooks({ resolve(specifier, context, next) { return stubResolution(stubs, specifier) ?? next(specifier, context) } })
const single = await import(new URL('app/api/rsvp/route.ts', root).href)
const batch = await import(new URL('app/api/rsvp/batch/route.ts', root).href)
const { afterAnswer } = await import(new URL('lib/after-answer.ts', root).href)

const post = (body) => new Request('http://test.local/', { method: 'POST', body: JSON.stringify(body) })
const reset = (over = {}) => { events.length = 0; Object.assign(globalThis.afterAnswerTest, { queue: [], inRequest: true, fail: false, ...over }) }

for (const [name, route, body] of [['one answer', single, { show_id: SHOW, status: 'going' }], ['a batch of past shows', batch, { show_ids: [SHOW], status: 'going' }]]) {
  test(`${name}: the evaluation is handed to after() and starts only once the answer is made`, async () => {
    reset()
    const response = await route.POST(post(body))
    assert.equal(response.status, 200)
    assert.deepEqual(events, ['set_my_rsvp'], 'nothing is evaluated before the answer')
    assert.equal(globalThis.afterAnswerTest.queue.length, 1)
    await globalThis.afterAnswerTest.queue[0]()
    assert.deepEqual(events.at(-1), ['evaluate', 'member', [2020], 'rsvp'])
  })
}

test('a failure after the answer is logged by name and never thrown; outside a request the work simply runs', async (t) => {
  const log = t.mock.method(console, 'error', () => {})
  reset({ inRequest: false })
  let done
  const finished = new Promise((resolve) => { done = resolve })
  afterAnswer('Test work', async () => { done(); throw new Error('fetch failed') })
  await finished
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(log.mock.calls.map((call) => call.arguments), [['Test work failed after the answer:', 'fetch failed']])
})

test('no route leaves an evaluation running on its own', () => {
  const routes = readdirSync(new URL('app/api', root), { recursive: true }).filter((file) => String(file).endsWith('route.ts'))
  for (const file of routes) {
    const source = readFileSync(new URL(`app/api/${String(file).replaceAll('\\', '/')}`, root), 'utf8')
    for (const line of source.split('\n').filter((text) => /evaluateAndUnlockBadges\(/.test(text))) {
      assert.match(line, /await evaluateAndUnlockBadges\(|afterAnswer\(.*=> evaluateAndUnlockBadges\(/, `${file}: ${line.trim()}`)
    }
  }
})
