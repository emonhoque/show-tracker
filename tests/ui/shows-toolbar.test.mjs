// The Shows toolbar (V2.2, FT-0376): the whole list's total beside the months, controls that keep their names when phones show icons.
// Real page, stubbed fetch, no network. All data is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import { json, pending, mount, page, none, selectTab, listShow } from '../helpers/ui/route-harness.mjs'

const old = (n, extra) => listShow(`10000000-0000-4000-8000-${String(n).padStart(12, '0')}`, `Old ${n}`, '01', { date_time: `2020-01-${String(n).padStart(2, '0')}T01:00:00Z`, ...extra })
const past = (months) => json({ shows: [old(9), old(8)], ...(months ? { months } : {}), pagination: { page: 1, limit: 20, total: 24, totalPages: 2, hasNext: true } })
const count = (view) => view.container.querySelector('.show-toolbar [role="status"]')?.textContent

test('Shows: the count is the whole list where its months are known, and says "loaded" only where they are not', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([listShow('10000000-0000-4000-8000-0000000000aa', 'One', '10')]), '/api/shows/past': past([{ month: '2019-05', shows: 4, mine: 1 }, { month: '2020-01', shows: 20, mine: 12 }]) }, async (view) => {
    assert.equal(count(view), '1 upcoming show')
    await selectTab(view, 'Past')
    assert.equal(count(view), '24 past shows')
  })
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': past(null) }, async (view) => {
    assert.match(count(view), /^No upcoming shows$/)
    await selectTab(view, 'Past')
    assert.equal(count(view), '2 past shows loaded')
  })
})

test('Shows: Filters and the layout switch keep their names, once each, from the first render', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': pending, '/api/shows/past': json(none) }, async (view) => {
    const toolbar = view.container.querySelector('.show-toolbar')
    assert.equal(toolbar.querySelector('.show-mobile-actions button').textContent.trim(), 'Filters', 'the word stays for assistive tech where only the icon shows')
    const layout = toolbar.querySelectorAll('[role="radiogroup"][aria-label="Show layout"]')
    assert.equal(layout.length, 1)
    assert.deepEqual([...layout[0].querySelectorAll('label')].map((label) => label.textContent.trim()), ['Detailed', 'Compact'])
    assert.equal(count(view), undefined, 'no count before the list is in')
  })
})
