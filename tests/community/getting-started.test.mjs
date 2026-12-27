// FT-0380: Getting started on Home, for accounts that claim the welcome from the release on, and the installed app's one offer of
// notifications. Who gets it, what it says and ticks, that it costs no request, and that the offer is made once per device.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { act, createElement } from 'react'
import { installDom } from '../helpers/ui/jsdom-env.mjs'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const react = import.meta.resolve('react')
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
      '@/components/introduction/IntroductionStatus': 'export const useIntroductionStatus = () => globalThis.introductionStatus',
      '@/lib/notifications/push-client': `export const deviceLabel = () => 'iPhone'
        export const readPushState = async () => ({ state: globalThis.push.state, digest: null })
        export const enablePush = async (key) => { globalThis.push.asked.push(key); return globalThis.push.result }`,
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    if (specifier.startsWith('./') && context.parentURL?.startsWith(root.href) && existsSync(new URL(specifier + '.tsx', context.parentURL))) {
      return { shortCircuit: true, url: new URL(specifier + '.tsx', context.parentURL).href }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const { readAccountChecklist, startItems } = await import('../../lib/account-checklist.ts')
const { GETTING_STARTED_SINCE, isNewMember } = await import('../../lib/introduction.ts')
const source = (path) => readFileSync(new URL(path, root), 'utf8')
const NOTHING = { going: false, history: false }

/** The member's own account as the page read it once, for a member who never answered Going. */
const account = ({ claimed = null, dismissed = null, avatar = null } = {}) => Promise.resolve({
  profile: { avatar_url: avatar, bio: null }, preferences: { introduction_claimed_at: claimed, account_checklist_dismissed_at: dismissed },
})
const NEVER = Promise.resolve(false)

test('only an account that claimed the welcome from the release on is a new member', () => {
  assert.equal(isNewMember(GETTING_STARTED_SINCE), true)
  assert.equal(isNewMember(new Date(Date.parse(GETTING_STARTED_SINCE) - 1).toISOString()), false)
  for (const never of [null, undefined, '', 'not a date']) assert.equal(isNewMember(never), false)
})

test('a new member gets the list in place of the profile line, for no read of its own; everyone else keeps the line', async () => {
  const theirs = await readAccountChecklist(account({ claimed: GETTING_STARTED_SINCE }), NEVER, Promise.resolve(NOTHING))
  assert.deepEqual(theirs.items, [], 'never both')
  assert.deepEqual(theirs.start.map((item) => [item.label, item.href, item.done]), [
    ['Say Going to a show', '/shows', false],
    ['Add the shows you’ve already been to', '/shows/history', false],
    ['Add a photo', '/profile/settings', false],
  ])
  assert.doesNotMatch(source('lib/account-checklist.ts'), /supabase|\.from\(/i, 'it is handed what Home reads, and asks for nothing')

  const first = await readAccountChecklist(account(), NEVER, Promise.resolve(NOTHING))
  assert.deepEqual([first.items, first.start.length], [[], 3], 'already there behind the welcome, before it is claimed')

  const before = await readAccountChecklist(account({ claimed: '2026-08-01T00:00:00Z' }), NEVER, new Promise(() => {}))
  assert.equal(before.start, null, 'an established member never waits for the facts and is not onboarded again')
  assert.deepEqual(before.items.map((item) => item.id), ['photo', 'bio', 'history'])

  const closed = await readAccountChecklist(account({ claimed: GETTING_STARTED_SINCE, dismissed: GETTING_STARTED_SINCE }), NEVER, new Promise(() => {}))
  assert.deepEqual(closed, { items: [], start: [] }, 'closed for good, without waiting for the facts')
  assert.equal((await readAccountChecklist(account({ claimed: GETTING_STARTED_SINCE }), NEVER)).start, null, 'Demo Mode passes no facts and has no Getting started')
  assert.match(source('app/page.tsx'), /DEMO_UI \? undefined : Promise\.all\(\[plans, attendance\]\)/)
})

test('items tick off from what Home already knows; what could not be read is left out', () => {
  assert.deepEqual(startItems({ avatar_url: 'x' }, { going: true, history: false }).map((item) => item.done), [true, false, true])
  assert.deepEqual(startItems({ avatar_url: null }, { going: null, history: null }).map((item) => item.id), ['photo'])
  assert.deepEqual(startItems(null, { going: null, history: null }), [])
})

test('the calendar is an offer among the items: where one can be had, read only for a list that is still there, and never what keeps it', async () => {
  const facts = { going: true, history: true }
  assert.deepEqual(startItems({ avatar_url: null }, { ...facts, calendar: false }).map((item) => [item.id, item.done]), [['going', true], ['calendar', false], ['history', true], ['photo', false]])
  assert.equal(startItems(null, { ...facts, calendar: false })[1].href, '/profile/settings/calendar')
  for (const none of [undefined, null]) assert.ok(!startItems(null, { ...facts, calendar: none }).some((item) => item.id === 'calendar'))

  let reads = 0
  const read = (answer) => async () => { reads += 1; return answer() }
  const list = (own, answer) => readAccountChecklist(account(own), NEVER, Promise.resolve(NOTHING), read(answer))
  assert.equal((await list({ claimed: GETTING_STARTED_SINCE }, () => true)).start[1].done, true)
  assert.equal((await list({ claimed: GETTING_STARTED_SINCE }, () => { throw new Error('down') })).start.length, 3, 'a failed read leaves its item out')
  assert.equal(reads, 2)
  await list({ claimed: GETTING_STARTED_SINCE, dismissed: GETTING_STARTED_SINCE }, () => true)
  await list({ claimed: '2026-08-01T00:00:00Z' }, () => true)
  assert.equal(reads, 2, 'not read for a list that was closed, or for an established member')

  await withHome({}, async ({ doc, visit, labels }) => {
    await visit(startItems({ avatar_url: null }, { ...facts, calendar: false }))
    assert.ok(labels().includes('Put your shows in your calendar'))
    await visit(startItems({ avatar_url: 'x' }, { ...facts, calendar: false }))
    assert.equal(doc.querySelector('.home-start'), null, 'everything else is done')
  })
})

test('established members load none of it', () => {
  assert.match(source('components/home/NewMemberStart.tsx'), /dynamic\(\(\) => import\('\.\/GettingStarted'\)/)
  const home = source('components/home/HomeDashboard.tsx')
  assert.match(home, /result\?\.ok && result\.value\.start \? <NewMemberStart/)
  assert.doesNotMatch(home, /from '\.\/GettingStarted'/)
})

async function withHome({ standalone = false, permission = 'default', introduction = 'consumed', push = {} }, fn) {
  const { window, restore } = installDom()
  Object.assign(globalThis, { CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, HTMLButtonElement: window.HTMLButtonElement })
  window.matchMedia = (query) => ({ matches: standalone && query.includes('standalone'), addEventListener() {}, removeEventListener() {} })
  window.Notification = { permission }
  const previous = globalThis.Notification
  globalThis.Notification = window.Notification
  globalThis.introductionStatus = introduction
  globalThis.push = { state: 'ready', result: { ok: true }, asked: [], ...push }
  const requests = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => { requests.push(`${init?.method ?? 'GET'} ${url}`); return Response.json({ configured: true, publicKey: 'key' }) }
  const { GettingStarted, resetNotificationOfferForTests } = await import('../../components/home/GettingStarted.tsx')
  const { createRoot } = await import('react-dom/client')
  const doc = window.document
  let reactRoot
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  const visit = async (items) => {
    if (reactRoot) await act(async () => reactRoot.unmount())
    reactRoot = createRoot(doc.getElementById('root'))
    await act(async () => reactRoot.render(createElement('main', { id: 'main-content', tabIndex: -1 }, createElement(GettingStarted, { items }))))
    await settle()
  }
  const press = async (label) => {
    await act(async () => [...doc.querySelectorAll('button')].find((button) => button.textContent.startsWith(label)).click())
    await settle()
  }
  const newPage = () => resetNotificationOfferForTests()
  newPage()
  try {
    await fn({ doc, visit, press, requests, newPage, labels: () => [...doc.querySelectorAll('.home-start-item')].map((item) => item.textContent) })
  } finally {
    await act(async () => reactRoot?.unmount())
    globalThis.fetch = originalFetch
    globalThis.Notification = previous
    restore()
  }
}

const three = startItems({ avatar_url: null }, { going: true, history: false })

test('in a browser tab: the list alone, with no request; Hide saves, then focus returns to the page; all done means gone', async () => {
  await withHome({}, async ({ doc, visit, press, requests, labels }) => {
    await visit(three)
    assert.deepEqual(labels(), ['Done: Say Going to a show', 'Add the shows you’ve already been to', 'Add a photo'])
    assert.equal(doc.querySelectorAll('a').length, 2, 'a finished item is no longer a link')
    assert.doesNotMatch(doc.body.textContent, /You’re in the app|Turn on notifications/)
    assert.deepEqual(requests, [])
    await press('Hide')
    assert.deepEqual(requests, ['POST /api/profile/account-checklist'])
    assert.equal(doc.querySelector('.home-start'), null)
    assert.equal(doc.activeElement.id, 'main-content')
    await visit(startItems({ avatar_url: 'x' }, { going: true, history: true }))
    assert.equal(doc.querySelector('.home-start'), null)
  })
})

test('in the installed app: offered once per device; Not now leaves it in the list, without another request on later visits', async () => {
  await withHome({ standalone: true }, async ({ doc, visit, press, requests, newPage, labels }) => {
    await visit(three)
    assert.match(doc.querySelector('.home-offer').textContent, /You’re in the app.*Not now keeps it in Getting started\. Settings → Notifications has every choice\./)
    assert.equal(labels().at(-1), 'Turn on notifications')
    assert.deepEqual(globalThis.push.asked, [], 'the device is never asked without a press')
    await press('Not now')
    assert.equal(doc.querySelector('.home-offer'), null)
    assert.equal(labels().at(-1), 'Turn on notifications')
    requests.length = 0
    newPage()
    await visit(three)
    assert.equal(doc.querySelector('.home-offer'), null)
    assert.deepEqual(requests, [])
  })
})

test('turning it on asks the device from the press; a refusal is explained', async () => {
  await withHome({ standalone: true }, async ({ doc, visit, press }) => {
    globalThis.push.result = { ok: false, reason: 'denied' }
    await visit(three)
    await press('Turn on notifications')
    assert.deepEqual(globalThis.push.asked, ['key'])
    assert.match(doc.querySelector('[role="alert"]').textContent, /Allow notifications for Show Tracker/)
    globalThis.push.result = { ok: true }
    await press('Turn on notifications')
    assert.equal(doc.querySelector('.home-offer'), null)
  })
})

test('never offered beside the welcome, once answered on the device, or where push is not available', async () => {
  for (const given of [{ introduction: 'pending' }, { permission: 'granted' }, { permission: 'denied' }, { push: { state: 'unavailable' } }]) {
    await withHome({ standalone: true, ...given }, async ({ doc, visit }) => {
      await visit(three)
      assert.equal(doc.querySelector('.home-offer'), null, JSON.stringify(given))
    })
  }
})
