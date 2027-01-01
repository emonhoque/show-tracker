// The Shows list: layout density, accent-insensitive filters, series grouping and Display options, legacy links, past-show completion and the calendar.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { root, json, pending, mount, failure, page, alertText, none, selectTab, selectedTab, SERIES_A, listShow, cards, shows, upcomingFixture } from '../helpers/ui/route-harness.mjs'

// --- MAINT-03: device-local Detailed/Compact (DEC-106) ---------------------------------------------------------

const densityKey = 'show-tracker-show-density'

const densityRoutes = { '/api/shows/upcoming': pending, '/api/shows/past': pending }

const checkedLayouts = (view) => [...view.container.querySelectorAll('[aria-label="Show layout"] input:checked')].map((input) => input.value)

const skeletonLayouts = (view) => [...view.container.querySelectorAll('.show-row[aria-hidden]')].map((row) => row.hasAttribute('data-collapsed') ? 'compact' : 'detailed')

async function chooseLayout(view, value) {
  const input = view.container.querySelector(`[aria-label="Show layout"] input[value="${value}"]`)
  await act(async () => { input.click() })
}

test('Shows: a saved Compact or Detailed choice is used from the first render, with no Detailed pass first', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), densityRoutes, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['compact'], 'the one layout switch, beside the results count')
    assert.deepEqual(skeletonLayouts(view), ['compact', 'compact', 'compact'], 'loading skeletons already match')
  }, { [densityKey]: 'compact' })
  await mount(t, page('app/shows/ShowsPage.tsx'), densityRoutes, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['detailed'])
    assert.deepEqual(skeletonLayouts(view), ['detailed', 'detailed', 'detailed'])
  }, { [densityKey]: 'detailed' })
})

test('Shows: missing or malformed saved values keep the Detailed default', async (t) => {
  for (const storage of [{}, { [densityKey]: '' }, { [densityKey]: 'COMPACT' }, { [densityKey]: 'true' }, { [densityKey]: '{"compact":true}' }]) {
    await mount(t, page('app/shows/ShowsPage.tsx'), densityRoutes, async (view) => {
      assert.deepEqual(checkedLayouts(view), ['detailed'], JSON.stringify(storage))
    }, storage)
  }
})

test('Shows: choosing a layout saves it on this device only, and search terms stay temporary', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['detailed'])
    await chooseLayout(view, 'compact')
    assert.deepEqual(checkedLayouts(view), ['compact'])
    assert.equal(globalThis.localStorage.getItem(densityKey), 'compact')
    await chooseLayout(view, 'detailed')
    assert.equal(globalThis.localStorage.getItem(densityKey), 'detailed')
    const keys = Object.keys(globalThis.localStorage)
    assert.deepEqual(keys, [densityKey], 'the layout is the only thing stored; search and filters are not')
    assert.ok(view.requests.every((path) => path === '/api/profile' || path.startsWith('/api/shows/')), 'nothing is sent to the server: ' + view.requests.join())
  })
})

test('Shows: blocked storage still switches layouts for the session and fails without an error', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    const original = Object.getPrototypeOf(globalThis.localStorage).setItem
    Object.getPrototypeOf(globalThis.localStorage).setItem = () => { throw new Error('QuotaExceededError') }
    try {
      await chooseLayout(view, 'compact')
      assert.deepEqual(checkedLayouts(view), ['compact'])
      assert.ok(!view.has('[role="alert"]'))
    } finally {
      Object.getPrototypeOf(globalThis.localStorage).setItem = original
    }
    await chooseLayout(view, 'detailed') // a working write clears the session fallback
    assert.deepEqual(checkedLayouts(view), ['detailed'])
    assert.equal(globalThis.localStorage.getItem(densityKey), 'detailed')
  })
})

test('the density hook returns the saved value on its very first render (no Detailed pass before Compact)', async (t) => {
  const { useShowDensity } = await import(new URL('lib/hooks/use-show-density.ts', root).href)
  const renders = []
  const Probe = () => { renders.push(useShowDensity()[0]); return null }
  await mount(t, async () => ({ default: Probe }), {}, async () => {
    assert.equal(renders[0], true, 'first render already Compact')
    assert.ok(renders.every((value) => value === true), 'and it never flips: ' + renders.join())
  }, { [densityKey]: 'compact' })
  renders.length = 0
  await mount(t, async () => ({ default: Probe }), {}, async () => {
    assert.deepEqual([...new Set(renders)], [false])
  }, { [densityKey]: 'nonsense' })
})

const seriesCards = (view) => view.container.querySelectorAll('section.series-card')

const GROUPING_KEY = 'show-tracker-show-grouping'

test('Shows: the upcoming and past filters ignore accents in titles, cities, venues and billed artists', async (t) => {
  const upcoming = listShow(upcomingFixture[0].id, 'Éclair Night', '10', { city: 'Montréal', venue: 'Café Étoile', show_artists: [{ artist: 'Tiësto' }] })
  const past = { ...upcoming, title: 'Éclair Rewind', date_time: '2000-01-10T01:00:00Z' }
  await mount(t, page('app/shows/ShowsPage.tsx'), {
    '/api/shows/upcoming': json([upcoming, upcomingFixture[1]]),
    '/api/shows/past': json({ ...none, shows: [past] }),
  }, async (view) => {
    const search = async (query) => {
      const input = view.container.querySelector('input[type="search"]')
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input, query)
        input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
      })
    }
    for (const query of ['ECLAIR', 'montreal', 'cafe etoile', 'Tie\u0308sto']) {
      await search(query)
      assert.deepEqual(cards(view), ['Éclair Night'], query)
    }
    await search('night montreal')
    assert.deepEqual(cards(view), [], 'a phrase still has to match within a single field')

    await selectTab(view, 'Past')
    await search('tiesto')
    assert.deepEqual(cards(view), ['Éclair Rewind'])
    await search('missing')
    assert.deepEqual(cards(view), [])
  }, { [GROUPING_KEY]: 'off' })
})

