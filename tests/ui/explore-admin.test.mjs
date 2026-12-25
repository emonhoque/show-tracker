// Administration, Explore Show Tracker: the page as an administrator sees it, in the shared jsdom harness. The switch applies at once,
// keeps the focus while it saves and goes back when the change is refused; the counts never say more than "Fewer than 5" for a small
// number. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount } from '../helpers/ui/route-harness.mjs'

const guide = (key, category, extra = {}) => ({
  key, category, title: `Guide ${key}`, summary: 's', purpose: 'p', steps: ['s'], example: 'e', href: '', revision: 1, addedIn: 1, status: 'published', audience: 'everyone', ...extra,
})
const catalog = {
  revision: 2, reviewedApp: '2.3.0', publishedAt: '2027-01-05',
  categories: [{ key: 'one', title: 'First things' }, { key: 'two', title: 'Second things' }, { key: 'none', title: 'Empty category' }],
  guides: [guide('a', 'one'), guide('b', 'one', { revision: 2 }), guide('c', 'two', { audience: 'admin' }), guide('d', 'two'), guide('old', 'two', { status: 'retired' })],
  history: [
    { revision: 1, publishedAt: '2026-12-22', app: '2.2.0', summary: 'The first catalog.', added: ['a', 'b', 'c', 'old'], updated: [], retired: [] },
    { revision: 2, publishedAt: '2027-01-05', app: '2.3.0', summary: 'One new guide.', added: ['d'], updated: ['b'], retired: ['old'] },
  ],
}
const counts = { members: 12, guides: [{ key: 'a', revision: 1, members: 7 }, { key: 'b', revision: 1, members: 9 }, { key: 'c', revision: 1, members: null }] }

async function mountPage(t, props, patch, run) {
  globalThis.routeStatesToasts = []
  const load = async () => {
    const { ExploreAdmin } = await import(new URL('components/explore/ExploreAdmin.tsx', root).href)
    return { default: () => createElement(ExploreAdmin, { catalog, counts, enabled: false, ...props }) }
  }
  await mount(t, load, patch ? { '/api/explore/availability': patch } : {}, async (view) => {
    const toggle = view.container.querySelector('[role="switch"]')
    const press = () => act(async () => { toggle.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
    const row = (key) => [...view.container.querySelectorAll('tbody tr')].find((tr) => tr.textContent.startsWith(`Guide ${key}`))?.textContent
    await run({ view, toggle, press, row })
  })
}

test('the switch has a name and a state in words, applies at once and keeps the focus while it saves', async (t) => {
  const bodies = []
  let answer
  const patch = (init) => { bodies.push([init.method, JSON.parse(init.body)]); return new Promise((resolve) => { answer = () => resolve(json({ enabled: true })) }) }
  await mountPage(t, {}, patch, async ({ view, toggle, press }) => {
    assert.equal(view.window.document.getElementById(toggle.getAttribute('aria-labelledby')).textContent, 'Available to members')
    assert.equal(toggle.getAttribute('aria-checked'), 'false')
    assert.match(view.text(), /Off\. Explore is hidden from members\. Their progress is kept\./)
    toggle.focus()
    await press()
    assert.equal(toggle.getAttribute('aria-checked'), 'true')
    assert.equal(toggle.getAttribute('aria-busy'), 'true')
    assert.equal(toggle.getAttribute('aria-disabled'), 'true')
    await press()
    assert.equal(bodies.length, 1, 'a second press while it saves sends nothing')
    await act(async () => answer())
    await view.settle()
    assert.deepEqual(bodies, [['PATCH', { enabled: true }]])
    assert.equal(toggle.getAttribute('aria-busy'), 'false')
    assert.equal(view.window.document.activeElement, toggle)
    assert.match(view.text(), /On\. Members see Explore/)
    assert.equal(globalThis.routeStatesToasts[0].title, 'Explore Show Tracker is on')
  })
})

test('a refused change puts the switch back and says why', async (t) => {
  await mountPage(t, { enabled: true }, () => json({ error: 'Only administrators can change this.' }, 403), async ({ view, toggle, press }) => {
    await press()
    await view.settle()
    assert.equal(toggle.getAttribute('aria-checked'), 'true')
    assert.equal(view.container.querySelector('[role="alert"]').textContent, 'Only administrators can change this.')
    assert.equal(globalThis.routeStatesToasts.length, 0)
  })
})

test('a setting that could not be read shows its status and no control', async (t) => {
  await mountPage(t, { enabled: null }, null, async ({ view, toggle }) => {
    assert.equal(toggle, null)
    assert.match(view.container.querySelector('[role="status"]').textContent, /could not be read/)
  })
})

test('guides are grouped by category; a small, missing or older-revision count reads "Fewer than 5"', async (t) => {
  await mountPage(t, {}, null, async ({ view, row }) => {
    const heads = [...view.container.querySelectorAll('.disclosure-trigger')].map((h) => h.textContent)
    assert.equal(heads[0], 'First things2 guides · opened by up to 7 members')
    assert.equal(heads[1], 'Second things2 guides · each opened by fewer than 5 members')
    assert.equal(row('a'), 'Guide a7')
    assert.equal(row('b'), 'Guide b · revision 2Fewer than 5')
    assert.equal(row('c'), 'Guide c · administrators onlyFewer than 5')
    assert.equal(row('d'), 'Guide dFewer than 5')
    assert.equal(row('old'), undefined, 'a retired guide is not listed')
    assert.match(view.text(), /4 guides, 1 revised, 1 retired, reviewed for version 2\.3\.0, published Jan 5, 2027\./)
    assert.match(view.text(), /Counts are out of 12 members\./)
  })
})

test('counts that could not be read say "Not available"', async (t) => {
  await mountPage(t, { counts: null }, null, async ({ view, row }) => {
    assert.match(row('a'), /Not available$/)
    assert.match(view.text(), /2 guides · member counts not available/)
    assert.doesNotMatch(view.text(), /ewer than 5/)
  })
})

test('the history is newest first; the guide names are only in the closed part', async (t) => {
  await mountPage(t, {}, null, async ({ view }) => {
    const entries = [...view.container.querySelectorAll('.disclosure')].slice(-2)
    const heads = entries.map((entry) => entry.querySelector('.disclosure-trigger').textContent)
    assert.match(heads[0], /^Jan 5, 2027 · Version 2\.3\.0One new guide\. 1 added, 1 revised, 1 retired\.$/)
    assert.match(heads[1], /^Dec 22, 2026 · Version 2\.2\.0The first catalog\. 4 added\.$/)
    const panel = entries[0].querySelector('.disclosure-panel')
    assert.equal(panel.hidden, true)
    assert.match(panel.textContent, /AddedGuide dRevisedGuide bRetiredGuide old/)
  })
})

test('with no published guide the page says Explore is hidden, whatever the switch says', async (t) => {
  await mountPage(t, { enabled: true, catalog: { ...catalog, guides: [], history: [] } }, null, async ({ view }) => {
    assert.match(view.text(), /No guide is published, so Explore Show Tracker is hidden from members whatever the setting\./)
    assert.match(view.text(), /On\. Members see Explore once a guide is published\./)
    assert.equal(view.container.querySelector('table'), null)
  })
})
