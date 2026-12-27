// FT-0018: the optional account completion checklist on Home. Which items are offered (only genuinely unfinished optional
// profile items, never what setup requires), the read that hides it once closed, the route that closes it for good, and
// the card itself (calm: no count or progress, one way to close it, an honest failure). Synthetic fixtures only; no network
// and no Supabase. The database side is in tests/db/features/account-checklist-database.mjs.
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
      'server-only': '',
      '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.checklistSession',
      '@/components/PressLink': `import { createElement } from ${JSON.stringify(react)}
        export default function Link({ href, children, prefetch, ...rest }) { return createElement('a', { href: String(href), ...rest }, children) }`,
    }, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/') && existsSync(new URL(specifier.slice(2) + '.tsx', root))) {
      return { shortCircuit: true, url: new URL(specifier.slice(2) + '.tsx', root).href }
    }
    if (specifier.startsWith('./') && context.parentURL?.startsWith(root.href) && existsSync(new URL(specifier + '.tsx', context.parentURL))) {
      return { shortCircuit: true, url: new URL(specifier + '.tsx', context.parentURL).href }
    }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
  load(url, context, next) {
    return url.startsWith(root.href) && url.endsWith('.tsx') ? transpileTsx(url) : next(url, context)
  },
})

const { checklistItems, readAccountChecklist } = await import('../../lib/account-checklist.ts')
const { readOwnAccount } = await import('../../lib/own-account.ts')
const route = await import('../../app/api/profile/account-checklist/route.ts')
const source = (path) => readFileSync(new URL(path, root), 'utf8')
const USER = '18000000-0000-4000-8000-000000000001'

test('the items are the unfinished optional profile items only: a photo and a bio, never what setup requires', () => {
  assert.deepEqual(checklistItems({ avatar_url: null, bio: null }).map((i) => i.id), ['photo', 'bio'])
  assert.deepEqual(checklistItems({ avatar_url: 'https://example.test/a.png', bio: null }).map((i) => i.id), ['bio'])
  assert.deepEqual(checklistItems({ avatar_url: null, bio: 'Hello' }).map((i) => i.id), ['photo'])
  assert.deepEqual(checklistItems({ avatar_url: 'https://example.test/a.png', bio: 'Hello' }), [], 'nothing left: nothing shown')
  assert.deepEqual(checklistItems({ avatar_url: '', bio: '   ' }).map((i) => i.id), ['photo', 'bio'], 'an empty photo and a blank bio are unfinished')
  assert.deepEqual(checklistItems(null), [], 'no profile row: nothing offered')
  for (const item of checklistItems({})) {
    assert.equal(item.href, '/profile/settings', 'each item opens the place where it is done')
    assert.doesNotMatch(item.label, /display name|username|theme|appearance/i, 'setup items are never listed')
  }
})

/** A client double for the one read of the member's own account, recording what was asked. */
function reads({ profile = { avatar_url: null, bio: null }, dismissed = null, welcomed = null, error = null } = {}) {
  const asked = []
  return {
    asked,
    from(table) {
      const chain = {
        select: (columns) => { asked.push(`${table}: ${columns}`); return chain },
        eq: (column, value) => { asked.push(`${column} = ${value}`); return chain },
        maybeSingle: () => chain,
        overrideTypes: async () => ({
          data: error || !profile ? null : { ...profile, preferences: dismissed || welcomed ? { account_checklist_dismissed_at: dismissed, introduction_claimed_at: welcomed } : null }, error,
        }),
      }
      return chain
    },
  }
}
/** The checklist as Home asks for it: the one account read, and whether the member ever answered Going. */
const checklist = (client, going = Promise.resolve(true)) => readAccountChecklist(readOwnAccount(client, USER), going)