test('Shows: shows of one series are one collapsed card, the count is still of shows, and expanding reveals the real cards', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), shows, async (view) => {
    assert.match(view.text(), /3 upcoming shows/, 'stats count individual shows, not cards')
    assert.equal(seriesCards(view).length, 1)
    assert.deepEqual(cards(view), ['Loose Show'], 'the grouped dates are not rendered while collapsed')
    const toggle = view.container.querySelector('section.series-card button[aria-expanded]')
    assert.equal(toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(toggle.getAttribute('aria-label'), 'Expand Winter Tour, 2 stops')
    assert.ok(view.container.querySelector('section.series-card a[href="/series/' + SERIES_A.id + '"]'), 'the series name links to its page')
    await view.click('Expand Winter Tour, 2 stops')
    assert.equal(view.container.querySelector('section.series-card button[aria-expanded]').getAttribute('aria-expanded'), 'true')
    assert.deepEqual(cards(view).sort(), ['Loose Show', 'Night One', 'Night Two'])
    assert.equal(view.container.querySelector('section.series-card .series-card-body').querySelectorAll('article').length, 2)
    assert.match(view.text(), /3 upcoming shows/)
    await view.click('Collapse Winter Tour, 2 stops')
    assert.deepEqual(cards(view), ['Loose Show'])
    const input = view.container.querySelector('input[type="search"]')
    const search = async (query) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input, query)
        input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
      })
    }
    await search('Night')
    assert.match(seriesCards(view)[0].textContent, /Tour · 2 stops shown/)
    assert.match(view.text(), /2 upcoming shows/, 'the list total remains individual matching shows')
    await search('Night One')
    assert.equal(seriesCards(view).length, 0)
    assert.deepEqual(cards(view), ['Night One'])
  })
})

test('Shows: the whole series header toggles its dates once, while its name stays a link and the expanded cards stay independent (FC-050)', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), shows, async (view) => {
    const section = () => seriesCards(view)[0]
    const expanded = () => section().querySelector('button[aria-expanded]').getAttribute('aria-expanded') === 'true'
    const click = (node, detail = 1) => act(async () => {
      node.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true, detail }))
    })
    const header = () => section().querySelector('.series-card-header')
    for (const part of [
      () => header(), () => header().querySelector('.series-card-art'), () => header().querySelector('.series-card-title'),
      () => header().querySelector('.series-card-meta'), () => header().querySelector('button[aria-expanded] svg'),
      () => header().querySelector('button[aria-expanded]'),
    ]) {
      assert.equal(expanded(), false)
      await click(part())
      assert.equal(expanded(), true, 'one click expands: ' + part().className)
      assert.equal(section().querySelector('.series-card-body').querySelectorAll('article').length, 2)
      await click(part())
      assert.equal(expanded(), false, 'a second click collapses')
    }
    await click(header(), 2)
    assert.equal(expanded(), false, 'the second click of a double click does not toggle again')

    // The series name navigates rather than toggling; stop jsdom's navigation only after the page has seen the click.
    const stop = (event) => event.preventDefault()
    view.window.addEventListener('click', stop)
    await click(header().querySelector('a.series-card-link'))
    view.window.removeEventListener('click', stop)
    assert.equal(expanded(), false, 'the series name stays a link')

    await click(header())
    const card = section().querySelector('.series-card-body article')
    // The name looks like the link it is: the quiet underlined link style of venue names, at rest, not only on hover.
    const css = (await import('node:fs')).readFileSync(new URL('app/shows/shows.css', root), 'utf8')
    const rule = (selector) => css.match(new RegExp(selector.replace('.', '\\.') + ' \\{([^}]*)\\}'))?.[1] ?? ''
    assert.match(rule('.series-card-link'), /text-decoration: underline;/)
    assert.match(rule('.series-card-link'), /text-decoration-color: color-mix\(in srgb, currentColor 45%, transparent\)/)
    assert.match(rule('.series-card-link:hover'), /text-decoration-color: currentColor/)
    await click(card.querySelector('.show-title') ?? card)
    assert.equal(expanded(), true, 'clicks inside the expanded show cards leave the series open')
  })
})

test('Shows: with grouping off every show is its own card, and a series with one matching date links to its page', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), shows, async (view) => {
    assert.equal(seriesCards(view).length, 0)
    assert.deepEqual(cards(view), ['Night One', 'Loose Show', 'Night Two'])
    assert.ok(view.container.querySelector('a.show-series-link[href="/series/' + SERIES_A.id + '"]'), 'each Detailed card links to its series')
  }, { [GROUPING_KEY]: 'off' })
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([upcomingFixture[0], upcomingFixture[1]]), '/api/shows/past': json(none) }, async (view) => {
    assert.equal(seriesCards(view).length, 0, 'one matching date is a normal card even with grouping on')
    assert.deepEqual(cards(view), ['Night One', 'Loose Show'])
    assert.ok(view.container.querySelector('a.show-series-link'), 'with a link to the series')
  })
})

test('Shows: Filters > Display options holds the device-local grouping switch, which Clear filters does not touch', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), shows, async (view) => {
    assert.ok([...view.container.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Filters'))
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => /Group RSVP/.test(button.textContent)), 'the desktop disclosure is now Filters')
    await view.click('Filters')
    const heading = [...view.container.querySelectorAll('h3')].find((node) => node.textContent === 'Display options')
    assert.ok(heading, 'Display options section')
    const toggle = view.container.querySelector('[role="switch"]')
    assert.equal(toggle.getAttribute('aria-checked'), 'true', 'grouping defaults to on')
    assert.match(document.getElementById(toggle.getAttribute('aria-labelledby')).textContent, /Group related shows/)
    await act(async () => { toggle.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    assert.equal(window.localStorage.getItem(GROUPING_KEY), 'off')
    assert.equal(view.container.querySelector('[role="switch"]').getAttribute('aria-checked'), 'false')
    assert.equal(seriesCards(view).length, 0)
    assert.equal(heading.closest('.shows-group-panel') !== null, true)
  })
})

