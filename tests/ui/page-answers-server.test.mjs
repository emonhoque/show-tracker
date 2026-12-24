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
      'next/headers': "export const headers = async () => new Headers({ 'user-agent': globalThis.pageAgent ?? '', ...(globalThis.pageTapped && { 'sec-fetch-dest': 'empty' }), ...(globalThis.pageAhead && { 'x-show-tracker-frame': '1' }) })",
      'next/server': 'export const connection = async () => { globalThis.dynamicRender = true }; export class NextRequest extends Request {}',
      '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => ({ user: globalThis.pageUser }); export const claimedMemberId = async () => globalThis.pageUser?.id ?? null',
      '@/lib/page-answers': 'export function PageAnswersProvider() {}',
      '@/lib/tab-answers': "export const FRAME_HEADER = 'x-show-tracker-frame'",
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

test('the page knows a phone from a wider screen, which arranges pages in ways the server cannot know', async () => {
  globalThis.pageUser = ANN
  const agents = { 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) Version/26.1 Mobile/15E148 Safari/604.1': true, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.1 Safari/605.1.15': false, '': false }
  for (const [agent, phone] of Object.entries(agents)) {
    globalThis.pageAgent = agent
    assert.equal((await answersOf([])).phone, phone, agent)
  }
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
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
  await settle()
  t.mock.timers.tick(800)
  // Held back no longer: the page's frame is sent, without answers, and the content follows once the slow read is given up.
  const { fallback, children: content } = await answer
  assert.deepEqual([fallback.props.answers, fallback.props.children, fallback.props.member], [{}, 'the page', ANN.id])
  const followed = content.type(content.props)
  await settle()
  t.mock.timers.tick(2500)
  assert.deepEqual((await followed).props.answers, { '/api/fine': '1' })
})

test('a page opened by a tap does not wait: its answers follow it, and what depends on one follows that one', async (t) => {
  globalThis.pageUser = ANN
  globalThis.pageTapped = true
  t.after(() => { globalThis.pageTapped = false })
  let answerShow
  const then = (show) => [{ url: `/api/series/${show.series}`, handler: async () => new Response('{"days":3}') }]
  const page = await PageAnswers({ children: 'the page', reads: [
    { url: '/api/shows/a', handler: () => new Promise((resolve) => { answerShow = resolve }), then },
    { url: '/api/refused', handler: async () => new Response('{}', { status: 401 }) },
  ] })
  assert.deepEqual([page.props.children, page.props.member, page.props.answers], ['the page', ANN.id, {}])
  assert.equal(await page.props.later['/api/refused'], null)
  answerShow(new Response('{"series":"s1"}'))
  const show = await page.props.later['/api/shows/a']
  assert.equal(show.text, '{"series":"s1"}')
  assert.deepEqual(await show.more['/api/series/s1'], { text: '{"days":3}' })
  globalThis.pageUser = null
  assert.equal(await PageAnswers({ reads: [], children: 'the page' }), 'the page')
})

test('what depends on an answer is read after it, and only when there is one', async () => {
  globalThis.pageUser = ANN
  const handler = (body, status = 200) => async () => new Response(JSON.stringify(body), { status })
  const then = (show) => [{ url: `/api/series/${show.series}`, handler: handler({ days: 3 }) }]
  assert.deepEqual((await answersOf([{ url: '/api/shows/a', handler: handler({ series: 's1' }), then }])).answers, { '/api/shows/a': '{"series":"s1"}', '/api/series/s1': '{"days":3}' })
  assert.deepEqual((await answersOf([{ url: '/api/shows/a', handler: handler({ series: 's1' }, 500), then }])).answers, {})
})

test('a frame fetched ahead of its opening reads nothing', async (t) => {
  globalThis.pageUser = ANN
  globalThis.pageTapped = globalThis.pageAhead = true
  t.after(() => { globalThis.pageTapped = globalThis.pageAhead = false })
  let reads = 0
  const page = await PageAnswers({ children: 'the page', reads: [{ url: '/api/a', handler: async () => { reads += 1; return new Response('1') } }] })
  assert.deepEqual([page.props.member, page.props.answers, page.props.later, reads], [ANN.id, {}, undefined, 0])
})
