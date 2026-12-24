// The way to mark past attendance (V2.2, FT-0376): a direct link on the Past tab's own line, not in Filters or a menu, and only there.
// Real page, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { json, mount, page, none, selectTab } from '../helpers/ui/route-harness.mjs'

test('Shows: Past offers Mark attendance as one direct link to the history page, and Upcoming does not', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    const links = () => [...view.container.querySelectorAll('a[href="/shows/history"]')]
    assert.equal(links().length, 0)
    await selectTab(view, 'Past')
    assert.equal(links().length, 1)
    assert.equal(links()[0].textContent.trim(), 'Mark attendance')
    assert.equal(links()[0].title, 'Mark the past shows you went to')
    assert.equal(links()[0].closest('.show-filter-panel, [role="menu"]'), null)
  })
})