test('Shows: a legacy #show- link expands the collapsed series that owns the show, and an unknown show opens its own page', async (t) => {
  globalThis.routeStatesReplaced = []
  await mount(t, page('app/shows/ShowsPage.tsx'), shows, async (view) => {
    assert.equal(view.container.querySelector('#show-' + upcomingFixture[2].id), null, 'collapsed: the card is not on the page')
    window.location.hash = '#show-' + upcomingFixture[2].id
    await view.settle()
    assert.ok(view.container.querySelector('#show-' + upcomingFixture[2].id), 'the owning series expanded')
    assert.equal(view.container.querySelector('section.series-card button[aria-expanded]').getAttribute('aria-expanded'), 'true')
    const unknown = '10000000-0000-4000-8000-000000000fff'
    window.location.hash = '#show-' + unknown
    await view.settle()
    assert.ok(globalThis.routeStatesReplaced.includes('/shows/' + unknown), 'canonical show page fallback: ' + globalThis.routeStatesReplaced.join())
  })
})

test('Shows: the Past tab completes series cards from the extra dates, counts loaded shows, and falls back to ungrouped when told to', async (t) => {
  const past = (id, title, day, extra = {}) => listShow(id, title, day, { date_time: `2020-01-${day}T01:00:00Z`, ...extra })
  const onPage = [past('10000000-0000-4000-8000-000000000b01', 'Old Night Two', '20', { series_id: SERIES_A.id, series: SERIES_A }), past('10000000-0000-4000-8000-000000000b02', 'Old Loose', '19')]
  const extras = [past('10000000-0000-4000-8000-000000000b03', 'Old Night One', '15', { series_id: SERIES_A.id, series: SERIES_A })]
  const pagination = { page: 1, limit: 20, total: 45, totalPages: 3, hasNext: true, hasPrev: false }
  const openPast = async (view) => {
    const tab = [...view.container.querySelectorAll('[role="tab"]')].find((node) => node.textContent === 'Past')
    await act(async () => { tab.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, button: 0 })) })
    await view.settle()
  }
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: extras, seriesShowsTruncated: false, pagination }) }, async (view) => {
    await openPast(view)
    assert.match(view.text(), /3 past shows loaded/, 'more pages exist, so the count says loaded; it counts shows inside the series card')
    assert.equal(seriesCards(view).length, 1)
    assert.match(seriesCards(view)[0].textContent, /2 stops/, 'the card is completed with the extra past date')
    assert.deepEqual(cards(view), ['Old Loose'])
    await view.click('Expand Winter Tour, 2 stops')
    assert.deepEqual(cards(view).sort(), ['Old Loose', 'Old Night One', 'Old Night Two'], 'one card per show, none repeated')
  })
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: [], seriesShowsTruncated: true, pagination }) }, async (view) => {
    await openPast(view)
    assert.equal(seriesCards(view).length, 0, 'never a silently incomplete series card')
    assert.match(view.text(), /2 past shows loaded/)
    assert.match(view.text(), /too many past shows to display together/)
  })
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: extras, seriesShowsTruncated: false, pagination }) }, async (view) => {
    await openPast(view)
  }, { [GROUPING_KEY]: 'off' })
})

// ---- Phase 5: calendar tab, dedicated show page, series page -----------------------------------------------------------

test('Calendar: days belong to their Eastern day, the picked day lists each performance, and a failed month can be retried', async (t) => {
  globalThis.routeStatesSearch = 'view=calendar&month=2099-01&day=2099-01-05'
  const early = '10000000-0000-4000-8000-000000000c01', late = '10000000-0000-4000-8000-000000000c02', newYearsEve = '10000000-0000-4000-8000-000000000c03'
  const month = { month: '2099-01', shows: [
    listShow(early, 'Early Set', '06'), { ...listShow(late, 'Late Set', '06'), date_time: '2099-01-06T03:00:00Z' },
    { ...listShow(newYearsEve, 'Edge Night', '01'), date_time: '2099-02-01T04:30:00Z' }, // 11:30 PM Jan 31 Eastern
  ] }
  try {
    await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/month': json(month), '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
      const days = [...view.container.querySelectorAll('button.cal-day')].map((button) => button.getAttribute('aria-label'))
      assert.ok(days.some((label) => /Jan 5, 2 shows/.test(label)), 'the 03:00Z show is still Jan 5 Eastern: ' + days.join(' | '))
      assert.ok(days.some((label) => /Jan 31, 1 show/.test(label)), 'a show at 11:30 PM Eastern on the 31st stays in January, not February')
      assert.ok(!days.some((label) => /Feb/.test(label)))
      const panel = view.container.querySelector('#cal-panel')
      assert.equal(panel.hidden, false)
      assert.deepEqual([...panel.querySelectorAll('a')].map((link) => link.getAttribute('href')), ['/shows/' + early, '/shows/' + late], 'each performance links to its own page, in time order')
      assert.match(panel.textContent, /Late Set/)
      assert.match(panel.textContent, /Early Set/)
      assert.ok(view.container.querySelector('[role="tab"][aria-selected="true"]').textContent === 'Calendar')
      assert.ok(!view.has('[aria-label="Search shows"]'), 'search and filters belong to the lists, not the calendar')
    })
    let working = false
    await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/month': () => (working ? json(month) : failure()), '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
      assert.match(alertText(view), /Could not load/i)
      working = true
      await view.click('Try again')
      assert.ok(view.has('button.cal-day'))
    })
  } finally { delete globalThis.routeStatesSearch }
})

// ---- RSVP and ticket changes on the list: every list takes an RSVP, a saved ticket reaches the upcoming card -----------

