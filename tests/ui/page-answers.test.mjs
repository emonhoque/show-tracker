// The answers a page is given with itself, and the ones this tab keeps (lib/page-answers.tsx): used once instead of a second request,
// shown again only while they are read again, and gone with any change, a sign-out, an expired session or another member.
// The real module in jsdom, stubbed fetch, no network. All data is synthetic.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement, useEffect } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { transpileTsx } from '../helpers/app/tsx-loader.mjs'

const root = new URL('../../', import.meta.url)
const inRepo = (url) => url.startsWith(root.href) && !url.includes('/node_modules/') && /\.tsx?(?:\?|$)/.test(url)
registerHooks({
  resolve(specifier, context, next) {
    const own = specifier.startsWith('@/') ? new URL(specifier.slice(2), root) : specifier.startsWith('.') && inRepo(context.parentURL ?? '') ? new URL(specifier, context.parentURL) : null
    if (own) for (const end of ['.tsx', '.ts']) {
      const url = new URL(own.href + end)
      if (existsSync(url)) return { shortCircuit: true, url: url.href }
    }
    return next(specifier, context)
  },
  load: (url, context, next) => inRepo(url) ? transpileTsx(url, { es2022: true }) : next(url, context),
})
const ANN = '10000000-0000-4000-8000-0000000000a1', BEN = '10000000-0000-4000-8000-0000000000b2'
const URL_A = '/api/shows/upcoming', URL_B = '/api/profile'

// One tab for the whole file, as in the browser: the module watches its window's fetch once.
const { window, restore } = installDom({ url: 'http://localhost/' })
let answers = {}, requests = []
const inits = []
window.fetch = async (input, init) => {
  const path = typeof input === 'string' ? input : input.url
  requests.push(`${init?.method ?? 'GET'} ${path}`)
  inits.push(init)
  const answer = answers[path]
  return typeof answer === 'function' ? answer() : new Response(JSON.stringify(answer ?? {}), { status: 200 })
}
const { createRoot } = await import('react-dom/client')
const memory = await import(new URL('lib/page-answers.tsx', root).href)
const reactRoot = createRoot(window.document.getElementById('root'))
test.after(async () => { await act(() => reactRoot.unmount()); restore() })

/** The tab with nobody signed in and nothing kept; `given` is what its requests are answered with. */
async function tab(_t, given = {}) {
  answers = given
  requests = []
  const render = (tree) => act(async () => { reactRoot.render(tree) })
  const signIn = (id) => render(createElement(memory.AnswerMemory, { account: id }))
  await render(null)
  await signIn(null)
  memory.forgetAnswers()
  /** What a component standing on `url` can show first. */
  const seen = []
  function Reader({ url }) { seen.push(memory.useFirstAnswer(url)); return null }
  const page = (member, texts, url, at = Date.now()) => createElement(memory.PageAnswersProvider, { member, at, answers: texts }, createElement(Reader, { url }))
  const first = async (tree) => { seen.length = 0; await render(null); await render(tree); return seen[0] }
  return { ...memory, window, render, signIn, requests, page, first }
}

test('a page\'s own answer is there at the first render and needs no request', async (t) => {
  const app = await tab(t)
  assert.deepEqual(await app.first(app.page(ANN, { [URL_A]: '[{"id":"s1"}]' }, URL_A)), { data: [{ id: 's1' }], current: true })
  assert.deepEqual(app.requests, [])
  assert.equal(await app.first(app.page(ANN, { [URL_A]: '[]' }, '/api/other')), null, 'an address it was not given is read')
})

