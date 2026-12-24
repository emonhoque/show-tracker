// The server half of a page's answers (lib/page-answers.server.tsx): the routes' own GET handlers run for the page's member, and
// whatever does not answer 200 in time is left for the component to read. Stubbed session; no network. All data is synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'

const root = new URL('../../', import.meta.url)
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      'server-only': '',
      'next/server': 'export const connection = async () => { globalThis.dynamicRender = true }; export class NextRequest extends Request {}',
      '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => ({ user: globalThis.pageUser })',
      '@/lib/page-answers': 'export function PageAnswersProvider() {}',
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    return next(specifier, context)
  },
  load: (url, context, next) => url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context),
})
const { PageAnswers } = await import('../../lib/page-answers.server.tsx')
const ANN = { id: '10000000-0000-4000-8000-0000000000a1' }
const answersOf = async (reads) => (await PageAnswers({ reads, children: 'the page' })).props

test('a page gets its routes\' exact JSON, for the member of this request, and is never made at build time', async () => {
  globalThis.pageUser = ANN
  globalThis.dynamicRender = false
  const asked = []
  const handler = async (request, { params }) => { asked.push([new URL(request.url).pathname + new URL(request.url).search, await params]); return new Response('{"b":1, "a":"é"}') }
  const props = await answersOf([{ url: '/api/shows/x?view=1', handler, params: { id: 'x' } }])
  assert.deepEqual(asked, [['/api/shows/x?view=1', { id: 'x' }]])
  assert.deepEqual(props.answers, { '/api/shows/x?view=1': '{"b":1, "a":"é"}' })
  assert.equal(props.member, ANN.id)
  assert.ok(Math.abs(Date.now() - props.at) < 1000)
  assert.equal(props.children, 'the page')
  assert.ok(globalThis.dynamicRender)
})

test('without a session the page holds nothing', async () => {
  globalThis.pageUser = null
  assert.equal(await PageAnswers({ reads: [{ url: '/api/a', handler: async () => new Response('{}') }], children: 'the page' }), 'the page')
})

test('a read that is refused, breaks or is too slow is left out, and the others stay', async (t) => {
  globalThis.pageUser = ANN
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const answer = answersOf([
    { url: '/api/refused', handler: async () => new Response('{}', { status: 403 }) },
    { url: '/api/missing', handler: async () => new Response('{}', { status: 404 }) },
    { url: '/api/broken', handler: async () => { throw new Error('synthetic') } },
    { url: '/api/slow', handler: () => new Promise(() => {}) },
    { url: '/api/fine', handler: async () => new Response('1') },
  ])
  for (let i = 0; i < 20; i++) await Promise.resolve()
  t.mock.timers.tick(2500)
  assert.deepEqual((await answer).answers, { '/api/fine': '1' })
})

test('what depends on an answer is read after it, and only when there is one', async () => {
  globalThis.pageUser = ANN
  const handler = (body, status = 200) => async () => new Response(JSON.stringify(body), { status })
  const then = (show) => [{ url: `/api/series/${show.series}`, handler: handler({ days: 3 }) }]
  assert.deepEqual((await answersOf([{ url: '/api/shows/a', handler: handler({ series: 's1' }), then }])).answers, { '/api/shows/a': '{"series":"s1"}', '/api/series/s1': '{"days":3}' })
  assert.deepEqual((await answersOf([{ url: '/api/shows/a', handler: handler({ series: 's1' }, 500), then }])).answers, {})
})