test('Shows: an RSVP updates the card on either tab and re-reads that show\'s attendance; a saved ticket updates the upcoming card', async (t) => {
  const pastShow = listShow('10000000-0000-4000-8000-000000000d01', 'Old Night', '15', { date_time: '2020-01-15T01:00:00Z' })
  const reads = []
  const saved = { status: 'secured', providerOverride: null, accessMethod: null, questionResolved: true }
  const routes = {
    '/api/shows/upcoming': json([upcomingFixture[1]]),
    '/api/shows/past': json({ shows: [pastShow], pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNext: false, hasPrev: false } }),
    '/api/rsvp': () => json({ ok: true }),
    [`/api/shows/${upcomingFixture[1].id}/ticket`]: () => json({ ticket: saved }),
  }
  for (const show of [upcomingFixture[1], pastShow]) routes[`/api/rsvps/${show.id}`] = () => { reads.push(show.id); return json({ going: [], maybe: [], not_going: [] }) }
  const pressed = (view, status) => view.container.querySelector(`[data-status="${status}"]`)?.getAttribute('aria-pressed')
  await mount(t, page('app/shows/ShowsPage.tsx'), routes, async (view) => {
    await act(async () => { view.container.querySelector('[data-status="going"]').click() })
    await view.settle()
    assert.equal(pressed(view, 'going'), 'true')
    assert.deepEqual(reads, [upcomingFixture[1].id], 'only the changed show is read again')
    assert.match(view.text(), /Have you secured your ticket\?/)
    await view.click('Yes')
    assert.match(view.text(), /secured/i, 'the saved ticket reaches the upcoming card')
    assert.doesNotMatch(view.text(), /Have you secured your ticket\?/)
    assert.deepEqual(reads, [upcomingFixture[1].id, upcomingFixture[1].id])

    await selectTab(view, 'Past')
    await act(async () => { view.container.querySelector('[data-status="going"]').click() })
    await view.settle()
    assert.equal(pressed(view, 'going'), 'true', 'a past show takes the RSVP too (I went)')
    assert.equal(reads.at(-1), pastShow.id)
  })
})

// ---- Filters, paging and returning with Back -------------------------------------------------------------------

const RETURN_KEY = 'show-tracker-list:shows'
const person = (id, name) => ({ userId: id, displayName: name, avatarUrl: null })
const field = (view, label) => view.container.querySelector(`[aria-label="${label}"]`)
const pick = async (view, label, value) => {
  const select = field(view, label)
  await act(async () => {
    Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set.call(select, value)
    select.dispatchEvent(new view.window.Event('change', { bubbles: true }))
  })
  await view.settle()
}
const chip = (view, label) => [...view.container.querySelectorAll('.shows-group-panel button')].find((button) => button.textContent.trim() === label)
const press = async (view, button) => { await act(async () => { button.click() }); await view.settle() }
const pastPage = (shows, pagination) => json({ shows, pagination: { page: 1, limit: 20, total: 45, totalPages: 3, hasNext: false, hasPrev: false, ...pagination } })

test('Shows: returning with Back puts the tab, search, filters, sorts, open groups and loaded past pages back, and leaving saves the same', async (t) => {
  const saved = {
    tab: 'past', upcomingSearch: 'night', pastSearch: 'old', myRsvp: 'going', upcomingSort: 'latest', pastSort: 'soonest',
    status: ['going', 'maybe'], people: ['10000000-0000-4000-8000-0000000000aa'], expanded: ['past:' + SERIES_A.id], pastPages: 2, cards: {}, scrollY: 0,
    ticket: 'secured',
  }
  t.mock.method(performance, 'getEntriesByType', () => [{ type: 'back_forward' }])
  const pastRequests = []
  const routes = {
    '/api/shows/upcoming': json([]),
    '/api/shows/past': (_init, url) => { pastRequests.push(url.search); return pastPage([], { total: 45, hasNext: true }) },
  }
  const seeded = (state) => async () => {
    globalThis.sessionStorage.setItem(RETURN_KEY, JSON.stringify(state))
    return page('app/shows/ShowsPage.tsx')()
  }
  await mount(t, seeded(saved), routes, async (view) => {
    assert.equal(selectedTab(view), 'Past')
    assert.equal(view.container.querySelector('input[type="search"]').value, 'old')
    assert.equal(field(view, 'Filter by your RSVP').value, 'going')
    assert.equal(field(view, 'Sort shows').value, 'soonest', 'the Past tab shows the past sort')
    assert.match(pastRequests[0], /page=1&limit=40&sort=soonest/, 'two pages of 20 come back in one request')
    await act(async () => { view.window.dispatchEvent(new view.window.Event('pagehide')) })
    assert.deepEqual(JSON.parse(view.window.sessionStorage.getItem(RETURN_KEY)), { ...saved, pastPages: 2, shown: 0 }, 'leaving saves what was restored, and how many cards were shown')
  })
  // A value saved before the ticket filter existed restores with no ticket filter, and is saved again with one.
  const beforeTicketFilter = { ...saved }
  delete beforeTicketFilter.ticket
  await mount(t, seeded(beforeTicketFilter), routes, async (view) => {
    assert.equal(selectedTab(view), 'Past')
    await act(async () => { view.window.dispatchEvent(new view.window.Event('pagehide')) })
    assert.deepEqual(JSON.parse(view.window.sessionStorage.getItem(RETURN_KEY)), { ...saved, ticket: 'all', pastPages: 2, shown: 0 })
  })
  // An unknown value in storage never filters anything.
  await mount(t, seeded({ ...saved, ticket: 'bogus' }), routes, async (view) => {
    await act(async () => { view.window.dispatchEvent(new view.window.Event('pagehide')) })
    assert.equal(JSON.parse(view.window.sessionStorage.getItem(RETURN_KEY)).ticket, 'all')
  })
  // A new visit, or a reload that is not a return, starts afresh and drops what was saved.
  t.mock.restoreAll()
  pastRequests.length = 0
  await mount(t, seeded(saved), routes, async (view) => {
    assert.equal(selectedTab(view), 'Upcoming')
    assert.equal(view.container.querySelector('input[type="search"]').value, '')
    assert.equal(field(view, 'Filter by your RSVP').value, 'all')
    assert.match(pastRequests[0], /page=1&limit=20&sort=latest/)
    assert.equal(view.window.sessionStorage.getItem(RETURN_KEY), null, 'the saved state is used or dropped, never kept')
  })
})

