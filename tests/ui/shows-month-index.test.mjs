// The month index of the Upcoming list (V2.2, FT-0376): its months in order, and going to one, also when its cards are not
// shown yet or sit inside a tour that stands under another month. Past has none (DEC-785). Real page, stubbed fetch, no network.
// All data is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import { json, mount, page, none, selectTab, SERIES_A, listShow } from '../helpers/ui/route-harness.mjs'

const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const index = (view) => view.container.querySelector('nav[aria-label="Go to a month"]')
const names = (view) => [...(index(view)?.querySelectorAll('button') ?? [])].map((button) => button.getAttribute('aria-label'))
const wait = async (view) => { for (let i = 0; i < 6; i++) await view.settle() }
/** Records what the page scrolls to. */
const scrolled = (view) => {
  const seen = []
  view.window.HTMLElement.prototype.scrollIntoView = function () { seen.push(this.dataset.month ?? this.id) }
  return seen
}

/** 130 past shows, five a month, newest first, answered the way the route does. */
const HISTORY = Array.from({ length: 130 }, (_, i) => {
  const month = 11 - Math.floor(i / 5)
  return listShow(id(i + 1), `Past ${i + 1}`, '01', { date_time: new Date(Date.UTC(2020, month, 25 - (i % 5) * 3, 1)).toISOString(), myStatus: i % 5 === 0 ? 'going' : null })
})
const MONTHS = Array.from({ length: 26 }, (_, i) => ({ month: new Date(Date.UTC(2020, 11 - i, 15)).toISOString().slice(0, 7), shows: 5, mine: 1 })).reverse()
const pastRoute = (requests, history = HISTORY, months = MONTHS) => (_init, url) => {
  const page = Number(url.searchParams.get('page')), limit = Number(url.searchParams.get('limit'))
  requests.push(`${page}/${limit}`)
  const totalPages = Math.ceil(history.length / limit)
  return json({ shows: history.slice((page - 1) * limit, page * limit), seriesShows: [], ...(url.searchParams.get('months') ? { months } : {}), pagination: { page, limit, total: history.length, totalPages, hasNext: page < totalPages, hasPrev: page > 1 } })
}

test('Shows: Past has no index, keeps its month headings with their counts, and loads more a page at a time', async (t) => {
  const requests = []
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': pastRoute(requests) }, async (view) => {
    await selectTab(view, 'Past')
    assert.equal(index(view), null)
    assert.equal(view.container.querySelector('.show-month').textContent, 'December 2020 · 5 shows, you went to 1')
    assert.match(view.text(), /130 past shows/, 'the total is still the whole history')
    assert.deepEqual(requests, ['1/20'])
    await view.click('Load more shows')
    const rows = () => view.container.querySelectorAll('article.show-row').length
    await view.until(() => rows() === 40)
    assert.deepEqual(requests, ['1/20', '2/20'])
    assert.equal(rows(), 40, 'all of both pages, without another tap')
  })
})

test('Shows: Upcoming goes to a month beyond the cards shown so far, in both directions, and opens the tour that holds it', async (t) => {
  const many = Array.from({ length: 60 }, (_, i) => listShow(id(200 + i), `Up ${i}`, '10', { date_time: new Date(Date.UTC(2099, Math.floor(i / 10), 5 + (i % 10), 1)).toISOString() }))
  const tour = [['2099-01-28T01:00:00Z', 'Tour One'], ['2100-02-10T01:00:00Z', 'Tour Two']].map(([date_time, title], i) => listShow(id(300 + i), title, '10', { date_time, series_id: SERIES_A.id, series: SERIES_A }))
  const requests = []
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([...many, ...tour]), '/api/shows/past': pastRoute(requests, [], []) }, async (view) => {
    assert.deepEqual([names(view)[0], names(view).at(-1)], ['January 2099, 11 shows', 'February 2100, 1 show'])
    const seen = scrolled(view)
    await view.click('June 2099, 10 shows')
    await wait(view)
    assert.deepEqual(seen, ['2099-06'], 'beyond the first cards')
    assert.equal(view.container.querySelector('.series-card[data-expanded]'), null)
    await view.click('February 2100, 1 show')
    await wait(view)
    assert.deepEqual(seen, ['2099-06', `show-${id(301)}`], 'the only date of that month is inside the tour under January')
    assert.ok(view.container.querySelector('.series-card[data-expanded]'))
    const sort = view.container.querySelector('[aria-label="Sort shows"]')
    const { act } = await import('react')
    await act(async () => { sort.value = 'latest'; sort.dispatchEvent(new view.window.Event('change', { bubbles: true })) })
    assert.deepEqual([names(view)[0], names(view).at(-1)], ['February 2100, 1 show', 'January 2099, 11 shows'], 'the index follows the sort')
    assert.equal(view.requests.filter((path) => path.startsWith('/api/shows/')).length, 2, 'no request of its own')
  })
})

test('Shows: a list of one month has no index', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([listShow(id(1), 'A', '10'), listShow(id(2), 'B', '11')]), '/api/shows/past': json(none) }, async (view) => {
    assert.equal(index(view), null)
  })
})