test('the read: the member\'s own rows only; a closed checklist offers nothing; a failed read throws so Home shows nothing', async () => {
  const open = reads()
  assert.deepEqual((await checklist(open)).items.map((i) => i.id), ['photo', 'bio'])
  assert.deepEqual(open.asked.filter((a) => a.includes('=')), [`id = ${USER}`], 'one call, for the member\'s own row')
  assert.match(open.asked[0], /^profiles: .*preferences:member_preferences\(/, 'the preferences are the ones joined to that row')
  // V2.2 (DEC-733): a member with no Going answer yet is offered the optional history page; a member who has some is not.
  const { items: fresh } = await checklist(reads(), Promise.resolve(false))
  assert.deepEqual(fresh.map((i) => [i.id, i.href]).at(-1), ['history', '/shows/history'])
  assert.equal(checklistItems({ avatar_url: 'x', bio: 'y' }).length, 0)
  assert.deepEqual(await checklist(reads({ dismissed: '2026-12-19T10:00:00Z' }), Promise.resolve(false)), { items: [], start: null }, 'closing the checklist closes this item too')
  assert.deepEqual(await checklist(reads({ dismissed: '2026-12-19T10:00:00Z' }), new Promise(() => {})), { items: [], start: null }, 'closed for good, and it waits for nothing')
  await assert.rejects(checklist(reads({ error: { message: 'boom' } })), /boom/)
  await assert.rejects(checklist(reads({ error: { message: 'denied' } }), Promise.reject(new Error('also down'))), /denied/)
  // A failed history read is treated as "has some": the offer is optional and never worth an error.
  assert.deepEqual((await checklist(reads(), Promise.reject(new Error('down')))).items.map((i) => i.id), ['photo', 'bio'])
  assert.deepEqual((await checklist(reads({ profile: null }), Promise.resolve(false))).items, [], 'no readable profile row: nothing offered')
})

test('the route: signed out is refused before any write; signed in closes the checklist through the one function and says nothing else', async () => {
  const rpcs = []
  const session = (answer) => ({ user: { id: USER }, supabase: { rpc: async (fn, args) => { rpcs.push([fn, args]); return answer } } })

  globalThis.checklistSession = { user: null, supabase: { rpc: async () => { throw new Error('must not be called') } } }
  let res = await route.POST()
  assert.equal(res.status, 401)

  globalThis.checklistSession = session({ data: '2026-12-19T10:00:00+00:00', error: null })
  res = await route.POST()
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { dismissed: true })
  assert.equal(res.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(rpcs, [['dismiss_my_account_checklist', undefined]], 'no input: identity is the session, the function writes the caller\'s own row')

  for (const bad of [{ data: null, error: { code: '42501', message: 'secret detail' } }, { data: null, error: null }]) {
    globalThis.checklistSession = session(bad)
    const originalError = console.error
    console.error = () => {}
    try { res = await route.POST() } finally { console.error = originalError }
    assert.equal(res.status, 503)
    const body = await res.json()
    assert.doesNotMatch(JSON.stringify(body), /secret detail|42501/, 'no database detail reaches the browser')
  }
  assert.equal(route.GET, undefined)
})

async function withDom(fn) {
  const { window, restore } = installDom()
  Object.assign(globalThis, { CustomEvent: window.CustomEvent, NodeFilter: window.NodeFilter, HTMLButtonElement: window.HTMLButtonElement })
  const { createRoot } = await import('react-dom/client')
  const doc = window.document
  const reactRoot = createRoot(doc.getElementById('root'))
  const settle = (ms = 20) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))
  const render = async (element) => { await act(async () => reactRoot.render(element)); await settle() }
  try {
    await fn({ doc, render, settle })
  } finally {
    await act(async () => reactRoot.unmount())
    restore()
  }
}

test('the card: plain links and one way to close it; no count, percentage or progress; closing is saved, then it disappears and focus returns to the page', async (t) => {
  const { AccountChecklist } = await import('../../components/home/AccountChecklist.tsx')
  const items = checklistItems({})
  let answer = { ok: true }
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, init) => { requests.push({ url, method: init?.method }); return new Response('{}', { status: answer.ok ? 200 : 503 }) })

  await withDom(async ({ doc, render, settle }) => {
    await render(createElement('div', null, createElement('main', { id: 'main-content', tabIndex: -1 }), createElement(AccountChecklist, { items })))
    const card = doc.querySelector('[role="region"]')
    assert.equal(card.getAttribute('aria-labelledby'), 'account-checklist-title')
    assert.deepEqual([...card.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]),
      [['Add a profile photo', '/profile/settings'], ['Write a short bio', '/profile/settings']])
    assert.doesNotMatch(card.textContent, /\d|%|of \d|progress|complete|points|streak|badge|level/i, 'no figure, no progress, no gamification')
    assert.deepEqual([...card.querySelectorAll('button')].map((b) => b.textContent), ['Hide this'], 'one way to close it, and no checkboxes to tick')

    // A failed close tells the truth and keeps the card.
    answer = { ok: false }
    await act(async () => card.querySelector('button').click())
    await settle()
    assert.match(doc.querySelector('[role="alert"]').textContent, /could not be closed/)
    assert.ok(doc.querySelector('[role="region"]'), 'still there')

    answer = { ok: true }
    await act(async () => doc.querySelector('button').click())
    await settle()
    assert.equal(doc.querySelector('[role="region"]'), null, 'gone once saved')
    assert.equal(doc.activeElement?.id, 'main-content', 'focus goes back to the page, not the body')
    assert.deepEqual(requests.map((r) => `${r.method} ${r.url}`), ['POST /api/profile/account-checklist', 'POST /api/profile/account-checklist'])
  })

  await withDom(async ({ doc, render }) => {
    await render(createElement(AccountChecklist, { items: [] }))
    assert.equal(doc.querySelector('[role="region"]'), null, 'nothing left: nothing rendered')
  })
})

test('the dismissal is stored on the account, never in the browser, and Home never fails because of the checklist', () => {
  for (const path of ['components/home/AccountChecklist.tsx', 'components/home/use-close-checklist.ts', 'lib/account-checklist.ts', 'app/api/profile/account-checklist/route.ts']) {
    assert.doesNotMatch(source(path), /localStorage|sessionStorage|document\.cookie|cookies\(\)/, path)
  }
  const home = source('components/home/HomeDashboard.tsx')
  assert.match(home, /if \(list\.ok && list\.value\.items\.length > 0\) return <AccountChecklist items=\{list\.value\.items\} \/>/, 'a failed read renders nothing, not an error panel')
  assert.match(source('app/page.tsx'), /settle\('checklist', readAccountChecklist\(own, hasAnyGoing\(supabase, user\.id\), startFacts, \(\) => readCalendarSubscribed\(supabase\)\)\)/)
})