test('Shows: the group RSVP filters, your own RSVP filter and Clear work together on the Upcoming list, and the filters are remembered for Back', async (t) => {
  const withPeople = (id, title, day, rsvps, extra = {}) => listShow(id, title, day, { rsvps: { going: [], maybe: [], not_going: [], ...rsvps }, ...extra })
  const ann = person('10000000-0000-4000-8000-0000000000a1', 'Ann'), bob = person('10000000-0000-4000-8000-0000000000a2', 'Bob')
  const upcoming = [
    withPeople('10000000-0000-4000-8000-000000000e01', 'Ann Night', '10', { going: [ann] }),
    withPeople('10000000-0000-4000-8000-000000000e02', 'Bob Night', '11', { maybe: [bob] }, { myStatus: 'going' }),
    withPeople('10000000-0000-4000-8000-000000000e03', 'Quiet Night', '12', {}),
  ]
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json(upcoming), '/api/shows/past': json(none) }, async (view) => {
    assert.deepEqual(cards(view), ['Ann Night', 'Bob Night', 'Quiet Night'])
    await press(view, chip(view, 'Going'))
    assert.deepEqual(cards(view), ['Ann Night'], 'a status filter keeps shows where someone answered it')
    await press(view, chip(view, 'Maybe'))
    assert.deepEqual(cards(view), ['Ann Night', 'Bob Night'], 'statuses add up')
    await press(view, chip(view, 'Bob'))
    assert.deepEqual(cards(view), ['Bob Night'], 'a chosen person has to have answered with every chosen status')
    assert.equal(chip(view, 'Bob').getAttribute('aria-pressed'), 'true')
    assert.ok([...view.container.querySelectorAll('button')].some((button) => button.getAttribute('aria-label') === 'Filters, active group filters'))
    await press(view, chip(view, 'All statuses'))
    assert.deepEqual(cards(view), ['Bob Night'], 'with every status, a chosen person only has to be on the show')
    await press(view, chip(view, 'Clear group filters'))
    assert.deepEqual(cards(view), ['Ann Night', 'Bob Night', 'Quiet Night'])
    assert.equal(chip(view, 'Clear group filters'), undefined)
    await pick(view, 'Filter by your RSVP', 'going')
    assert.deepEqual(cards(view), ['Bob Night'])
    assert.match(view.text(), /1 upcoming show/)
    await pick(view, 'Filter by your RSVP', 'none')
    assert.deepEqual(cards(view), ['Ann Night', 'Quiet Night'])
    await pick(view, 'Filter by your RSVP', 'maybe')
    assert.match(view.text(), /No shows match/)
    await act(async () => { view.window.dispatchEvent(new view.window.Event('pagehide')) })
    const remembered = JSON.parse(view.window.sessionStorage.getItem(RETURN_KEY))
    assert.equal(remembered.myRsvp, 'maybe')
    assert.deepEqual(remembered.status, ['all'])
  })
})

test('Shows: past shows load a page at a time without repeating a show, and the button goes once there is no more', async (t) => {
  const old = (n) => listShow(`10000000-0000-4000-8000-000000000f0${n}`, `Old ${n}`, `0${n}`, { date_time: `2020-01-0${n}T01:00:00Z` })
  const requests = []
  const routes = {
    '/api/shows/upcoming': json([]),
    '/api/shows/past': (_init, url) => {
      requests.push(url.searchParams.get('page'))
      return url.searchParams.get('page') === '2'
        ? pastPage([old(2), old(3)], { page: 2, total: 3, totalPages: 2, hasNext: false })
        : pastPage([old(1), old(2)], { total: 3, totalPages: 2, hasNext: true })
    },
  }
  await mount(t, page('app/shows/ShowsPage.tsx'), routes, async (view) => {
    await selectTab(view, 'Past')
    assert.deepEqual([...cards(view)].sort(), ['Old 1', 'Old 2'])
    assert.match(view.text(), /2 past shows loaded/)
    await view.click('Load more shows')
    assert.deepEqual(requests, ['1', '2'])
    assert.deepEqual([...cards(view)].sort(), ['Old 1', 'Old 2', 'Old 3'], 'the repeated show is not listed twice')
    assert.match(view.text(), /3 past shows/)
    assert.doesNotMatch(view.text(), /loaded/)
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Load more shows'))
  })
})

