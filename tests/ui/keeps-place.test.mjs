// The member keeps their place: a list on screen is read again behind the page, a working button keeps the keyboard focus, and
// messages stand beside the control that failed. Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs).
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, failure, page, listShow, cards, selectTab } from '../helpers/ui/route-harness.mjs'

const id = (n) => '10000000-0000-4000-8000-0000000003' + String(n).padStart(2, '0')
const show = (n, extra) => ({ ...listShow(id(n), 'Old ' + n, '10', extra), date_time: `2020-01-${String(28 - n).padStart(2, '0')}T01:00:00Z` })
const pastPage = (shows, page, hasNext, total) => json({ shows, seriesShows: [], pagination: { page, limit: 20, total, totalPages: Math.ceil(total / 20), hasNext, hasPrev: page > 1 } })

test('Shows: reading the lists again keeps them on screen, with every past page that was loaded; a failure keeps them too', async (t) => {
  const { useShowLists } = await import(new URL('lib/hooks/use-show-lists.ts', root).href)
  let lists
  let failed = 0
  const Host = () => {
    lists = useShowLists({ pastSort: 'latest', restoredPastPages: 1, onSignInRequired() {}, onRefreshFailed() { failed += 1 }, viewingPast: true, pastSearch: '', pastRsvp: 'all' })
    return null
  }
  const asked = []
  let gate = null
  let broken = false
  await mount(t, async () => ({ default: Host }), {
    '/api/shows/upcoming': async () => { await gate; return broken ? failure() : json([listShow(id(90), 'Soon', '10')]) },
    '/api/shows/past': async (_init, url) => {
      asked.push(`${url.searchParams.get('page')}/${url.searchParams.get('limit')}`)
      await gate
      return broken ? failure() : url.searchParams.get('limit') === '40' ? pastPage([show(1), show(2)], 1, true, 60) : pastPage([show(Number(url.searchParams.get('page')))], Number(url.searchParams.get('page')), true, 60)
    },
  }, async (view) => {
    await act(async () => { lists.loadMorePastShows() })
    await view.settle()
    assert.equal(lists.pastShows.length, 2)
    asked.length = 0
    let open
    gate = new Promise((resolve) => { open = resolve })
    await act(async () => { lists.invalidate() })
    await view.settle()
    assert.deepEqual(lists.pending, { upcoming: false, past: false }, 'no skeleton takes the place of the cards')
    assert.equal(lists.pastShows.length, 2)
    assert.deepEqual(asked, ['1/40'], 'both loaded pages come back at once')
    await act(async () => { open() })
    await view.settle()
    assert.equal(lists.pastShowsPagination.page, 2)
    broken = true
    await act(async () => { await lists.refresh() })
    assert.equal(failed, 1, 'the page says so')
    assert.equal(lists.loadError, null)
    assert.deepEqual([lists.upcomingShows.length, lists.pastShows.length], [1, 2])
  })
})

test('Shows: more past shows that cannot be loaded say so beside the button, and the cards stay', async (t) => {
  let broken = true
  await mount(t, page('app/shows/ShowsPage.tsx'), {
    '/api/shows/upcoming': json([]),
    '/api/shows/past': (_init, url) => url.searchParams.get('page') === '1' ? pastPage([show(1)], 1, true, 2) : broken ? failure() : pastPage([show(2)], 2, false, 2),
  }, async (view) => {
    await selectTab(view, 'Past')
    await view.click('Load more shows')
    const alert = [...view.container.querySelectorAll('[role="alert"]')].find((node) => /Could not load more shows/.test(node.textContent))
    assert.ok(alert.compareDocumentPosition(view.container.querySelector('article.show-row')) & 2, 'below the cards')
    assert.deepEqual(cards(view), ['Old 1'])
    broken = false
    await view.click('Try again')
    assert.deepEqual(cards(view), ['Old 1', 'Old 2'])
  })
})

test('History: more shows that cannot be loaded leave the list, and a failed mark says so in the bar', async (t) => {
  let reads = 0
  const routes = {
    '/api/shows/past': () => (reads += 1) === 1 ? pastPage([show(1)], 1, true, 2) : failure(),
    '/api/rsvp/batch': failure,
  }
  await mount(t, page('app/shows/history/page.tsx'), routes, async (view) => {
    await act(async () => { view.container.querySelector('input[type="checkbox"]').click() })
    await view.click('Load more')
    assert.match(view.container.querySelector('[role="alert"]').textContent, /Could not load more shows/)
    assert.ok(view.has('.history-row'), 'what is listed stays')
    await view.click('Mark 1 as went')
    assert.match(view.container.querySelector('.history-bar [role="alert"]').textContent, /Could not mark those shows/)
    assert.ok(view.has('.history-row'))
  })
})

test('A button that is working ignores presses, does not send its form, and keeps the keyboard focus', async (t) => {
  const { Button } = await import(new URL('components/ui/button.tsx', root).href)
  let pressed = 0
  let sent = 0
  const { useState } = await import('react')
  const Host = () => {
    const [loading, setLoading] = useState(false)
    return createElement('form', { onSubmit: (event) => { event.preventDefault(); sent += 1 } },
      createElement(Button, { type: 'submit', loading, onClick: () => { pressed += 1; setLoading(true) } }, 'Save'))
  }
  await mount(t, async () => ({ default: Host }), {}, async (view) => {
    const button = view.container.querySelector('button')
    button.focus()
    await act(async () => { button.click() })
    assert.equal(button.disabled, false)
    assert.equal(button.getAttribute('aria-disabled'), 'true')
    await act(async () => { button.click() })
    assert.deepEqual([pressed, sent], [1, 1])
    assert.equal(view.window.document.activeElement, button)
  })
})
