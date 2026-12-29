// Administration, Explore Show Tracker: the page as an administrator sees it, in the shared jsdom harness. Who has it is set in Access Management
// (tests/administration/access-management.test.mjs); the counts never say more than "Fewer than 5" for a small number. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { root, mount } from '../helpers/ui/route-harness.mjs'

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

async function mountPage(t, props, run) {
  const load = async () => {
    const { ExploreAdmin } = await import(new URL('components/explore/ExploreAdmin.tsx', root).href)
    return { default: () => createElement(ExploreAdmin, { catalog, counts, available: { audience: 'nobody', selected: 0 }, ...props }) }
  }
  await mount(t, load, {}, async (view) => {
    const row = (key) => [...view.container.querySelectorAll('tbody tr')].find((tr) => tr.textContent.startsWith(`Guide ${key}`))?.textContent
    await run({ view, row })
  })
}

test('who has it is said in words, with the way to where it is set; there is no second switch', async (t) => {
  for (const [available, text] of [[{ audience: 'nobody', selected: 0 }, 'Nobody'], [{ audience: 'everyone', selected: 0 }, 'Everyone'], [null, 'Could not be read. Reload the page.']]) {
    await mountPage(t, { available }, async ({ view }) => {
      assert.match(view.text(), new RegExp(`Available to${text.replaceAll('.', '\\.')}`))
      assert.equal(view.container.querySelector('[role="switch"]'), null)
      assert.equal(view.container.querySelector('a[href^="/profile/settings/admin/access"]').getAttribute('href'), '/profile/settings/admin/access?feature=explore')
    })
  }
})

test('guides are grouped by category; a small, missing or older-revision count reads "Fewer than 5"', async (t) => {
  await mountPage(t, {}, async ({ view, row }) => {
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
  await mountPage(t, { counts: null }, async ({ view, row }) => {
    assert.match(row('a'), /Not available$/)
    assert.match(view.text(), /2 guides · member counts not available/)
    assert.doesNotMatch(view.text(), /ewer than 5/)
  })
})

test('the history is newest first; the guide names are only in the closed part', async (t) => {
  await mountPage(t, {}, async ({ view }) => {
    const entries = [...view.container.querySelectorAll('.disclosure')].slice(-2)
    const heads = entries.map((entry) => entry.querySelector('.disclosure-trigger').textContent)
    assert.match(heads[0], /^Jan 5, 2027 · Version 2\.3\.0One new guide\. 1 added, 1 revised, 1 retired\.$/)
    assert.match(heads[1], /^Dec 22, 2026 · Version 2\.2\.0The first catalog\. 4 added\.$/)
    const panel = entries[0].querySelector('.disclosure-panel')
    assert.equal(panel.hidden, true)
    assert.match(panel.textContent, /AddedGuide dRevisedGuide bRetiredGuide old/)
  })
})

test('with no published guide the page says Explore is hidden, whoever has it', async (t) => {
  await mountPage(t, { available: { audience: 'everyone', selected: 0 }, catalog: { ...catalog, guides: [], history: [] } }, async ({ view }) => {
    assert.match(view.text(), /No guide is published, so Explore Show Tracker is hidden from members whatever the setting\./)
    assert.equal(view.container.querySelector('table'), null)
  })
})