test('Shows: returning with Back puts the Upcoming filters, the open series group and the scroll position back, and a plain visit does not', async (t) => {
  const withPeople = (id, title, day, rsvps, extra = {}) => listShow(id, title, day, { rsvps: { going: [], maybe: [], not_going: [], ...rsvps }, ...extra })
  const ann = person('10000000-0000-4000-8000-0000000000a1', 'Ann')
  const upcoming = [
    withPeople('10000000-0000-4000-8000-000000000e01', 'Ann Secured', '10', { going: [ann] }, { myStatus: 'going', myTicket: { status: 'secured' } }),
    withPeople('10000000-0000-4000-8000-000000000e02', 'Ann Waiting', '11', { going: [ann] }, { myStatus: 'going', myTicket: { status: 'not_yet' } }),
    withPeople('10000000-0000-4000-8000-000000000e03', 'Series Secured', '12', { going: [ann] }, { myStatus: 'going', myTicket: { status: 'secured' }, series_id: SERIES_A.id, series: SERIES_A }),
    withPeople('10000000-0000-4000-8000-000000000e04', 'Series Secured Too', '13', { going: [ann] }, { myStatus: 'going', myTicket: { status: 'secured' }, series_id: SERIES_A.id, series: SERIES_A }),
    withPeople('10000000-0000-4000-8000-000000000e05', 'Ann Unsure', '14', { going: [ann] }, { myStatus: 'maybe' }),
  ]
  const saved = {
    tab: 'upcoming', upcomingSearch: 'secured', pastSearch: '', myRsvp: 'going', ticket: 'secured', upcomingSort: 'latest', pastSort: 'latest',
    status: ['going'], people: [ann.userId], expanded: ['upcoming:' + SERIES_A.id], pastPages: 1, cards: {}, scrollY: 0,
  }
  const routes = { '/api/shows/upcoming': json(upcoming), '/api/shows/past': pastPage([], { total: 0, totalPages: 0 }) }
  const seeded = async () => {
    globalThis.sessionStorage.setItem(RETURN_KEY, JSON.stringify(saved))
    return page('app/shows/ShowsPage.tsx')()
  }
  t.mock.method(performance, 'getEntriesByType', () => [{ type: 'back_forward' }])
  await mount(t, seeded, routes, async (view) => {
    assert.equal(selectedTab(view), 'Upcoming')
    assert.equal(field(view, 'Filter by your RSVP').value, 'going')
    assert.equal(field(view, 'Filter by your ticket').value, 'secured', 'the ticket filter is put back')
    assert.equal(chip(view, 'Going').getAttribute('aria-pressed'), 'true')
    assert.equal(chip(view, 'Ann').getAttribute('aria-pressed'), 'true')
    assert.equal(view.container.querySelector('input[type="search"]').value, 'secured')
    // Latest first, then the series group (open) with its dates.
    assert.deepEqual(cards(view), ['Series Secured Too', 'Series Secured', 'Ann Secured'])
    assert.equal(view.container.querySelector('section.series-card button[aria-expanded]').getAttribute('aria-expanded'), 'true')
    assert.ok([...view.container.querySelectorAll('button')].some((button) => button.getAttribute('aria-label') === 'Filters, active filters'))
    await act(async () => { view.window.dispatchEvent(new view.window.Event('pagehide')) })
    const { cards: remembered, ...savedAgain } = JSON.parse(view.window.sessionStorage.getItem(RETURN_KEY))
    const expected = { ...saved, shown: 2 }
    delete expected.cards
    assert.deepEqual(savedAgain, expected, 'leaving saves what was restored')
    assert.equal(typeof remembered, 'object')
  })
  // Left before the list had arrived (nothing was shown): the return still lists the shows.
  await mount(t, async () => {
    globalThis.sessionStorage.setItem(RETURN_KEY, JSON.stringify({ ...saved, upcomingSearch: '', myRsvp: 'all', ticket: 'all', status: ['all'], people: [], expanded: [], shown: 0 }))
    return page('app/shows/ShowsPage.tsx')()
  }, routes, async (view) => {
    assert.equal(cards(view).length, 3)
  })
  t.mock.restoreAll()
  await mount(t, seeded, routes, async (view) => {
    assert.equal(field(view, 'Filter by your ticket').value, 'all', 'a plain visit starts with no ticket filter')
    assert.deepEqual(cards(view), ['Ann Secured', 'Ann Waiting', 'Ann Unsure'], 'every show, with the series collapsed to its card')
    assert.equal(view.container.querySelector('section.series-card button[aria-expanded]').getAttribute('aria-expanded'), 'false')
    assert.equal(chip(view, 'Going').getAttribute('aria-pressed'), 'false')
  })
})

// ---- FT-0061: the member's own ticket status, Upcoming only ----------------------------------------------------

test('Shows: the ticket filter lists the existing ticket statuses and keeps the shows with that status of your own', async (t) => {
  const ticketed = (id, title, day, status, extra = {}) => listShow(id, title, day, { myStatus: 'going', myTicket: status === undefined ? undefined : { status, providerOverride: null, accessMethod: null, questionResolved: false }, ...extra })
  const upcoming = [
    ticketed('10000000-0000-4000-8000-000000000b01', 'Secured Show', '10', 'secured'),
    ticketed('10000000-0000-4000-8000-000000000b02', 'Waiting Show', '11', 'not_yet'),
    ticketed('10000000-0000-4000-8000-000000000b03', 'Blank Show', '12', null),
    ticketed('10000000-0000-4000-8000-000000000b04', 'No Record Show', '13', undefined, { myStatus: null }),
  ]
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json(upcoming), '/api/shows/past': json(none) }, async (view) => {
    const select = field(view, 'Filter by your ticket')
    assert.ok(select, 'the filter is on the Upcoming list, beside the RSVP filter')
    assert.deepEqual([...select.options].map((option) => [option.value, option.textContent]), [
      ['all', 'All tickets'], ['secured', 'Ticket secured'], ['not_yet', 'Ticket not yet secured'], ['none', 'No ticket status'],
    ])
    assert.equal(select.value, 'all')
    assert.equal(cards(view).length, 4)
    await pick(view, 'Filter by your ticket', 'secured')
    assert.deepEqual(cards(view), ['Secured Show'])
    assert.match(view.text(), /1 upcoming show/)
    await pick(view, 'Filter by your ticket', 'not_yet')
    assert.deepEqual(cards(view), ['Waiting Show'])
    await pick(view, 'Filter by your ticket', 'none')
    assert.deepEqual(cards(view), ['Blank Show', 'No Record Show'], 'unspecified is a null status or no record at all')
    await pick(view, 'Filter by your ticket', 'all')
    assert.equal(cards(view).length, 4)
  })
})