test('every request names the member its page was made for, keeps what it carried, and a refusal for another member loads the page again', async (t) => {
  const app = await tab(t)
  await app.signIn(ANN)
  const sent = [], send = answers
  answers = { ...send, '/api/rsvp': () => new Response('{}', { status: 412, headers: { 'x-show-tracker-other-member': '1' } }) }
  await window.fetch('/api/merch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
  await window.fetch('/_next?_rsc=1', { headers: { RSC: '1' } })
  await window.fetch('https://elsewhere.example/x')
  sent.push(...inits.slice(-3).map((init) => [new Headers(init?.headers).get('x-show-tracker-member'), new Headers(init?.headers).get('content-type') ?? new Headers(init?.headers).get('rsc')]))
  assert.deepEqual(sent, [[ANN, 'application/json'], [ANN, '1'], [null, null]], 'no other site is told')
  app.answerKeeper(URL_A)([1])
  assert.deepEqual(app.keptAnswer(URL_A), [1])
  await window.fetch('/api/rsvp', { method: 'POST' })
  assert.equal(app.keptAnswer(URL_A), null)
  await app.signIn(null)
})

test('the same page put back by the router shows what is kept, and reads it again', async (t) => {
  const app = await tab(t)
  const texts = { [URL_A]: '[1]' }
  assert.equal((await app.first(app.page(ANN, texts, URL_A))).current, true)
  assert.deepEqual(await app.first(app.page(ANN, texts, URL_A)), { data: [1], current: false })
  app.answerKeeper(URL_A)([1, 2])
  assert.deepEqual(await app.first(app.page(ANN, texts, URL_A)), { data: [1, 2], current: false }, 'the newer answer, never the page\'s old one')
})

test('a page that took long to arrive is shown and read again', async (t) => {
  const app = await tab(t)
  assert.equal((await app.first(app.page(ANN, { [URL_A]: '[]' }, URL_A, Date.now() - 60_000))).current, false)
})

test('any change empties what is kept: as it is sent, and again once it is answered', async (t) => {
  let answered
  const app = await tab(t, { '/api/rsvps': () => new Promise((resolve) => { answered = () => resolve(new Response('{}')) }) })
  await app.signIn(ANN)
  app.answerKeeper(URL_A)([1])
  app.answerKeeper(URL_B)({ id: ANN })
  const sent = app.window.fetch('/api/rsvps', { method: 'POST' })
  assert.deepEqual([app.keptAnswer(URL_A), app.keptAnswer(URL_B)], [null, null])
  // Read while the change was under way: it may hold either state, so it goes too.
  app.answerKeeper(URL_A)([1])
  assert.deepEqual(app.keptAnswer(URL_A), [1])
  answered()
  await sent
  assert.equal(app.keptAnswer(URL_A), null)
})

test('a read that was under way when something changed is shown but not kept', async (t) => {
  const app = await tab(t)
  await app.signIn(ANN)
  const keep = app.answerKeeper(URL_A)
  await app.window.fetch('/api/goals', { method: 'DELETE' })
  assert.equal(keep(['from before the change']), true)
  assert.equal(app.keptAnswer(URL_A), null)
})

test('a failed change empties it as well: the server may have saved it', async (t) => {
  const app = await tab(t, { '/api/merch': () => Promise.reject(new TypeError('network')) })
  await app.signIn(ANN)
  app.answerKeeper(URL_A)([1])
  await assert.rejects(app.window.fetch('/api/merch', { method: 'PATCH' }), /network/)
  assert.equal(app.keptAnswer(URL_A), null)
})

test('plain reads, another site and the app\'s own housekeeping leave it alone', async (t) => {
  const app = await tab(t)
  await app.signIn(ANN)
  app.answerKeeper(URL_A)([1])
  await app.window.fetch(URL_B)
  await app.window.fetch('/api/badges/evaluate', { method: 'POST' })
  await app.window.fetch('/api/notifications/read', { method: 'POST' })
  await app.window.fetch('/', { method: 'OPTIONS' }) // a Vercel Preview's toolbar
  await app.window.fetch('/', { method: 'HEAD' })
  await app.window.fetch('https://images.example/upload', { method: 'PUT' })
  assert.deepEqual(app.keptAnswer(URL_A), [1])
  await app.window.fetch('/api/badges/evaluate-all', { method: 'POST' })
  assert.equal(app.keptAnswer(URL_A), null, 'only exactly those addresses')
})

test('another member never sees it: sign-out, an expired session, and a page made for someone else', async (t) => {
  const app = await tab(t, { [URL_B]: () => new Response('{}', { status: 401 }) })
  const keepOne = async () => { await app.signIn(ANN); app.answerKeeper(URL_A)(['Ann']); assert.deepEqual(app.keptAnswer(URL_A), ['Ann']) }
  await keepOne()
  await app.signIn(null)
  assert.equal(app.keptAnswer(URL_A), null, 'signed out')
  app.answerKeeper(URL_A)(['late'])
  assert.equal(app.keptAnswer(URL_A), null, 'nothing is kept while nobody is signed in')

  await keepOne()
  await app.window.fetch(URL_B)
  assert.equal(app.keptAnswer(URL_A), null, 'the session has ended')

  await keepOne()
  answers[URL_B] = () => new Response('{}', { status: 403, headers: { 'x-show-tracker-account': 'suspended' } })
  await app.window.fetch(URL_B)
  assert.equal(app.keptAnswer(URL_A), null, 'suspended')

  await keepOne()
  await app.render(app.page(BEN, { [URL_B]: '{"id":"ben"}' }, URL_B))
  assert.equal(app.keptAnswer(URL_A), null, 'Ann\'s answers are gone')
  assert.deepEqual(app.keptAnswer(URL_B), { id: 'ben' }, 'and Ben has his own')
})

test('what must be right at this minute is kept for ten minutes, a page\'s own lists for longer, and never more than a bounded number', async (t) => {
  const app = await tab(t)
  await app.signIn(ANN)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const DAYS = '/api/series/x/festival'
  app.window.localStorage.clear() // the session that ended in the test before left its time there, for the other tabs
  for (const url of [URL_A, URL_B, DAYS]) app.answerKeeper(url)([1])
  assert.deepEqual([app.window.localStorage.length, app.window.sessionStorage.length], [0, 0])
  t.mock.timers.tick(10 * 60_000 + 1)
  assert.deepEqual([URL_A, URL_B, DAYS].map((url) => app.keptAnswer(url)), [[1], [1], null])
  t.mock.timers.tick(4 * 60 * 60_000)
  assert.deepEqual([URL_A, URL_B].map((url) => app.keptAnswer(url)), [[1], null], 'what may stay on the device (lib/kept/policy.ts) stays here as long')
  for (let i = 0; i < 310; i++) app.answerKeeper(`/api/shows/${i}`)(i)
  assert.equal(app.keptAnswer('/api/shows/0'), null)
  assert.equal(app.keptAnswer('/api/shows/309'), 309)
})

test('a change leaves what it cannot have touched: new music after an answer to a show, everything after another theme', async (t) => {
  const app = await tab(t)
  await app.signIn(ANN)
  const MUSIC = '/api/releases?days=30&weeks=13'
  const both = () => [MUSIC, URL_A].map((url) => app.keptAnswer(url) !== null)
  app.answerKeeper(MUSIC)([1])
  app.answerKeeper(URL_A)([1])
  await app.window.fetch('/api/profile/preferences', { method: 'PATCH' })
  assert.deepEqual(both(), [true, true])
  app.answerKeeper('/api/badges?acknowledge=false')([1])
  await app.window.fetch('/api/badges/reveals', { method: 'POST' })
  assert.deepEqual([...both(), app.keptAnswer('/api/badges?acknowledge=false')], [true, true, null], 'a medal that was looked at changes the badges alone')
  await app.window.fetch('/api/rsvp', { method: 'POST' })
  assert.deepEqual(both(), [true, false])
  await app.window.fetch('/api/releases/r1/apple-music', { method: 'POST' })
  assert.deepEqual(both(), [false, false])
})

test('a page the server drew without an answer is taken over without it, though the tab has one; after a tap it is shown', async (t) => {
  const app = await tab(t)
  await app.signIn(ANN)
  app.answerKeeper(URL_A)([1])
  assert.equal(await app.first(app.page(ANN, {}, URL_A)), null)
  function Reader() { seen.push(app.useFirstAnswer(URL_A)); return null }
  const seen = []
  await app.render(createElement(app.PageAnswersProvider, { tapped: true, member: ANN, at: Date.now(), answers: {} }, createElement(Reader)))
  assert.deepEqual(seen[0], { data: [1], current: false })
})

test('a page that shows an older answer says so when it cannot be read again, until it can or another page is opened', async (t) => {
  const app = await tab(t, { [URL_A]: () => new Response('{}', { status: 503 }) })
  await app.signIn(ANN)
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const kept = Date.now()
  let since
  function Notice() { since = app.useUnconfirmedSince(); return null }
  await app.render(createElement('div', null, createElement(app.AnswerMemory, { account: ANN }), createElement(Notice)))
  app.answerKeeper(URL_A)([1])
  const ask = () => act(async () => { await app.window.fetch(URL_A).catch(() => {}) })
  app.keptAnswer(URL_A)
  await ask()
  assert.equal(since, null, 'a minute-old answer is not worth a word')
  t.mock.timers.tick(24 * 60 * 60_000)
  app.keptAnswer(URL_A)
  await ask()
  assert.equal(since, kept)
  await act(async () => app.forgetUnconfirmed())
  assert.equal(since, null, 'another page')
  answers = { [URL_A]: () => Promise.reject(new TypeError('network')) }
  await ask()
  assert.equal(since, kept)
  answers = { [URL_A]: [2] }
  await ask()
  assert.equal(since, null)
})

test('the keeper says whether an answer differs from the one already shown', async (t) => {
  const app = await tab(t)
  await app.signIn(ANN)
  assert.equal(app.answerKeeper(URL_A)([1]), true)
  assert.equal(app.answerKeeper(URL_A)([1]), false)
  assert.equal(app.answerKeeper(URL_A)([2]), true)
})

/** A page opened by a tap: its answers come after it. `asked` is the component's own request, made as the page appears. */
async function opened(app, later, url, { member = ANN, signal } = {}) {
  let response
  function Asks() { useEffect(() => { response = app.window.fetch(url, { signal }); response.catch(() => {}) }, []); return null }
  await app.render(createElement(memory.PageAnswersProvider, { member, at: Date.now(), answers: {}, later }, createElement(Asks)))
  return { asked: response }
}

test('after a tap, a component\'s own request is met by the answer on its way to the page', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const app = await tab(t)
  await app.signIn(ANN)
  let arrive
  const later = { [URL_A]: new Promise((resolve) => { arrive = resolve }) }
  const { asked } = await opened(app, later, `${URL_A}?v=0`)
  arrive({ text: '[{"id":"s1"}]', more: { '/api/series/x': Promise.resolve({ text: '{"days":3}' }) } })
  assert.deepEqual(await (await asked).json(), [{ id: 's1' }])
  assert.deepEqual(await (await app.window.fetch('/api/series/x')).json(), { days: 3 })
  assert.deepEqual(app.requests, [], 'nothing was sent')
  await app.render(null)
  t.mock.timers.tick(2000)
  await (await opened(app, later, URL_A)).asked
  assert.deepEqual(app.requests, [`GET ${URL_A}`], 'the same page put back later asks again')
})

