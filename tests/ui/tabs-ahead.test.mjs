// The pages behind the tabs are ready before they are opened (lib/tabs-ahead.ts): their frames are fetched in a quiet moment and marked as
// such, a press asks for the page's data in one request that meets the page's own, and without a frame the tab is an ordinary link that
// asks for its whole page. The real module in jsdom, a stand-in router, stubbed fetch. All data is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/ui/route-harness.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'

const root = new URL('../../', import.meta.url)
const ANN = '10000000-0000-4000-8000-0000000000a1'
delete globalThis.BroadcastChannel
const { window, restore } = installDom({ url: 'http://localhost/' })
globalThis.requestIdleCallback = (work) => work()
Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true })
Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true })

let sent = []
let answer = () => new Response('')
window.fetch = async (input, init) => {
  const url = new URL(String(input), 'http://localhost/')
  sent.push(`${url.pathname}${new Headers(init?.headers).has('x-show-tracker-frame') ? ' frame' : ''}`)
  return answer(url)
}
globalThis.fetch = (...call) => window.fetch(...call)
const { act, createElement } = await import('react')
const { createRoot } = await import('react-dom/client')
const memory = await import(new URL('lib/page-answers.tsx', root).href)
const tabs = await import(new URL('lib/tabs-ahead.ts', root).href)
const reactRoot = createRoot(window.document.getElementById('root'))
await act(async () => { reactRoot.render(createElement(memory.AnswerMemory, { account: ANN })) })
test.after(async () => { await act(() => reactRoot.unmount()); restore() })

const rsc = (path, headers = {}) => window.fetch(`${path}?_rsc=x`, { headers: { rsc: '1', ...headers } })
let asked = []
Object.defineProperty(globalThis, 'matchMedia', { value: () => ({ matches: false }), configurable: true })
window.matchMedia = globalThis.matchMedia
/** A finger lands on a link and lifts; `slot` is where the link stands. */
function press(href, { slot = 'app-navigation', events = ['pointerdown', 'click'] } = {}) {
  const holder = window.document.body.appendChild(window.document.createElement('nav'))
  if (slot) holder.dataset.slot = slot
  holder.innerHTML = `<a href="${href}"><span>x</span></a>`
  holder.addEventListener('click', (event) => event.preventDefault())
  for (const type of events) holder.querySelector('span').dispatchEvent(new window.Event(type, { bubbles: true, cancelable: true }))
  holder.remove()
}
/** Next's router: a page asked for ahead is fetched like an opened one. */
const router = { prefetch(href) { asked.push(href); void rsc(href) } }

test('the frames of the other tabs are fetched once the page has settled, marked as frames, and not again while they last', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  const settle = async () => { t.mock.timers.tick(1000); for (let i = 0; i < 20; i += 1) await Promise.resolve() }
  press('/shows')
  assert.deepEqual(sent, [], 'nothing before the navigation is there')
  let end = tabs.keepTabsReady(router, ANN)
  press('/shows')
  await Promise.resolve()
  assert.deepEqual([asked, sent], [['/shows'], ['/shows']], 'no frame yet: the whole page, as soon as the finger lands')
  sent = []; asked = []
  await settle()
  assert.deepEqual(sent, ['/music frame', '/profile frame'], 'Shows was just fetched whole')
  end(); end = tabs.keepTabsReady(router, ANN)
  await settle()
  assert.equal(sent.length, 2)
  t.mock.timers.tick(25 * 60_000)
  end(); end = tabs.keepTabsReady(router, ANN)
  await settle()
  assert.deepEqual(sent.slice(2), ['/shows frame', '/music frame', '/profile frame'], 'about to expire')

  // The page on screen is read again: the router drops what it had, so the frames are fetched anew.
  sent = []
  await rsc('/')
  await settle()
  assert.deepEqual(sent, ['/', '/shows frame', '/music frame', '/profile frame'])
  end()
  sent = []
  await settle()
  assert.deepEqual(sent, [])
})

test('a press asks for the page\'s data in one request, which meets the page\'s own; what is missing the page asks for itself', async () => {
  const end = tabs.keepTabsReady(router, ANN)
  answer = (url) => url.pathname === '/api/page-answers'
    ? new Response('/api/shows/upcoming\n[{"id":"s1"}]\n') : Response.json({ own: true })
  sent = []; asked = []
  press('/shows')
  const [upcoming, past] = await Promise.all(['/api/shows/upcoming?v=1', '/api/shows/past?page=1&limit=20&sort=latest&group=1&months=1'].map(async (url) => (await window.fetch(url)).json()))
  assert.deepEqual([upcoming, past], [[{ id: 's1' }], { own: true }])
  assert.deepEqual([asked, sent], [[], ['/api/page-answers', '/api/shows/past']])
  end()
})

test('a link\'s own small prefetch is not a frame, and saving data turns fetching ahead off', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() + 60 * 60_000 })
  await rsc('/shows', { 'next-router-prefetch': '1' })
  Object.defineProperty(window.navigator, 'connection', { value: { saveData: true }, configurable: true })
  const end = tabs.keepTabsReady(router, ANN)
  asked = []
  t.mock.timers.tick(1000)
  assert.deepEqual(asked, [])
  press('/shows')
  assert.deepEqual(asked, ['/shows'])
  end()
})

test('in a page a touch may be the beginning of a scroll: only the finished tap asks', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 3 * 60 * 60_000 })
  Object.defineProperty(window.navigator, 'connection', { value: undefined, configurable: true })
  const end = tabs.keepTabsReady(router, ANN)
  await rsc('/music')
  sent = []; asked = []
  press('/music', { slot: null, events: ['pointerdown'] })
  press('/shows/a-show', { slot: null })
  assert.deepEqual([asked, sent], [[], []])
  press('/music', { slot: null })
  await new Promise((resolve) => setTimeout(resolve, 5))
  assert.deepEqual(sent, ['/api/page-answers'])
  end()
})