test('Shows: the ticket filter combines with search, your RSVP and the group filters, Clear group filters leaves it alone, and an empty result says so', async (t) => {
  const ann = person('10000000-0000-4000-8000-0000000000a1', 'Ann')
  const make = (id, title, day, status, myStatus, rsvps = {}) => listShow(id, title, day, {
    myStatus, myTicket: { status, providerOverride: null, accessMethod: null, questionResolved: false },
    rsvps: { going: [], maybe: [], not_going: [], ...rsvps },
  })
  const upcoming = [
    make('10000000-0000-4000-8000-000000000c01', 'Alpha Night', '10', 'secured', 'going', { going: [ann] }),
    make('10000000-0000-4000-8000-000000000c02', 'Beta Night', '11', 'secured', 'maybe', { maybe: [ann] }),
    make('10000000-0000-4000-8000-000000000c03', 'Gamma Night', '12', 'not_yet', 'going', { going: [ann] }),
    make('10000000-0000-4000-8000-000000000c04', 'Alpha Day', '13', 'secured', 'going'),
  ]
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json(upcoming), '/api/shows/past': json(none) }, async (view) => {
    await pick(view, 'Filter by your ticket', 'secured')
    assert.deepEqual(cards(view), ['Alpha Night', 'Beta Night', 'Alpha Day'])
    // Search.
    const input = view.container.querySelector('input[type="search"]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set.call(input, 'night')
      input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    assert.deepEqual(cards(view), ['Alpha Night', 'Beta Night'])
    // Your own RSVP.
    await pick(view, 'Filter by your RSVP', 'going')
    assert.deepEqual(cards(view), ['Alpha Night'])
    await pick(view, 'Filter by your RSVP', 'all')
    // The group RSVP chips: someone is Going, and a ticket secured by you.
    await press(view, chip(view, 'Going'))
    assert.deepEqual(cards(view), ['Alpha Night'], 'Ann is Going on Alpha Night; Beta Night is only Maybe')
    await press(view, chip(view, 'Ann'))
    assert.deepEqual(cards(view), ['Alpha Night'])
    // Clear group filters does not clear the ticket filter or the search.
    await press(view, chip(view, 'Clear group filters'))
    assert.deepEqual(cards(view), ['Alpha Night', 'Beta Night'])
    assert.equal(field(view, 'Filter by your ticket').value, 'secured')
    // Nothing matches: the same empty message as the other filters, and a way back.
    await pick(view, 'Filter by your RSVP', 'maybe')
    assert.deepEqual(cards(view), ['Beta Night'])
    await pick(view, 'Filter by your ticket', 'not_yet')
    assert.match(view.text(), /No shows match/)
    assert.ok([...view.container.querySelectorAll('button')].some((button) => button.textContent.trim() === 'Clear search and filters'), 'and a way back')
    assert.deepEqual(cards(view), [])
    await pick(view, 'Filter by your ticket', 'all')
    assert.deepEqual(cards(view), ['Beta Night'])
  })
})

test('Shows: the ticket filter is for Upcoming only, so Past neither shows it nor applies it, and Upcoming keeps it', async (t) => {
  const upcoming = [listShow('10000000-0000-4000-8000-000000000d01', 'Held Show', '10', { myStatus: 'going', myTicket: { status: 'secured' } })]
  const pastShow = listShow('10000000-0000-4000-8000-000000000d02', 'Old Show', '09', { date_time: '2020-01-09T01:00:00Z' })
  const routes = { '/api/shows/upcoming': json(upcoming), '/api/shows/past': json({ ...none, shows: [pastShow] }) }
  await mount(t, page('app/shows/ShowsPage.tsx'), routes, async (view) => {
    await pick(view, 'Filter by your ticket', 'not_yet')
    assert.deepEqual(cards(view), [])
    await selectTab(view, 'Past')
    assert.equal(field(view, 'Filter by your ticket'), null, 'no ticket control on Past')
    assert.deepEqual(cards(view), ['Old Show'], 'the Upcoming ticket filter does not hide past shows')
    assert.ok(!view.text().includes('No ticket status'))
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => button.getAttribute('aria-label') === 'Filters, active filters'), 'the Filters button is not marked active by a filter Past does not use')
    await selectTab(view, 'Upcoming')
    assert.equal(field(view, 'Filter by your ticket').value, 'not_yet', 'coming back to Upcoming still has it')
    assert.deepEqual(cards(view), [])
    assert.ok([...view.container.querySelectorAll('button')].some((button) => button.getAttribute('aria-label') === 'Filters, active filters'), 'Upcoming marks the Filters button')
  })
})

test('Calendar: the ticket filter is not in the calendar view, which has no list filters', async (t) => {
  globalThis.routeStatesSearch = 'view=calendar&month=2099-01'
  try {
    await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/month': json({ month: '2099-01', shows: [listShow('10000000-0000-4000-8000-000000000c09', 'Calendar Night', '06')] }), '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
      assert.ok(view.has('button.cal-day'))
      assert.equal(field(view, 'Filter by your ticket'), null)
      assert.equal(field(view, 'Filter by your RSVP'), null)
    })
  } finally {
    delete globalThis.routeStatesSearch
  }
})

test('Shows: the ticket filter select is a labelled native control, and no ticket filter means no expense or purchase prompt', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json(upcomingFixture), '/api/shows/past': json(none) }, async (view) => {
    const select = field(view, 'Filter by your ticket')
    assert.equal(select.tagName, 'SELECT', 'keyboard and screen reader behaviour of a native select')
    assert.equal(select.closest('.show-select-ticket')?.parentElement?.className, 'show-filter-panel', 'in the same filter panel as the RSVP and sort selects')
    assert.ok(field(view, 'Filter by your RSVP').closest('.show-filter-panel') === select.closest('.show-filter-panel'))
    assert.doesNotMatch(view.text(), /expense|price paid/i, 'DEC-124: nothing asks for an expense')
  })
})

// --- V2.2 WS-D (FT-0345): the Past tab's search is applied to the whole history by the server, before paging --------------

