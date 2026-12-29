// The Shows list by month (V2.2, FT-0376): what each month holds beside its heading, and the index that goes to a month.
// Rendered with the shared jsdom harness: real page, stubbed fetch, no network. All data is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import { json, mount, page, none, selectTab, SERIES_A, listShow, cards } from '../helpers/ui/route-harness.mjs'

const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const headings = (view) => [...view.container.querySelectorAll('.show-month')].map((heading) => heading.textContent.trim())
const type = async (view, selector, value) => {
  const input = view.container.querySelector(selector)
  const { act } = await import('react')
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, value)
    input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
  })
  await view.settle()
}
const upcoming = [
  listShow(id(1), 'First', '10', { myStatus: 'going' }),
  listShow(id(2), 'Second', '11', { myStatus: 'maybe' }),
  listShow(id(3), 'Tour One', '20', { series_id: SERIES_A.id, series: SERIES_A, myStatus: 'going' }),
  listShow(id(4), 'Tour Two', '20', { date_time: '2099-02-20T01:00:00Z', series_id: SERIES_A.id, series: SERIES_A }),
  listShow(id(5), 'Spring', '20', { date_time: '2100-03-20T01:00:00Z' }),
]

test('Shows: each Upcoming month says how many shows it holds and how many you are going to, and follows the answer, the search and the filters', async (t) => {
  const routes = { '/api/shows/upcoming': json(upcoming), '/api/shows/past': json(none), '/api/rsvps/set': json({ success: true }), '/api/rsvps/*': json({ going: [], maybe: [], not_going: [] }) }
  await mount(t, page('app/shows/ShowsPage.tsx'), routes, async (view) => {
    assert.deepEqual(headings(view), ['January 2099 · 3 shows, you’re going to 2', 'March 2100 · 1 show'], 'a tour date counts in its own month, not under the group')
    await type(view, 'input[type="search"], .show-search input', 'second')
    assert.deepEqual(headings(view), ['January 2099 · 1 show'])
  })
})

test('Shows: a Past month counts the shows that are not loaded yet, and says nothing where the server could not count', async (t) => {
  const old = (n, day, extra) => listShow(id(100 + n), `Old ${n}`, '01', { date_time: `2020-01-${day}T01:00:00Z`, ...extra })
  const answer = { shows: [old(1, '20', { myStatus: 'going' }), old(2, '19')], pagination: { page: 1, limit: 20, total: 24, totalPages: 2, hasNext: true }, months: [{ month: '2019-05', shows: 4, mine: 1 }, { month: '2020-01', shows: 20, mine: 12 }] }
  const requests = []
  const past = (body) => (_init, url) => { requests.push(url.search); return json(body) }
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': past(answer) }, async (view) => {
    await selectTab(view, 'Past')
    assert.deepEqual(headings(view), ['January 2020 · 20 shows, you went to 12'])
    assert.equal(cards(view).length, 2)
    assert.equal(requests.length, 1, 'the counts came with the list')
    assert.match(requests[0], /months=1/)
  })
  const uncounted = { ...answer, months: undefined }
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': past(uncounted) }, async (view) => {
    await selectTab(view, 'Past')
    assert.deepEqual(headings(view), ['January 2020'], 'a count of the loaded part would be wrong, so there is none')
  })
})

test('Shows: the month headings sit above the shows in the heading outline, without changing what is shown (FT-0356)', async (t) => {
  const routes = { '/api/shows/upcoming': json(upcoming), '/api/shows/past': json(none), '/api/rsvps/*': json({ going: [], maybe: [], not_going: [] }) }
  await mount(t, page('app/shows/ShowsPage.tsx'), routes, async (view) => {
    const outline = () => [...view.container.querySelectorAll('h1, h2, h3, h4, h5, h6')]
      .filter((heading) => heading.closest('.show-list') || heading.tagName === 'H1')
      .map((heading) => `${heading.tagName} ${heading.textContent.replace(/ · .*/, '').trim()}`)
    const toggle = view.container.querySelector('.series-card-header button[aria-expanded]')
    assert.ok(toggle, 'the tour is grouped in a card')
    if (toggle.getAttribute('aria-expanded') !== 'true') {
      const { act } = await import('react')
      await act(async () => { toggle.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
      await view.settle()
    }
    const headingsNow = outline()
    assert.equal(headingsNow[0].split(' ')[0], 'H1', 'the page title comes first')
    assert.deepEqual(headingsNow.slice(1).map((line) => line.split(' ')[0]), ['H2', 'H3', 'H3', 'H3', 'H4', 'H4', 'H2', 'H3'])
    assert.deepEqual(headingsNow.slice(1).map((line) => line.slice(3)), ['January 2099', 'First', 'Second', SERIES_A.name, 'Tour One', 'Tour Two', 'March 2100', 'Spring'])
    // The classes that carry the look are unchanged.
    assert.equal(view.container.querySelectorAll('h2.show-month').length, 2)
    assert.equal(view.container.querySelectorAll('h3.show-title').length, 3)
    assert.equal(view.container.querySelectorAll('h3.series-card-title').length, 1)
    assert.equal(view.container.querySelectorAll('.series-card h4.show-title').length, 2)
  })
})