test('an answer on its way is not used once something was changed, nor when it could not be read, nor for another member', async (t) => {
  const app = await tab(t, { [URL_A]: ['new'], [URL_B]: { fresh: true } })
  await app.signIn(ANN)
  let arrive
  const { asked } = await opened(app, { [URL_A]: new Promise((resolve) => { arrive = resolve }), [URL_B]: Promise.resolve(null) }, URL_A)
  await app.window.fetch('/api/rsvp', { method: 'POST' })
  arrive({ text: '["old"]' })
  assert.deepEqual(await (await asked).json(), ['new'])
  await app.render(null)
  assert.deepEqual(await (await (await opened(app, { [URL_B]: Promise.resolve(null) }, URL_B)).asked).json(), { fresh: true })
  await app.render(null)
  await app.signIn(ANN)
  assert.deepEqual(await (await (await opened(app, { [URL_A]: Promise.resolve({ text: '["another member"]' }) }, URL_A, { member: BEN })).asked).json(), ['new'])
})

test('a request that waits for an answer ends when its page is left', async (t) => {
  const app = await tab(t)
  await app.signIn(ANN)
  const leaving = new AbortController()
  const { asked } = await opened(app, { [URL_A]: new Promise(() => {}) }, URL_A, { signal: leaving.signal })
  leaving.abort()
  await assert.rejects(asked, { name: 'AbortError' })
  assert.deepEqual(app.requests, [])
})

test('the time an API answer was given corrects a device whose clock is wrong; a page or an answer without a time says nothing', async (t) => {
  const { serverNow } = await import(new URL('lib/server-clock.ts', root).href)
  const app = await tab(t)
  await app.signIn(ANN)
  const off = () => Math.round((serverNow() - Date.now()) / 60_000)
  const dated = (minutes) => () => new Response('{}', { headers: { date: new Date(Date.now() + minutes * 60_000).toUTCString() } })
  answers = { '/api/a': dated(-120), '/api/b': dated(90), '/api/c': dated(0), '/shows': dated(600), '/api/d': {} }
  for (const [path, minutes] of [['/api/a', -120], ['/shows', -120], ['/api/d', -120], ['/api/b', 90], ['/api/c', 0]]) {
    await window.fetch(path)
    assert.equal(off(), minutes, path)
  }
})