test('Shows: searching the Past tab asks the server for the whole history after a pause, from the first page, and leaves Upcoming alone', async (t) => {
  const asked = []
  let upcomingReads = 0
  const past = (_init, url) => { asked.push(Object.fromEntries(url.searchParams)); return json({ shows: [listShow('50000000-0000-4000-8000-000000000001', 'Needle Night', '10')], pagination: { page: 1, limit: 20, total: 1, totalPages: 1, hasNext: false, hasPrev: false } }) }
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': () => { upcomingReads++; return json([]) }, '/api/shows/past': past }, async (view) => {
    await selectTab(view, 'Past')
    assert.equal(asked.length, 1)
    assert.equal(asked[0].search, undefined, 'no search: the list is read as before')
    const input = view.container.querySelector('input[type="search"]')
    const prototype = view.window.HTMLInputElement.prototype
    await act(async () => {
      Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, '  needle ')
      input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    assert.equal(asked.length, 1, 'typing alone does not ask')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)) })
    await view.settle()
    assert.equal(asked.length, 2)
    assert.equal(asked[1].search, 'needle', 'trimmed, after a pause')
    assert.equal(asked[1].page, '1', 'from the first page')
    assert.equal(upcomingReads, 1, 'the upcoming list is not read again')
    assert.match(view.text(), /Needle Night/)
  })
})

test('Shows: a filter changed before Upcoming has arrived still loads it, and a failed past read leaves a loaded Upcoming on screen', async (t) => {
  const upcoming = [listShow('50000000-0000-4000-8000-0000000000f1', 'Coming Soon', '12', { myStatus: 'going' })]
  let hold = true, pastFails = false, upcomingReads = 0
  const routes = {
    '/api/shows/upcoming': (init) => {
      upcomingReads += 1
      if (!hold) return json(upcoming)
      return new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    },
    '/api/shows/past': () => (pastFails ? failure() : json({ shows: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0, hasNext: false, hasPrev: false } })),
  }
  await mount(t, page('app/shows/ShowsPage.tsx'), routes, async (view) => {
    assert.doesNotMatch(view.text(), /Coming Soon/)
    hold = false
    await pick(view, 'Filter by your RSVP', 'going')
    assert.match(view.text(), /Coming Soon/, 'the replaced full read is made again')
    const reads = upcomingReads
    pastFails = true
    await pick(view, 'Filter by your RSVP', 'all')
    assert.match(view.text(), /Coming Soon/)
    assert.doesNotMatch(view.text(), /Could not load shows/)
    assert.equal(upcomingReads, reads, 'Upcoming is not read again once it is loaded')
  })
})

// --- Shows that are going on ------------------------------------------------------------------------------------

const MINUTE = 60_000
/** Runs `run` with long waits held back: `due()` lists them in milliseconds, `pass()` lets the shortest one pass. */
async function withHeldTimers(run) {
  const real = globalThis.setTimeout, clear = globalThis.clearTimeout
  const held = new Map()
  globalThis.setTimeout = (work, ms = 0, ...rest) => {
    if (ms < 150) return real(work, ms, ...rest)
    const timer = real(() => {}, 0)
    held.set(timer, { work, ms })
    return timer
  }
  globalThis.clearTimeout = (timer) => { held.delete(timer); clear(timer) }
  const due = () => [...held.values()].map(({ ms }) => Math.round(ms)).sort((a, b) => a - b)
  const pass = async (view, ms) => {
    const [timer, { work }] = [...held].find(([, entry]) => Math.abs(entry.ms - ms) <= (ms < 30 * MINUTE ? 0 : 3_000)) ?? assert.fail(`nothing waits ${ms}: ${due()}`)
    held.delete(timer)
    await act(async () => { work() })
    await view.settle()
  }
  try { await run({ due, pass }) } finally { globalThis.setTimeout = real; globalThis.clearTimeout = clear }
}
const happening = (view) => view.text().includes('Happening now')

test('Shows: the lists are read again when a show that is going on ends, by the server\'s clock on a device whose own is wrong', async (t) => {
  const { noteServerTime } = await import(new URL('lib/server-clock.ts', root).href)
  const given = (at) => noteServerTime({ headers: new Headers({ date: new Date(at).toUTCString() }) })
  t.after(() => given(Date.now()))
  for (const [name, wrongBy] of [['right', 0], ['two hours ahead', 120 * MINUTE], ['two hours behind', -120 * MINUTE]]) {
    const server = () => Date.now() - wrongBy
    const end = new Date(server() + 30 * MINUTE).toISOString()
    given(server())
    let over = false
    const show = listShow(upcomingFixture[0].id, 'On Tonight', '10', { date_time: new Date(server() - 60 * MINUTE).toISOString(), ongoingUntil: end })
    await withHeldTimers(async ({ pass }) => mount(t, page('app/shows/ShowsPage.tsx'), {
      '/api/shows/upcoming': () => json(over ? [] : [show]), '/api/shows/past': () => json(none),
    }, async (view) => {
      assert.ok(happening(view), `${name}: marked`)
      const before = view.requests.length
      over = true
      await pass(view, 30 * MINUTE)
      assert.ok(view.requests.length > before && !happening(view), `${name}: gone once it is over`)
    }, { [GROUPING_KEY]: 'off' }))
  }
})

test('Shows: when the server does not think a show is over yet, the lists are read again later, a few times and no more', async (t) => {
  const show = listShow(upcomingFixture[0].id, 'On Tonight', '10', { date_time: new Date(Date.now() - 60 * MINUTE).toISOString(), ongoingUntil: new Date(Date.now() - 1).toISOString() })
  let over = false
  await withHeldTimers(async ({ due, pass }) => mount(t, page('app/shows/ShowsPage.tsx'), {
    '/api/shows/upcoming': () => json(over ? [] : [show]), '/api/shows/past': () => json(none),
  }, async (view) => {
    for (const wait of [200, 30_000, 60_000, 120_000]) {
      await pass(view, wait)
      assert.ok(happening(view))
    }
    over = true
    await pass(view, 240_000)
    assert.ok(!happening(view), 'the mark goes with the first answer that says so')
    assert.deepEqual(due().filter((ms) => ms >= 30_000), [], 'and nothing is asked any more')
  }, { [GROUPING_KEY]: 'off' }))
})
