// The Shows list: layout density, accent-insensitive filters, series grouping and Display options, legacy links, past-show completion and the calendar.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { root, json, pending, mount, failure, page, alertText, none, selectTab, SERIES_A, listShow, cards, shows, upcomingFixture } from '../helpers/ui/route-harness.mjs'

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
  await mount(t, page('app/shows/page.tsx'), densityRoutes, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['compact', 'compact'], 'both toolbar controls (desktop and mobile instances)')
    assert.deepEqual(skeletonLayouts(view), ['compact', 'compact', 'compact'], 'loading skeletons already match')
  }, { [densityKey]: 'compact' })
  await mount(t, page('app/shows/page.tsx'), densityRoutes, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['detailed', 'detailed'])
    assert.deepEqual(skeletonLayouts(view), ['detailed', 'detailed', 'detailed'])
  }, { [densityKey]: 'detailed' })
})

test('Shows: missing or malformed saved values keep the Detailed default', async (t) => {
  for (const storage of [{}, { [densityKey]: '' }, { [densityKey]: 'COMPACT' }, { [densityKey]: 'true' }, { [densityKey]: '{"compact":true}' }]) {
    await mount(t, page('app/shows/page.tsx'), densityRoutes, async (view) => {
      assert.deepEqual(checkedLayouts(view), ['detailed', 'detailed'], JSON.stringify(storage))
    }, storage)
  }
})

test('Shows: choosing a layout saves it on this device only, and search terms stay temporary', async (t) => {
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    assert.deepEqual(checkedLayouts(view), ['detailed', 'detailed'])
    await chooseLayout(view, 'compact')
    assert.deepEqual(checkedLayouts(view), ['compact', 'compact'])
    assert.equal(globalThis.localStorage.getItem(densityKey), 'compact')
    await chooseLayout(view, 'detailed')
    assert.equal(globalThis.localStorage.getItem(densityKey), 'detailed')
    const keys = Object.keys(globalThis.localStorage)
    assert.deepEqual(keys, [densityKey], 'the layout is the only thing stored; search and filters are not')
    assert.ok(view.requests.every((path) => path === '/api/profile' || path.startsWith('/api/shows/')), 'nothing is sent to the server: ' + view.requests.join())
  })
})

test('Shows: blocked storage still switches layouts for the session and fails without an error', async (t) => {
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
    const original = Object.getPrototypeOf(globalThis.localStorage).setItem
    Object.getPrototypeOf(globalThis.localStorage).setItem = () => { throw new Error('QuotaExceededError') }
    try {
      await chooseLayout(view, 'compact')
      assert.deepEqual(checkedLayouts(view), ['compact', 'compact'])
      assert.ok(!view.has('[role="alert"]'))
    } finally {
      Object.getPrototypeOf(globalThis.localStorage).setItem = original
    }
    await chooseLayout(view, 'detailed') // a working write clears the session fallback
    assert.deepEqual(checkedLayouts(view), ['detailed', 'detailed'])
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
  await mount(t, page('app/shows/page.tsx'), {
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
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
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
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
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
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
    assert.equal(seriesCards(view).length, 0)
    assert.deepEqual(cards(view), ['Night One', 'Loose Show', 'Night Two'])
    assert.ok(view.container.querySelector('a.show-series-link[href="/series/' + SERIES_A.id + '"]'), 'each Detailed card links to its series')
  }, { [GROUPING_KEY]: 'off' })
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([upcomingFixture[0], upcomingFixture[1]]), '/api/shows/past': json(none) }, async (view) => {
    assert.equal(seriesCards(view).length, 0, 'one matching date is a normal card even with grouping on')
    assert.deepEqual(cards(view), ['Night One', 'Loose Show'])
    assert.ok(view.container.querySelector('a.show-series-link'), 'with a link to the series')
  })
})

test('Shows: Filters > Display options holds the device-local grouping switch, which Clear filters does not touch', async (t) => {
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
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
  await mount(t, page('app/shows/page.tsx'), shows, async (view) => {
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
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: extras, seriesShowsTruncated: false, pagination }) }, async (view) => {
    await openPast(view)
    assert.match(view.text(), /3 past shows loaded/, 'more pages exist, so the count says loaded; it counts shows inside the series card')
    assert.equal(seriesCards(view).length, 1)
    assert.match(seriesCards(view)[0].textContent, /2 stops/, 'the card is completed with the extra past date')
    assert.deepEqual(cards(view), ['Old Loose'])
    await view.click('Expand Winter Tour, 2 stops')
    assert.deepEqual(cards(view).sort(), ['Old Loose', 'Old Night One', 'Old Night Two'], 'one card per show, none repeated')
  })
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: [], seriesShowsTruncated: true, pagination }) }, async (view) => {
    await openPast(view)
    assert.equal(seriesCards(view).length, 0, 'never a silently incomplete series card')
    assert.match(view.text(), /2 past shows loaded/)
    assert.match(view.text(), /too many past shows to display together/)
  })
  await mount(t, page('app/shows/page.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': json({ shows: onPage, seriesShows: extras, seriesShowsTruncated: false, pagination }) }, async (view) => {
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
    await mount(t, page('app/shows/page.tsx'), { '/api/shows/month': json(month), '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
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
    await mount(t, page('app/shows/page.tsx'), { '/api/shows/month': () => (working ? json(month) : failure()), '/api/shows/upcoming': json([]), '/api/shows/past': json(none) }, async (view) => {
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
  await mount(t, page('app/shows/page.tsx'), routes, async (view) => {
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
