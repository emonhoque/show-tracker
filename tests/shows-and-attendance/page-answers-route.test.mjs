// The one request a tab's page makes when its frame is already there (app/api/page-answers): the routes' own answers, a line for each as
// it arrives, for a signed-in member and the three known pages only. Stubbed routes, no network. All data is synthetic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const route = (name) => `export const GET = (request) => globalThis.routes[${JSON.stringify(name)}]?.(request) ?? Response.json({ from: ${JSON.stringify(name)}, asked: request.url.replace('http://page.internal', '') })`
const stubs = {
  'server-only': '',
  'next/headers': 'export const headers = async () => new Headers()',
  '@/lib/page-answers': 'export function PageAnswersProvider() {}',
  '@/lib/supabase/server': 'export const claimedMemberId = async () => globalThis.member; export const sharingSession = (run) => run(); export const memberCheckFailed = async () => Boolean(globalThis.authDown); export const getAuthenticatedUser = async () => ({ user: null })',
  ...Object.fromEntries(['costs/shows', 'profile', 'profile/expense-visibility', 'profile/overview', 'releases', 'shows/past', 'shows/upcoming'].map((name) => [`@/app/api/${name}/route`, route(name)])),
}
registerHooks({
  resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? (specifier === '@/lib/page-answers.server'
    ? { shortCircuit: true, url: new URL('lib/page-answers.server.tsx', root).href } : next(specifier === 'next/server' ? 'next/server.js' : specifier, context)),
  load: (url, context, next) => url === new URL('lib/page-answers.server.tsx', root).href ? transpileTsx(url) : next(url, context),
})
const { NextRequest } = await import('next/server.js')
const { GET } = await import(new URL('app/api/page-answers/route.ts', root).href)
const ask = (query) => GET(new NextRequest(`http://localhost/api/page-answers?${query}`))
const lines = async (response) => (await response.text()).split(/\n(?=\/api)|\n$/).filter(Boolean).map((answer) => answer.split('\n'))

test.beforeEach(() => { globalThis.member = 'ann'; globalThis.routes = {} })

test('each answer of the page has its line, with the address the page asks for; what fails has none', async () => {
  globalThis.routes['shows/past'] = () => new Response('{}', { status: 500 })
  const response = await ask('page=%2Fshows')
  assert.deepEqual([response.status, response.headers.get('cache-control')], [200, 'private, no-store'])
  assert.deepEqual(await lines(response), [['/api/shows/upcoming', '{"from":"shows/upcoming","asked":"/api/shows/upcoming"}']])
  const profile = await lines(await ask('page=%2Fprofile&sections=1'))
  assert.deepEqual(profile.map(([url, text]) => [url === JSON.parse(text).asked, JSON.parse(text).from]).sort(),
    ['costs/shows', 'profile', 'profile/expense-visibility', 'profile/overview'].map((name) => [true, name]))
  assert.ok(profile.some(([url]) => url === '/api/profile/overview?sections=1'))
})

test('an answer is sent as soon as it is there', async () => {
  let arrive
  globalThis.routes['shows/upcoming'] = () => new Promise((resolve) => { arrive = resolve })
  const reader = (await ask('page=%2Fshows')).body.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value), /^\/api\/shows\/past/)
  arrive(Response.json([]))
  assert.equal(new TextDecoder().decode((await reader.read()).value), '/api/shows/upcoming\n[]\n')
  assert.equal((await reader.read()).done, true)
})

test('nobody signed in reads nothing, and no other page is known', async () => {
  let reads = 0
  globalThis.routes['shows/upcoming'] = () => { reads += 1; return Response.json([]) }
  globalThis.member = null
  assert.equal((await ask('page=%2Fshows')).status, 401)
  globalThis.authDown = true
  assert.equal((await ask('page=%2Fshows')).status, 503, 'nobody could say who is asking: not "signed out"')
  globalThis.authDown = false
  assert.equal(reads, 0)
  globalThis.member = 'ann'
  for (const page of ['', '/', '/profile/settings', '/member/ben']) assert.equal((await ask(`page=${encodeURIComponent(page)}`)).status, 400)
})
