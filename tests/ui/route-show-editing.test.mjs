// Show and series pages and their editors: the show page, series page and series field, the image dropzone, lineup editing, Edit Show, and dialog focus.
// Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, profile, json, pending, mount, failure, page, alertText, SERIES_A, listShow, cards, shows, withFeatures } from '../helpers/ui/route-harness.mjs'

const SHOW_ID = '10000000-0000-4000-8000-000000000d01'

const showPage = () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.ShowDetail, { showId: SHOW_ID }) }))

const seriesPageUsual = () => import(new URL('components/SeriesDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.SeriesDetail, { seriesId: SERIES_A.id }) }))
const seriesPageComponent = withFeatures(seriesPageUsual)

test('Show page: loading, missing, error with retry, and the Detailed card as the page heading with the member\'s own expenses', async (t) => {
  await mount(t, showPage, { [`/api/shows/${SHOW_ID}`]: pending }, async (view) => { assert.ok(view.has('[aria-label="Loading show"]')) })
  await mount(t, showPage, { [`/api/shows/${SHOW_ID}`]: json({ error: 'Show not found' }, 404) }, async (view) => {
    assert.match(view.text(), /This show doesn.t exist/)
    assert.ok(!view.has('[role="alert"]'))
  })
  let working = false
  const ready = listShow(SHOW_ID, 'Dedicated Night', '15', { series_id: SERIES_A.id, series: SERIES_A })
  await mount(t, showPage, {
    [`/api/shows/${SHOW_ID}`]: () => (working ? json(ready) : failure()),
    [`/api/shows/${SHOW_ID}/costs`]: json({ costs: [] }),
  }, async (view) => {
    assert.match(alertText(view), /Could not load this show/)
    working = true
    await view.click('Try again')
    assert.equal(view.container.querySelector('h1').textContent.replace('Past', '').trim(), 'Dedicated Night')
    assert.ok(view.container.querySelector('a[href="/shows"]'), 'back to the list')
    assert.ok(view.container.querySelector('a.show-hero-series[href="/series/' + SERIES_A.id + '"]'), 'the show links to its series')
    assert.ok(view.requests.includes(`/api/shows/${SHOW_ID}/costs`), 'the expenses section loads the caller\'s own costs')
    assert.equal(view.container.querySelectorAll('article.show-overview').length, 1, 'the page is one show overview, not a list card')
    assert.equal(view.container.querySelectorAll('article.show-row').length, 0)
    assert.ok(view.container.querySelector('.show-hero h1'), 'the title is the masthead heading')
    assert.ok(view.container.querySelector('.show-hero .show-plan'), 'the member\'s plan sits in the header (tests/ui/show-page.test.mjs)')
  })
})

test('Series page: missing and empty states, upcoming-first order, More actions menu, admin-only delete', async (t) => {
  const seriesUrl = `/api/series/${SERIES_A.id}`
  const doc = () => globalThis.document
  const win = () => doc().defaultView
  const openGroupMenu = async (view) => {
    const trigger = view.container.querySelector('button[aria-label="More group actions"]')
    assert.ok(trigger, 'More group actions menu trigger')
    await act(async () => { trigger.dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await view.settle()
    return [...doc().querySelectorAll('[role="menu"] [role="menuitem"]')].map((node) => node.textContent.trim())
  }
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ error: 'Group not found' }, 404) }, async (view) => {
    assert.match(view.text(), /This group doesn.t exist/)
  })
  const noneLeft = { [`${seriesUrl}/candidates`]: json({ shows: [] }) }
  const adminProfile = json({ ...profile, is_admin: true })
  const actions = (view) => [...view.container.querySelectorAll('[aria-label="Group actions"] button')].map((button) => button.textContent.trim()).filter(Boolean)
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: [] }) }, async (view) => {
    assert.deepEqual(actions(view), ['New show', 'Share'], 'a member adds new shows; which group an existing one is in is an administrator’s decision')
    assert.match(view.text(), /No shows yet.*An administrator can add shows that already exist/s)
    assert.ok(!view.has('.group-picker'))
  })
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: [] }), ...noneLeft, '/api/profile': adminProfile }, async (view) => {
    assert.equal(view.container.querySelector('h1').textContent, 'Winter Tour')
    assert.match(view.text(), /No shows yet/)
    // FT-0372: adding existing shows is the first visible action and creating one stands beside it. FT-0378: Share is visible too.
    assert.deepEqual(actions(view), ['Add shows', 'New show', 'Share'])
    assert.ok(view.container.querySelector('button[aria-label="Share group"]'))
    assert.match(view.text(), /Every show in Show Tracker already belongs to a group/)
    const menuLabels = await openGroupMenu(view)
    assert.deepEqual(menuLabels, ['Edit group', 'Suggest a correction', 'Delete group'])
  })
  const dates = [
    listShow('10000000-0000-4000-8000-000000000e01', 'Opening Night', '05', { date_time: '2020-01-05T01:00:00Z', myStatus: 'going' }),
    listShow('10000000-0000-4000-8000-000000000e02', 'Closing Night', '20', { myStatus: 'going', myTicket: { status: 'secured' } }),
  ]
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }) }, async (view) => {
    const headings = [...view.container.querySelectorAll('.detail-section-head > h2')].map((node) => node.textContent)
    assert.deepEqual(headings, ['Next stop', 'Past stops'], 'upcoming first, then past history')
    assert.deepEqual(cards(view), ['Closing Night', 'Opening Night'])
    assert.equal(view.container.querySelector('.group-say').textContent, 'You went to the first stop, and you’re going to the one ahead. Ticket secured.')
    assert.ok(!view.has('.detail-figures'), 'one sentence takes the place of the figures')
    assert.ok(!view.has('.whos-going'), 'one date ahead needs no table')
    assert.ok(!view.has('.series-date, .series-date-actions'), 'no standalone Remove button or spacing wrapper beneath the cards')
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => /Remove from group/.test(button.textContent)), 'the action lives in each card\'s overflow menu')
    assert.deepEqual(await openGroupMenu(view), ['Edit group', 'Suggest a correction'], 'delete is for administrators only')
    assert.ok(![...view.container.querySelectorAll('a.show-series-link')].length, 'the page itself already names the series')
  })
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }), '/api/profile': adminProfile }, async (view) => {
    assert.deepEqual(await openGroupMenu(view), ['Edit group', 'Suggest a correction', 'Delete group'])
  })
  await mount(t, seriesPageUsual, { [seriesUrl]: json({ series: SERIES_A, shows: dates }) }, async (view) => {
    assert.deepEqual(await openGroupMenu(view), ['Edit group'], 'nobody is offered a report while corrections are off')
  })
})

test('Series page: an empty group picks its first shows on the page, and the choice is what is sent', async (t) => {
  const seriesUrl = `/api/series/${SERIES_A.id}`
  const candidates = Array.from({ length: 8 }, (_, i) => listShow(`10000000-0000-4000-8000-0000000009${String(i).padStart(2, '0')}`, `Loose ${i + 1}`, '10'))
  const press = async (view, node) => { await act(async () => { node.click() }); await view.settle() }
  const button = (view, text) => [...view.container.querySelectorAll('.group-picker button')].find((node) => node.textContent.trim() === text)
  let sent = null, failing = true
  await mount(t, seriesPageComponent, {
    '/api/profile': json({ ...profile, is_admin: true }),
    [seriesUrl]: () => json({ series: SERIES_A, shows: sent ? [candidates[1]] : [] }),
    [`${seriesUrl}/candidates`]: json({ shows: candidates }),
    [`${seriesUrl}/shows`]: (init) => { if (failing) return json({ error: 'Someone added it first' }, 409); sent = JSON.parse(init.body); return json({ ok: true }) },
  }, async (view) => {
    const boxes = () => [...view.container.querySelectorAll('.group-picker input[type="checkbox"]')]
    assert.equal(boxes().length, 6, 'the first six, the rest on request')
    assert.equal(button(view, 'Add selected shows').disabled, true)
    await press(view, button(view, 'Show 2 more'))
    assert.equal(boxes().length, 8)
    await press(view, boxes()[1])
    await press(view, button(view, 'Add 1 show'))
    assert.match(alertText(view), /Someone added it first/)
    assert.equal(boxes()[1].checked, true, 'a failure keeps the choice')
    failing = false
    await press(view, button(view, 'Add 1 show'))
    assert.deepEqual(sent, { show_ids: [candidates[1].id] })
    assert.deepEqual(cards(view), ['Loose 2'], 'the page shows the group')
    assert.ok(!view.has('.group-picker'))
  })
})

test('Series page: Who’s going lists people by date ahead, the viewer first, and a long list stays short until asked', async (t) => {
  const seriesUrl = `/api/series/${SERIES_A.id}`
  const ME = '50000000-0000-4000-8000-000000000001'
  const member = (id, displayName) => ({ userId: id, displayName, avatarUrl: null, username: null })
  const me = member(ME, 'Zed Viewer'), alex = member('50000000-0000-4000-8000-000000000002', 'Alex Morgan'), alexR = member('50000000-0000-4000-8000-000000000003', 'Alex Reed')
  const crowd = ['Bo', 'Cy', 'Di', 'Ed', 'Flo'].map((name) => ({ userId: null, displayName: name, avatarUrl: null }))
  const day = (n, going, maybe = [], not_going = [], extra = {}) => listShow(`10000000-0000-4000-8000-000000000c0${n}`, `Stop ${n}`, String(9 + n).padStart(2, '0'), { rsvps: { going, maybe, not_going }, ...extra })
  const past = day(9, [me, alex], [], [], { date_time: '2020-01-05T01:00:00Z', myStatus: 'going' })
  const ahead = [day(1, [alex, me, ...crowd], [], [], { myStatus: 'going' }), day(2, [], [alexR]), day(3, [alex], [], [alexR])]
  const table = (view) => [...view.container.querySelectorAll('.whos-going tbody tr')].map((row) => [
    row.querySelector('.going-person > :last-child').textContent, ...[...row.querySelectorAll('td .sr-only')].map((cell) => cell.textContent),
  ])
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: [past, ...ahead], viewerId: ME }) }, async (view) => {
    assert.deepEqual(table(view).slice(0, 3), [
      ['You', 'Going', 'No answer', 'No answer'],
      ['Alex M.', 'Going', 'No answer', 'Going'],
      ['Alex R.', 'No answer', 'Maybe', 'Not going'],
    ], 'the past date has no column; namesakes are told apart')
    assert.equal(table(view).length, 5)
    const more = [...view.container.querySelectorAll('.whos-going button')].find((node) => /Show all 8 people/.test(node.textContent))
    await act(async () => { more.click() }); await view.settle()
    assert.equal(table(view).length, 8)
    assert.deepEqual([...view.container.querySelectorAll('.detail-section-head > h2')].map((node) => node.textContent), ['Next stop', 'After that', 'Past stops'])
    assert.ok(view.container.querySelector('article.show-row').compareDocumentPosition(view.container.querySelector('.whos-going')) & 4, 'on a phone the next show comes before the table')
    assert.match(view.container.querySelector('article[data-collapsed] .show-attendance').textContent, /Zed Viewer.*Alex Morgan/s, 'a past show names who went')
    await act(async () => { view.container.querySelectorAll('.whos-going thead button')[2].click() })
    assert.equal(globalThis.document.activeElement.id, `show-${ahead[2].id}`, 'a date leads to its show')
  })
  // Two dates of a tour say no more than their cards; nobody going or maybe is not a table either.
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: ahead.slice(0, 2), viewerId: ME }) }, async (view) => assert.ok(!view.has('.whos-going')))
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: [1, 2, 3].map((n) => day(n, [], [], [alex])), viewerId: ME }) }, async (view) => assert.ok(!view.has('.whos-going')))
})

test('Series page: Remove from group lives in the card overflow menu (past and upcoming), detaches without deleting, and cancel or failure keeps the show', async (t) => {
  const seriesUrl = `/api/series/${SERIES_A.id}`
  const pastId = '10000000-0000-4000-8000-000000000f01', upcomingId = '10000000-0000-4000-8000-000000000f02'
  const dates = [
    listShow(pastId, 'Opening Night', '05', { date_time: '2020-01-05T01:00:00Z', myStatus: 'going' }),
    listShow(upcomingId, 'Closing Night', '20'),
  ]
  const detach = (id) => `${seriesUrl}/shows/${id}`
  const doc = () => globalThis.document
  const win = () => doc().defaultView
  const press = async (view, node) => { await act(async () => { node.dispatchEvent(new (win().MouseEvent)('click', { bubbles: true })) }); await view.settle() }
  const openMenu = async (view, title) => {
    const expand = view.container.querySelector(`button[aria-label="Expand ${title}"]`)
    if (expand) await press(view, expand)
    const trigger = view.container.querySelector(`button[aria-label="More options for ${title}"]`)
    assert.ok(trigger, `the overflow menu of ${title}`)
    await act(async () => { trigger.dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await view.settle()
    return [...doc().querySelectorAll('[role="menu"] [role="menuitem"]')]
  }
  const removeItem = (items) => items.find((item) => item.textContent.trim() === 'Remove from group')
  const dialogButton = (label) => [...doc().querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === label)

  // Both a past and an upcoming date offer it, keyboard-operable (Enter on the trigger), distinct from the destructive Delete.
  const admin = json({ ...profile, is_admin: true })
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }), '/api/profile': admin }, async (view) => {
    for (const title of ['Opening Night', 'Closing Night']) {
      const items = await openMenu(view, title)
      const item = removeItem(items)
      assert.ok(item, `${title}: Remove from group is in the menu`)
      assert.ok(item.querySelector('svg'), 'with an icon')
      assert.notEqual(item.getAttribute('data-variant'), 'destructive', 'not styled as Delete')
      const labels = items.map((entry) => entry.textContent.trim())
      assert.ok(labels.indexOf('Remove from group') < labels.indexOf('Move to recycling bin'), 'kept apart from, and before, the destructive entry')
      assert.equal(items.find((entry) => entry.textContent.trim() === 'Move to recycling bin').getAttribute('data-variant'), 'destructive')
      await act(async () => { doc().dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Escape', bubbles: true })) })
      await view.settle()
    }
  })

  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }) }, async (view) => {
    for (const title of ['Opening Night', 'Closing Night']) assert.ok(!removeItem(await openMenu(view, title)), `${title}: a member is not offered it`)
  })
  // A festival says what does not go with the day.
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: { ...SERIES_A, type: 'festival' }, shows: [dates[1]] }), '/api/profile': admin }, async (view) => {
    await press(view, removeItem(await openMenu(view, 'Closing Night')))
    assert.match(doc().querySelector('[role="dialog"]').textContent, /Earned badges stay, with their dates\. Whole-festival expenses, the festival guide and the festival color stay with “Winter Tour”\..*has no days left/)
  })

  // Confirmation: Cancel sends nothing; confirming detaches exactly that show and reloads the series.
  let removed = false
  const requests = []
  const routes = {
    '/api/profile': admin,
    [seriesUrl]: () => json({ series: SERIES_A, shows: removed ? dates.filter((show) => show.id !== pastId) : dates }),
    [detach(pastId)]: (init) => { requests.push(init?.method); removed = true; return json({ ok: true }) },
  }
  await mount(t, seriesPageComponent, routes, async (view) => {
    await press(view, removeItem(await openMenu(view, 'Opening Night')))
    assert.match(doc().querySelector('[role="dialog"]').textContent, /Remove from group\?.*Opening Night.*stays in Shows/s)
    await press(view, dialogButton('Cancel'))
    assert.deepEqual(requests, [], 'Cancel sends no request')
    assert.deepEqual(cards(view), ['Closing Night', 'Opening Night'])

    await press(view, removeItem(await openMenu(view, 'Opening Night')))
    await press(view, dialogButton('Remove'))
    assert.deepEqual(requests, ['DELETE'], 'one DELETE for that show only')
    assert.deepEqual(cards(view), ['Closing Night'], 'the page reloads without the detached date')
    assert.ok(!view.requests.includes(`/api/shows/${pastId}`), 'the show itself is never deleted')
    assert.ok(!doc().querySelector('[role="dialog"]'), 'the dialog closes after success')
  })

  // A failed request keeps the dialog open with the error, keeps the show, and does not reload.
  await mount(t, seriesPageComponent, { [seriesUrl]: json({ series: SERIES_A, shows: dates }), [detach(upcomingId)]: json({ error: 'Not allowed' }, 403), '/api/profile': admin }, async (view) => {
    const before = view.requests.filter((path) => path === seriesUrl).length
    await press(view, removeItem(await openMenu(view, 'Closing Night')))
    await press(view, dialogButton('Remove'))
    assert.match(doc().querySelector('[role="dialog"]').textContent, /Not allowed/)
    assert.deepEqual(cards(view), ['Closing Night', 'Opening Night'], 'the show is preserved')
    assert.equal(view.requests.filter((path) => path === seriesUrl).length, before, 'no reload after a failure')
  })
})

test('Remove from group is offered only where a card is on its own series page', async (t) => {
  // The Shows list renders series dates and loose shows, and ShowActions without the callback has no such item.
  const { ShowActions } = await import(new URL('components/ShowActions.tsx', root).href)
  const show = { id: 'fixture-show', title: 'Fixture Show', date_time: '2099-01-01T01:00:00Z', time_local: '20:00', venue: 'Fixture Hall', city: 'Fixture City' }
  const menu = (props) => async () => ({ default: () => createElement(ShowActions, { show, isPast: false, hasLineup: false, onCopyInfo() {}, onCopyLink() {}, ...props }) })
  for (const [props, expected] of [[{}, false], [{ onRemoveFromSeries() {} }, true]]) {
    await mount(t, menu(props), {}, async (view) => {
      const trigger = view.container.querySelector('button[aria-label="More options for Fixture Show"]')
      await act(async () => { trigger.dispatchEvent(new globalThis.document.defaultView.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
      await view.settle()
      const labels = [...globalThis.document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim())
      assert.equal(labels.includes('Remove from group'), expected)
    })
  }
  await mount(t, page('app/shows/ShowsPage.tsx'), shows, async (view) => {
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => /Remove from group/.test(button.textContent)))
    const source = readFileSync(new URL('app/shows/ShowsPage.tsx', root), 'utf8')
    assert.ok(!/onRemoveFromSeries/.test(source), 'the Shows list never passes the callback')
  })
  for (const path of ['components/ShowDetail.tsx', 'components/home/LeadShow.tsx']) {
    assert.ok(!/onRemoveFromSeries/.test(readFileSync(new URL(path, root), 'utf8')), `${path} never passes the callback`)
  }
})

test('Series field: archived series (every date started) stay out of the list until asked for, and the show\'s own series is never lost', async (t) => {
  const { SeriesField } = await import(new URL('components/SeriesField.tsx', root).href)
  const row = (id, name, count, first, last, type = null) => ({ id, name, type, description: null, artwork_url: null, show_count: count, first_date: first, last_date: last })
  const ACTIVE = row('30000000-0000-4000-8000-0000000000a1', 'Spring Run', 2, '2020-01-05T01:00:00Z', '2099-01-05T01:00:00Z', 'tour')
  const EMPTY = row('30000000-0000-4000-8000-0000000000a2', 'Planned Tour', 0, null, null)
  const FESTIVAL = row('30000000-0000-4000-8000-0000000000a5', 'Harbor Lights', 0, null, null, 'festival')
  const OTHER = row('30000000-0000-4000-8000-0000000000a6', 'Warehouse Residency', 0, null, null, 'other')
  const OLD_A = row('30000000-0000-4000-8000-0000000000a3', 'Old Tour', 3, '2019-01-05T01:00:00Z', '2019-02-05T01:00:00Z')
  const OLD_B = row('30000000-0000-4000-8000-0000000000a4', 'Last Year Festival', 1, '2020-06-05T01:00:00Z', '2020-06-05T01:00:00Z')
  const doc = () => globalThis.document
  const win = () => doc().defaultView
  const field = (props) => async () => ({ default: () => createElement(SeriesField, { value: '', onChange() {}, ...props }) })
  const routes = (series) => ({ '/api/series': json({ series }) })
  const labels = () => [...doc().querySelectorAll('[role="menuitemradio"]')].map((item) => item.textContent.trim())
  const open = async (view) => {
    win().HTMLElement.prototype.scrollIntoView ??= () => {} // jsdom has none; the open menu scrolls its selected item into view
    const trigger = view.container.querySelector('[data-slot="select-control"]')
    await act(async () => { trigger.dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
    await view.settle()
  }
  const close = async (view) => { await act(async () => { doc().dispatchEvent(new (win().KeyboardEvent)('keydown', { key: 'Escape', bubbles: true })) }); await view.settle() }
  // The show/hide control is an item inside the open list.
  const toggle = () => [...doc().querySelectorAll('[role="menuitem"]')].find((item) => /^Archived groups/.test(item.textContent.trim()))
  const press = async (view, element) => {
    await act(async () => { element.dispatchEvent(new (win().MouseEvent)('click', { bubbles: true, cancelable: true })) })
    await view.settle()
  }

  // Default view (Add Show): active and empty series only; the archived ones are in a closed section with a count.
  await mount(t, field({}), routes([ACTIVE, EMPTY, FESTIVAL, OTHER, OLD_A, OLD_B]), async (view) => {
    assert.ok(![...view.container.querySelectorAll('button')].some((button) => /archived/i.test(button.textContent)), 'nothing under the field')
    await open(view)
    assert.deepEqual([...doc().querySelectorAll('[data-slot="dropdown-menu-label"]')].map((node) => node.textContent),
      ['Tours', 'Festivals', 'Other groups', 'Groups'])
    assert.equal(toggle().textContent.trim(), 'Archived groups (2)')
    assert.equal(toggle().getAttribute('aria-expanded'), 'false')
    const shown = labels()
    assert.ok(shown.some((label) => /^Spring Run/.test(label)), 'a series with an upcoming date is active')
    assert.ok(shown.some((label) => /^Planned Tour \(no shows yet\)/.test(label)), 'a series with no shows is active')
    assert.ok(!shown.some((label) => /Old Tour|Last Year Festival/.test(label)), 'archived series are hidden by default')
    assert.ok(shown.includes('None') && shown.some((label) => /Create group/.test(label)))

    await press(view, toggle())
    assert.ok(doc().querySelector('[role="menu"]'), 'opening the section leaves the list open')
    assert.equal(toggle().getAttribute('aria-expanded'), 'true')
    assert.ok(labels().some((label) => /^Old Tour/.test(label)) && labels().some((label) => /^Last Year Festival/.test(label)), 'revealed on request')
    await press(view, toggle())
    assert.ok(!labels().some((label) => /Old Tour/.test(label)), 'hidden again')
    await close(view)
  })

  // Edit Show of a historical show: its own archived series stays listed and selected without revealing the rest.
  await mount(t, field({ value: OLD_A.id, current: { id: OLD_A.id, name: OLD_A.name, description: null, artwork_url: null } }), routes([ACTIVE, OLD_A, OLD_B]), async (view) => {
    assert.match(view.container.querySelector('[data-slot="select-control"]').textContent, /Old Tour/, 'the assigned series is still the selected value')
    await open(view)
    assert.equal(toggle().textContent.trim(), 'Archived groups (2)')
    assert.ok(labels().some((label) => /^Old Tour/.test(label)), 'the current series is listed')
    assert.ok(!labels().some((label) => /Last Year Festival/.test(label)))
    await close(view)
  })

  // Even if the list cannot be loaded, the current series stays selectable (unchanged behaviour).
  await mount(t, field({ value: OLD_A.id, current: { id: OLD_A.id, name: OLD_A.name, description: null, artwork_url: null } }), { '/api/series': () => failure() }, async (view) => {
    await open(view)
    assert.ok(labels().includes('Old Tour'))
    assert.ok(!toggle())
  })

  // Add date on an archived series (series page): the preselected archived series is listed and selected.
  await mount(t, field({ value: OLD_B.id }), routes([ACTIVE, OLD_A, OLD_B]), async (view) => {
    assert.match(view.container.querySelector('[data-slot="select-control"]').textContent, /Last Year Festival/)
    await open(view)
    assert.ok(labels().some((label) => /^Last Year Festival/.test(label)) && !labels().some((label) => /^Old Tour/.test(label)))
    await close(view)
  })

  // An archived series that is the only one and in use has nothing to open or close.
  await mount(t, field({ value: OLD_A.id }), routes([ACTIVE, OLD_A]), async (view) => {
    await open(view)
    assert.ok(!toggle())
    assert.match(doc().querySelector('[role="menu"]').textContent, /Archived/, 'still under its own heading')
    await close(view)
  })

  // Choosing a revealed archived series reports it; no archived series means no link at all.
  let chosen = null
  await mount(t, field({ onChange: (id) => { chosen = id } }), routes([ACTIVE, OLD_A]), async (view) => {
    await open(view)
    await press(view, toggle())
    const item = [...doc().querySelectorAll('[role="menuitemradio"]')].find((entry) => /^Old Tour/.test(entry.textContent.trim()))
    await act(async () => { item.dispatchEvent(new (win().MouseEvent)('click', { bubbles: true })) })
    await view.settle()
    assert.equal(chosen, OLD_A.id)
  })
  await mount(t, field({}), routes([ACTIVE, EMPTY]), async (view) => {
    await open(view)
    assert.ok(!toggle() && !/Archived/.test(doc().querySelector('[role="menu"]').textContent), 'nothing archived: no section')
    await close(view)
  })
})

test('Image dropzone: a file dropped on an existing image reaches the drop handler', async (t) => {
  const { ImageDropzone } = await import(new URL('components/ui/image-dropzone.tsx', root).href)
  for (const hasImage of [false, true]) {
    const seen = []
    const props = {
      id: 'fixture-poster', label: 'Poster', hint: 'Synthetic hint', hasImage, previewUrl: null, onSelect() {}, onRemove() {},
      dragHandlers: { onDragOver: (e) => { e.preventDefault(); seen.push('over') }, onDrop: (e) => { e.preventDefault(); seen.push('drop') } },
    }
    await mount(t, async () => ({ default: () => createElement(ImageDropzone, props) }), {}, async (view) => {
      const target = hasImage
        ? [...view.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Remove')
        : view.container.querySelector('label')
      for (const type of ['dragover', 'drop']) {
        await act(async () => { target.dispatchEvent(new view.window.Event(type, { bubbles: true, cancelable: true })) })
      }
      assert.deepEqual(seen, ['over', 'drop'], hasImage ? 'with an image' : 'with no image')

      assert.ok(!view.container.querySelector('[aria-label="Remove image"]'), 'one Remove, no second X')
      if (!hasImage) return
      const overlay = () => view.container.querySelector('[data-slot="drop-overlay"]')
      const drag = async (type, relatedTarget = null) => {
        const event = new view.window.MouseEvent(type, { bubbles: true, cancelable: true, relatedTarget })
        Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files: [] } })
        await act(async () => { target.dispatchEvent(event) })
      }
      await drag('dragenter')
      assert.equal(overlay().textContent.trim(), 'Drop to replace image')
      await drag('dragleave', target.parentElement)
      assert.ok(overlay(), 'moving between the preview and its buttons keeps it')
      await drag('dragleave', view.window.document.body)
      assert.ok(!overlay(), 'leaving removes it')
      await drag('dragenter')
      await drag('drop')
      assert.ok(!overlay(), 'dropping removes it')
    })
  }
})

// ---- Lineup editor rows (MAINT-09.7) --------------------------------------------------------------------------------

const lineupId = (n) => `50000000-0000-4000-8000-00000000000${n}`

const savedLineup = [
  { artist: 'Linked Headliner', position: 'Headliner', artist_id: lineupId(1), entry_id: lineupId(4), image_url: 'https://i.scdn.co/image/fixture', spotify_id: '', spotify_url: '' },
  { artist: 'Unmatched Support', position: 'Support', artist_id: null, entry_id: lineupId(5) },
  { artist: 'Unmatched Local', position: 'Local', artist_id: null, entry_id: lineupId(6) },
]

async function lineupEditor(t, routes, run, initial = savedLineup) {
  const state = { list: [] }
  // Imported inside the loader: a menu library first loaded without a DOM never opens.
  const load = async () => {
    const { LineupEditor } = await import(new URL('components/show-editor/LineupEditor.tsx', root).href)
    const { useAppLookups } = await import(new URL('components/show-editor/use-app-lookups.ts', root).href)
    const { toEditorArtist } = await import(new URL('lib/show-editor/draft.ts', root).href)
    const { useState } = await import('react')
    const Editor = () => {
      const [list, setList] = useState(() => initial.map(toEditorArtist))
      const { lookups, dialog } = useAppLookups()
      state.list = list
      return createElement('div', null, createElement(LineupEditor, { lineup: list, onChange: setList, saved: initial, lookups, problem: () => undefined }), dialog)
    }
    return { default: Editor }
  }
  await mount(t, load, routes, async (view) => {
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const named = (label) => view.container.querySelector(`[aria-label="${label}"]`)
    const press = (element) => send(element, new view.window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const rows = () => [...view.container.querySelectorAll('ol[aria-label="Lineup order"] > li')]
    const rowOf = (artist) => rows().find((row) => row.querySelector('strong').textContent === artist)
    const actions = (artist) => [...rowOf(artist).querySelectorAll('.show-editor-actions button')]
    const open = async (artist) => { if (actions(artist).length === 0) await press(named(`Options for ${artist}`)) }
    const choose = async (artist, label) => { await open(artist); await press(actions(artist).find((item) => item.textContent.trim() === label)) }
    /** Focus moves a moment after the change that took the pressed control away. */
    const later = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)) })
    await run({ view, state, named, press, send, open, actions, choose, rows, rowOf, later })
  })
}

test('Lineup rows: the full name and billing are on the row; everything else is under its options', async (t) => {
  await lineupEditor(t, {}, async ({ view, open, actions, rows }) => {
    assert.ok(!/Linked$/m.test(view.text()), 'no permanent link badge')
    assert.deepEqual(rows().map((row) => row.querySelector('strong').textContent), savedLineup.map((entry) => entry.artist), 'names are text, which wraps')
    assert.equal(view.container.querySelectorAll('ol input').length, 0)
    assert.ok(rows()[0].querySelector('img'), 'artist image kept')
    for (const row of rows()) {
      assert.deepEqual([...row.querySelectorAll('button')].map((button) => button.getAttribute('aria-label')), [`Options for ${row.querySelector('strong').textContent}`])
      assert.deepEqual([...row.querySelectorAll('select option')].map((option) => option.textContent), ['Headliner', 'Support', 'Local'])
    }
    await open('Linked Headliner')
    assert.deepEqual(actions('Linked Headliner').map((item) => item.textContent.trim()), ['Up', 'Down', 'Second set', 'Change artist', 'Unlink', 'Remove'])
    assert.ok(actions('Linked Headliner')[0].disabled, 'the first entry cannot move up')
    await open('Unmatched Local')
    assert.deepEqual(actions('Unmatched Local').map((item) => item.textContent.trim()), ['Up', 'Down', 'Second set', 'Link artist', 'Remove'])
    assert.ok(actions('Unmatched Local')[1].disabled, 'the last entry cannot move down')
  })
})

test('Lineup options: moving, unlinking, renaming and removing keep the entry ids; a changed name still asks about the same act', async (t) => {
  await lineupEditor(t, {}, async ({ view, state, choose, open, rowOf, later }) => {
    await choose('Linked Headliner', 'Down')
    await later()
    assert.deepEqual(state.list.map((entry) => entry.entry_id), [lineupId(5), lineupId(4), lineupId(6)])
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'Options for Linked Headliner', 'focus follows the entry')

    await choose('Linked Headliner', 'Unlink')
    assert.deepEqual([state.list[1].artist_id, state.list[1].entry_id, state.list[1].artist], [null, lineupId(4), 'Linked Headliner'])
    assert.ok(!/same act as/.test(view.text()), 'unlinking alone does not ask')

    await open('Unmatched Local')
    const input = rowOf('Unmatched Local').querySelector('input')
    const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, 'value').set
    await act(async () => { setter.call(input, 'Another Act'); input.dispatchEvent(new view.window.Event('input', { bubbles: true })) })
    assert.equal(state.list[2].entry_id, lineupId(6))
    assert.match(view.text(), /Is this still the same act as “Unmatched Local”\?/)

    await choose('Unmatched Support', 'Remove')
    assert.deepEqual(state.list.map((entry) => entry.entry_id), [lineupId(4), lineupId(6)])
    await later()
    assert.equal(view.window.document.activeElement.getAttribute('aria-label'), 'Options for Linked Headliner', 'the keyboard goes on beside it')
  })
})

test('Lineup options: choosing another artist profile keeps the entry and its billing, and asks whether it is the same act', async (t) => {
  const identity = { id: lineupId(2), artist_name: 'Replacement Act', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null, is_active: true }
  await lineupEditor(t, { '/api/artists/identities': () => json({ artists: [identity] }) }, async ({ view, state, choose, press }) => {
    await choose('Linked Headliner', 'Change artist')
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)) })
    assert.equal(view.container.querySelector('[role="search"][aria-label="Search artists"] input').value, 'Linked Headliner')
    await press([...view.container.querySelectorAll('.show-editor-results button')].find((button) => /Replacement Act/.test(button.textContent)))
    assert.deepEqual([state.list[0].artist_id, state.list[0].entry_id, state.list[0].artist, state.list[0].artist_name], [identity.id, lineupId(4), 'Linked Headliner', 'Replacement Act'])
    assert.match(view.text(), /same act as “Linked Headliner”/)
  })
})

test('Lineup drag handle: releasing over another row moves the entry there once, keeping its id; cancelling does nothing', async (t) => {
  await lineupEditor(t, {}, async ({ view, state, send, rows }) => {
    rows().forEach((row, index) => { row.getBoundingClientRect = () => ({ top: index * 100, bottom: index * 100 + 100 }) })
    const handle = () => rows()[0].querySelector('.show-editor-grip')
    const pointer = (type, clientY) => send(handle(), new view.window.MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientY }))
    const order = () => state.list.map((entry) => entry.entry_id)

    await pointer('pointerdown', 50)
    await pointer('pointermove', 250)
    assert.deepEqual(order(), [lineupId(4), lineupId(5), lineupId(6)], 'nothing moves while dragging')
    assert.equal(rows()[2].dataset.drop, 'below')
    await pointer('pointercancel', 250)
    assert.deepEqual(order(), [lineupId(4), lineupId(5), lineupId(6)])

    await pointer('pointerdown', 50)
    await pointer('pointermove', 250)
    await pointer('pointerup', 250)
    assert.deepEqual(order(), [lineupId(5), lineupId(6), lineupId(4)])
    assert.equal(handle().getAttribute('aria-hidden'), 'true', 'a pointer shortcut; Up and Down are the accessible way')
  })
})

// ---- Edit Show opening, Cancel and reopening (MAINT-09.7) ------------------------------------------------------------

const editId = '60000000-0000-4000-8000-000000000001'

const editSeries = { id: '60000000-0000-4000-8000-000000000002', name: 'Fixture Tour', show_count: 1, first_date: '2099-01-01T00:00:00Z', last_date: '2099-01-01T00:00:00Z' }

const persistedShow = {
  id: editId, title: 'Saved Title', date_time: '2099-06-10T00:00:00Z', time_local: '20:00', city: 'Saved City', venue: 'Saved Venue', venue_id: null,
  ticket_url: 'https://example.test/tickets', ticket_provider: null, google_photos_url: null, poster_url: 'https://blob.example.test/saved.png',
  notes: 'Saved notes', series_id: null, series: null, lineup_revision: 3, show_artists: savedLineup,
}

async function showEditor(t, extraRoutes, run, listCopy = { ...persistedShow, title: 'Older list copy' }, isAdmin = true) {
  // As on the real pages, every click hands over the list's same object, which can be older than what is saved.
  const server = { show: persistedShow, writes: [] }
  const load = async () => {
    const { useShowManagement } = await import(new URL('components/ShowManagement.tsx', root).href)
    const Host = () => {
      const management = useShowManagement({ onChanged() {}, mayGroup: isAdmin, mayRecycle: isAdmin })
      return createElement('div', null,
        createElement('button', { type: 'button', onClick: () => management.editShow(listCopy) }, 'Open editor'),
        management.dialogs)
    }
    return { default: Host }
  }
  await mount(t, load, {
    [`/api/shows/${editId}`]: (init) => {
      if (init?.method && init.method !== 'GET') server.writes.push(init.method)
      return json(server.show)
    },
    '/api/series': () => json({ series: [editSeries] }),
    '/api/upload-poster': () => { server.writes.push('upload'); return json({ url: 'https://blob.example.test/new.png' }) },
    ...extraRoutes,
  }, async (view) => {
    const { window } = view
    const doc = window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const press = (element) => send(element, new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const dialog = () => doc.querySelector('[role="dialog"]')
    const button = (text) => [...doc.querySelectorAll('button')].find((candidate) => candidate.textContent.trim() === text || candidate.getAttribute('aria-label') === text)
    const field = (label) => {
      const named = [...dialog().querySelectorAll('input[aria-label]')].find((candidate) => candidate.getAttribute('aria-label') === label)
      const node = [...dialog().querySelectorAll('label')].find((candidate) => candidate.textContent.replace('*', '').trim() === label)
      assert.ok(named ?? node, `no "${label}" field`)
      return named ?? doc.getElementById(node.htmlFor)
    }
    const type = async (label, value) => {
      const input = field(label)
      const prototype = Object.getPrototypeOf(input)
      await act(async () => {
        Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, value)
        input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
      })
    }
    const values = () => ({
      ...Object.fromEntries(['Show title', 'Date', 'Time', 'Venue', 'Ticket link', 'Notes'].map((label) => [label, field(label).value])),
      series: field('Tour or festival').textContent,
      poster: dialog().querySelector('img[src*="blob"]')?.getAttribute('src') ?? null,
      lineup: [...dialog().querySelectorAll('ol[aria-label="Lineup order"] > li strong')].map((node) => node.textContent),
    })
    await run({ view, server, send, press, dialog, button, field, type, values, open: () => press(button('Open editor')) })
  })
}

test('Edit Show: unchanged closes at once; Cancel, Escape and Close prompt before discarding unsaved changes, and reopening shows what is saved', async (t) => {
  t.mock.method(URL, 'createObjectURL', () => 'blob:replacement')
  t.mock.method(URL, 'revokeObjectURL', () => {})
  await showEditor(t, {}, async ({ view, server, send, press, dialog, button, field, type, values, open }) => {
    await open()
    const saved = values()
    assert.deepEqual(saved, {
      'Show title': 'Saved Title', Date: '2099-06-09', Time: '20:00', Venue: 'Saved Venue',
      'Ticket link': 'https://example.test/tickets', Notes: 'Saved notes', series: 'None',
      poster: 'https://blob.example.test/saved.png', lineup: savedLineup.map((entry) => entry.artist),
    })

    // Unchanged form closes at once without prompting.
    await press(button('Cancel'))
    assert.ok(!dialog(), 'unchanged form closes immediately')
    await open()

    const changeEverything = async () => {
      for (const [label, value] of [['Show title', 'Unsaved'], ['Date', '2099-07-01'], ['Time', '22:00'], ['Venue', 'Unsaved Venue'], ['Ticket link', 'https://example.test/other'], ['Notes', 'Unsaved notes']]) await type(label, value)
      await send(field('Tour or festival'), new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      await press([...view.window.document.querySelectorAll('[role="menuitemradio"]')].find((item) => item.textContent.startsWith('Fixture Tour')))
      await press(button('Options for Unmatched Support'))
      await press(button('Remove'))
    }
    const exits = {
      'Cancel after removing the poster': {
        prepare: async () => { await press(button('Remove poster')) },
        trigger: async () => { await press(button('Cancel')) },
      },
      'Escape after replacing the poster': {
        prepare: async () => {
          const drop = new view.window.MouseEvent('drop', { bubbles: true, cancelable: true })
          Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [{ name: 'new.png', type: 'image/png', size: 10 }] } })
          await send(dialog().querySelector('img[src*="blob"]'), drop)
          assert.equal(values().poster, 'blob:replacement')
        },
        trigger: async () => {
          await send(view.window.document.activeElement, new view.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        },
      },
      'the close button': {
        prepare: async () => {},
        trigger: async () => { await press(button('Close')) },
      },
    }
    for (const [name, exit] of Object.entries(exits)) {
      await changeEverything()
      await exit.prepare()
      assert.equal(values()['Show title'], 'Unsaved', name)
      assert.match(values().series, /Fixture Tour/, name)
      assert.equal(values().lineup.length, 2, name)
      await exit.trigger()
      assert.match(view.window.document.body.textContent, /Discard changes\?/, `${name} asks before discarding`)
      await press(button('Keep editing'))
      assert.equal(values()['Show title'], 'Unsaved', `${name}: Keep editing preserves changes`)
      await exit.trigger()
      await press(button('Discard'))
      assert.ok(!dialog(), `${name} closes after Discard`)
      await open()
      assert.deepEqual(values(), saved, name)
    }
    assert.deepEqual(server.writes, [], 'nothing was saved or uploaded')

    // Another member saves in between: the next opening shows it.
    await press(button('Cancel'))
    server.show = { ...persistedShow, title: 'Changed by another member', lineup_revision: 4, show_artists: savedLineup.slice(0, 1) }
    await open()
    assert.deepEqual([values()['Show title'], values().lineup], ['Changed by another member', ['Linked Headliner']])
  })
})

test('Edit Show: an administrator is asked before the show leaves its group; a member sees the group and cannot change it', async (t) => {
  const FEST = { id: '60000000-0000-4000-8000-00000000000f', name: 'Old Festival', type: 'festival' }
  const grouped = { ...persistedShow, date_time: `${new Date().getUTCFullYear() + 1}-06-10T00:00:00Z`, series_id: FEST.id, series: FEST }
  const sent = []
  let uploads = 0
  const stored = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/2026/12/1733900000000-abc123.png'
  const poster = new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])], 'p.png', { type: 'image/png' })
  const routes = {
    [`/api/shows/${editId}`]: (init) => {
      if (!init?.method || init.method === 'GET') return json(grouped)
      sent.push(JSON.parse(init.body))
      if (!Object.hasOwn(sent.at(-1), 'series_id') || sent.at(-1).series_from === FEST.id) return json(grouped)
      return json({ error: 'This show is in another group. Nothing was saved.', reason: 'group', moving: [{ id: editId, title: 'Saved Title', group: FEST }], to: { ...editSeries, type: 'tour' }, notes: ['Whole-festival expenses stay with “Old Festival”.'] }, 409)
    },
    '/api/upload-poster': () => { uploads++; return json({ url: stored, filename: 'posters/2026/12/1733900000000-abc123.png' }) },
  }
  t.mock.method(URL, 'createObjectURL', () => 'blob:replacement')
  t.mock.method(URL, 'revokeObjectURL', () => {})
  await showEditor(t, routes, async ({ view, send, press, dialog, button, field, type, values, open }) => {
    const doc = view.window.document
    await open()
    await type('Notes', 'New notes')
    const drop = new view.window.MouseEvent('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [poster] } })
    await send(dialog().querySelector('img[src*="blob"]'), drop)
    await send(field('Tour or festival'), new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await press([...doc.querySelectorAll('[role="menuitemradio"]')].find((item) => item.textContent.startsWith('Fixture Tour')))
    const front = () => [...doc.querySelectorAll('[role="dialog"]')].at(-1)
    const answer = (text) => [...front().querySelectorAll('button')].find((node) => node.textContent.trim() === text)

    await press(button('Save changes'))
    assert.match(front().textContent, /Move this show to “Fixture Tour”\?.*stay as they are\. Earned badges stay, with their dates.*Saved TitleFrom Old Festival.*Whole-festival expenses stay with “Old Festival”/)
    assert.equal(doc.activeElement.textContent, 'Cancel')
    await press(answer('Cancel'))
    assert.doesNotMatch(doc.body.textContent, /Discard changes\?/)
    assert.deepEqual([values().Notes, /Fixture Tour/.test(values().series)], ['New notes', true], 'back in the form with everything typed')
    await press(button('Save changes'))
    const before = uploads
    await press(answer('Move and save'))
    assert.equal(uploads, before, 'the poster is not sent again for the answer')
    assert.deepEqual([sent.at(-1).series_id, sent.at(-1).series_from, sent.at(-1).notes, sent.at(-1).poster_url], [editSeries.id, FEST.id, 'New notes', stored])
    assert.ok(!dialog(), 'saved and closed')
  }, grouped)

  sent.length = 0
  await showEditor(t, routes, async ({ press, dialog, button, field, type, open }) => {
    await open()
    assert.deepEqual([field('Tour or festival').value, field('Tour or festival').readOnly], ['Old Festival', true])
    assert.match(dialog().textContent, /Only administrators can change this once the show exists/)
    await type('Notes', 'From a member')
    await press(button('Save changes'))
    assert.deepEqual([Object.hasOwn(sent[0], 'series_id'), sent[0].notes], [false, 'From a member'], 'everything else is saved as before')
    assert.ok(!dialog())
  }, grouped, false)
})

test('Edit Show: what somebody else changed meanwhile is loaded on request, and what was typed here stays', async (t) => {
  const bodies = []
  let current = persistedShow
  await showEditor(t, {
    [`/api/shows/${editId}`]: (init) => {
      if (init?.method !== 'PUT') return json(current)
      bodies.push(JSON.parse(init.body))
      return bodies.length === 1 ? json({ error: 'Somebody else changed this show since you opened it. Nothing was saved.', reason: 'fields' }, 409) : json(current)
    },
  }, async ({ press, dialog, button, type, values, open }) => {
    await open()
    await type('Notes', 'My note')
    await type('Date', new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10))
    current = { ...persistedShow, title: 'Their title', notes: 'Their note' }
    await press(button('Save changes'))
    assert.deepEqual([bodies[0].opened_show.title, bodies[0].opened_show.notes, bodies[0].opened_show.date_time], ['Saved Title', 'Saved notes', persistedShow.date_time])
    assert.match(dialog().textContent, /Somebody else changed this show/)
    const mine = values()
    await press(button('Reload the changes'))
    assert.deepEqual([values()['Show title'], values().Notes, values().Date], ['Their title', 'Their note', mine.Date], 'their changes are shown, the date typed here stays')
    await press(button('Save changes'))
    assert.equal(bodies[1].opened_show.title, 'Their title')
    assert.ok(!dialog(), 'the second save goes through')
  })
})

test('Edit Show: when the saved show cannot be read, no editor opens and the member is told', async (t) => {
  await showEditor(t, { [`/api/shows/${editId}`]: () => failure() }, async ({ dialog, open }) => {
    globalThis.routeStatesToasts = []
    await open()
    assert.ok(!dialog())
    assert.equal(globalThis.routeStatesToasts.at(-1)?.title, 'Could not open the show')
  })
})

// ---- Stacked dialogs and focus return (MAINT-09.7) -------------------------------------------------------------------

const contents = (doc) => [...doc.querySelectorAll('[data-slot="dialog-content"]')]

const overlays = (doc) => [...doc.querySelectorAll('[data-slot="dialog-overlay"]')]

test('Series dialog over Edit Show: narrower and lifted; Escape and Cancel close only it, keep the form and return focus', async (t) => {
  const created = { id: '60000000-0000-4000-8000-000000000003', name: 'Brand New Tour', type: 'tour' }
  let createBody
  await showEditor(t, { '/api/series': (init) => {
    if (init?.method !== 'POST') return json({ series: [editSeries] })
    createBody = JSON.parse(init.body)
    return json({ series: created }, 201)
  } },
    async ({ view, send, press, button, field, type, values, open }) => {
      const { window } = view
      const doc = window.document
      Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return 512 } })
      await open()
      assert.ok(!contents(doc)[0].hasAttribute('data-nested'), 'a single dialog is ordinary')
      await type('Show title', 'Typed but not saved')
      const select = field('Tour or festival')
      const openChild = async () => {
        await send(select, new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
        await press([...doc.querySelectorAll('[role="menuitemradio"]')].find((item) => item.textContent.startsWith('Create group')))
        assert.equal(contents(doc).length, 2)
      }
      const parentTitle = () => contents(doc)[0].querySelector('[data-field="title"] input').value
      const closed = (how) => {
        assert.equal(contents(doc).length, 1, `${how}: only the child closed`)
        assert.ok(!contents(doc)[0].hasAttribute('data-covered'), `${how}: the parent is active again`)
        assert.equal(parentTitle(), 'Typed but not saved', `${how}: the form is kept`)
        assert.equal(doc.activeElement, select, `${how}: focus returns to the Series field`)
      }

      await openChild()
      const [parent, child] = contents(doc)
      assert.ok(parent.hasAttribute('data-covered'))
      assert.ok(child.hasAttribute('data-nested'))
      assert.equal(child.style.width, 'max(440px, min(20rem, 512px))', '86% of the parent, never under a comfortable width where there is room')
      assert.deepEqual(overlays(doc).map((node) => node.hasAttribute('data-nested')), [false, true], 'the page is darkened once')
      assert.ok(child.contains(doc.activeElement), 'focus is in the child')
      await send(doc.activeElement, new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      closed('Escape')

      await openChild()
      await press([...contents(doc)[1].querySelectorAll('button')].find((node) => node.textContent.trim() === 'Cancel'))
      closed('Cancel')

      await openChild()
      const name = contents(doc)[1].querySelector('input')
      const typeControl = contents(doc)[1].querySelector('select')
      assert.equal(typeControl.value, '')
      assert.equal(typeControl.required, true)
      await act(async () => {
        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(name, created.name)
        name.dispatchEvent(new window.Event('input', { bubbles: true }))
        typeControl.value = 'tour'
        typeControl.dispatchEvent(new window.Event('change', { bubbles: true }))
      })
      await press([...contents(doc)[1].querySelectorAll('button')].find((node) => node.textContent.trim() === 'Create group'))
      closed('Create')
      assert.equal(createBody.type, 'tour')
      assert.match(values().series, /Brand New Tour/)
      assert.ok(button('Save changes'))
    })
})

test('Dialogs from a menu return focus to its button; a confirmation declared beside its parent still stacks over it', async (t) => {
  const load = async () => {
    const { useState } = await import('react')
    const menu = await import(new URL('components/ui/dropdown-menu.tsx', root).href)
    const { Dialog, DialogContent, DialogTitle } = await import(new URL('components/ui/dialog.tsx', root).href)
    const { ConfirmDialog } = await import(new URL('components/ui/confirm-dialog.tsx', root).href)
    const Page = () => {
      const [open, setOpen] = useState(false)
      const [confirm, setConfirm] = useState(false)
      return createElement('div', null,
        createElement(menu.DropdownMenu, null,
          createElement(menu.DropdownMenuTrigger, { 'aria-label': 'More options' }, '…'),
          createElement(menu.DropdownMenuContent, null, createElement(menu.DropdownMenuItem, { onSelect: () => setOpen(true) }, 'Edit'))),
        createElement(Dialog, { open, onOpenChange: setOpen },
          createElement(DialogContent, null, createElement(DialogTitle, null, 'Parent'),
            createElement('button', { type: 'button', onClick: () => setConfirm(true) }, 'Discard…'))),
        createElement(ConfirmDialog, { open: confirm, onOpenChange: setConfirm, title: 'Discard changes?', description: 'Not saved.', confirmLabel: 'Discard', onConfirm() {} }))
    }
    return { default: Page }
  }
  await mount(t, load, {}, async (view) => {
    const { window } = view
    const doc = window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const key = (element, name) => send(element, new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    const press = (element) => send(element, new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const trigger = doc.querySelector('[aria-label="More options"]')
    await key(trigger, 'Enter')
    await press(doc.querySelector('[role="menuitem"]'))
    const opener = [...doc.querySelectorAll('button')].find((node) => node.textContent === 'Discard…')
    opener.focus()
    await press(opener)
    assert.equal(contents(doc).length, 2)
    assert.ok(contents(doc)[0].hasAttribute('data-covered') && contents(doc)[1].hasAttribute('data-nested'))
    await key(doc.activeElement, 'Escape')
    assert.equal(contents(doc).length, 1, 'Escape closes the top dialog only')
    assert.equal(doc.activeElement, opener)
    await key(doc.activeElement, 'Escape')
    assert.equal(contents(doc).length, 0)
    assert.equal(doc.activeElement, trigger, 'back to the menu button, not the page body')
  })
})

// ---- Poster upload failures keep the form and can be retried (Bundle 7B) ----------------------------------------------

test('Edit group: only what was changed is sent, so a change somebody else saved meanwhile stays', async (t) => {
  const { SeriesDialog } = await import(new URL('components/SeriesDialog.tsx', root).href)
  const series = { ...SERIES_A, type: 'tour', description: 'As opened', artwork_url: null }
  const bodies = []
  let closed = 0
  await mount(t, async () => ({ default: () => createElement(SeriesDialog, { open: true, onOpenChange() { closed++ }, series, onSaved() {} }) }), {
    [`/api/series/${series.id}`]: (init) => { bodies.push(JSON.parse(init.body)); return json({ series }) },
  }, async (view) => {
    const doc = view.window.document
    const save = async () => { await act(async () => { [...doc.querySelectorAll('button')].find((node) => node.textContent.trim() === 'Save group').click() }); await view.settle() }
    const input = doc.querySelector('input[maxlength]')
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, 'New name')
      input.dispatchEvent(new view.window.Event('input', { bubbles: true }))
    })
    await save()
    assert.deepEqual(bodies, [{ name: 'New name' }])
    assert.equal(closed, 1)
  })
})

test('Edit Show: a platform 413 (plain text, not JSON) shows a plain message, keeps the form, does not leave the dialog busy, and a retry saves', async (t) => {
  t.mock.method(URL, 'createObjectURL', () => 'blob:replacement')
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const stored = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/2026/12/1733900000000-abc123.png'
  const attempts = []
  const quiet = [console.warn, console.error]
  console.warn = console.error = () => {}
  t.after(() => { [console.warn, console.error] = quiet })
  const poster = new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])], 'p.png', { type: 'image/png' })
  await showEditor(t, {
    '/api/upload-poster': () => {
      attempts.push('upload')
      return attempts.length === 1
        ? new Response('Request Entity Too Large', { status: 413, headers: { 'content-type': 'text/plain' } })
        : json({ url: stored, filename: 'posters/2026/12/1733900000000-abc123.png' })
    },
  }, async ({ view, server, send, press, dialog, button, type, values, open }) => {
    await open()
    const drop = new view.window.MouseEvent('drop', { bubbles: true, cancelable: true })
    Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [poster] } })
    await send(dialog().querySelector('img[src*="blob"]'), drop)
    await type('Show title', 'Typed before the failure')
    // The form refuses the fixture's far date, as the server does.
    await type('Date', new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString().slice(0, 10))
    await press(button('Save changes'))

    const alert = dialog().querySelector('[role="alert"]')?.textContent ?? ''
    assert.match(alert, /too large to upload/i)
    assert.doesNotMatch(alert, /json|unexpected token|request entity|<html/i)
    assert.equal(values()['Show title'], 'Typed before the failure', 'the form keeps what was typed')
    assert.equal(values().poster, 'blob:replacement', 'the chosen image is still selected')
    assert.ok(button('Save changes'), 'the dialog is not stuck on "Uploading…"')
    assert.equal(button('Save changes').disabled, false)
    assert.deepEqual(server.writes, [], 'nothing was saved')

    await press(button('Save changes'))
    assert.equal(attempts.length, 2)
    assert.deepEqual(server.writes, ['PUT'])
    assert.ok(!dialog(), 'the retry saved and closed the dialog')
  })
})

// ---- Posters on past shows --------------------------------------------------------------------------------------------

test('Edit Show: a past show takes a new or replacement poster, offers no ticket fields, and sends only the poster change', async (t) => {
  t.mock.method(URL, 'createObjectURL', () => 'blob:replacement')
  t.mock.method(URL, 'revokeObjectURL', () => {})
  const stored = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/2020/01/1578000000000-abc123.png'
  const saved = 'https://blob.example.test/saved.png'
  const poster = new File([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13])], 'p.png', { type: 'image/png' })
  for (const before of [null, saved]) {
    const past = { ...persistedShow, date_time: '2020-06-10T00:00:00Z', poster_url: before }
    const bodies = []
    await t.test(before ? 'replacing' : 'adding', async (t) => {
      await showEditor(t, {
        [`/api/shows/${editId}`]: (init) => {
          if (init?.method === 'PUT') bodies.push(JSON.parse(init.body))
          return json(past)
        },
        '/api/upload-poster': () => json({ url: stored, filename: 'posters/2020/01/1578000000000-abc123.png' }),
      }, async ({ view, send, press, dialog, button, open }) => {
        await open()
        const labels = [...dialog().querySelectorAll('label')].map((node) => node.textContent.replace('*', '').trim())
        assert.ok(labels.includes('Google Photos invite'))
        assert.ok(!labels.includes('Ticket link'), 'historical ticket fields stay closed')
        const zone = dialog().querySelector('.show-editor-poster input[type="file"]')
        assert.ok(zone, 'the poster control is offered')
        const drop = new view.window.MouseEvent('drop', { bubbles: true, cancelable: true })
        Object.defineProperty(drop, 'dataTransfer', { value: { types: ['Files'], files: [poster] } })
        await send(dialog().querySelector('img[src*="blob"]') ?? zone.parentElement, drop)
        await press(button('Save changes'))
        assert.equal(bodies.length, 1)
        assert.equal(bodies[0].poster_url, stored)
        assert.equal(bodies[0].expected_details.poster_url, before)
        for (const field of ['ticket_url', 'ticket_provider']) assert.ok(!(field in bodies[0]), field)
      }, past)
    })
  }
})

// ---- DR-101: focus returns to the actions-menu trigger after every normal dismissal (Bundle 7B) ----------------------------

// A click outside the dialog is not simulated: jsdom cannot drive Radix's outside-pointer detection. It ends in the same
// onCloseAutoFocus handler as the three paths below, and is left to the browser check.
test('Menu to dialog: Escape, the Close button and Cancel each return focus to the menu trigger that opened it', async (t) => {
  const load = async () => {
    const { useState } = await import('react')
    const menu = await import(new URL('components/ui/dropdown-menu.tsx', root).href)
    const { Dialog, DialogContent, DialogTitle } = await import(new URL('components/ui/dialog.tsx', root).href)
    const Page = () => {
      const [open, setOpen] = useState(false)
      return createElement('div', null,
        createElement('button', { type: 'button', 'aria-label': 'Unrelated control' }, 'x'),
        createElement(menu.DropdownMenu, null,
          createElement(menu.DropdownMenuTrigger, { 'aria-label': 'Show actions' }, '…'),
          createElement(menu.DropdownMenuContent, null, createElement(menu.DropdownMenuItem, { onSelect: () => setOpen(true) }, 'Edit'))),
        createElement(Dialog, { open, onOpenChange: setOpen },
          createElement(DialogContent, null, createElement(DialogTitle, null, 'Edit show'),
            createElement('button', { type: 'button', onClick: () => setOpen(false) }, 'Cancel'))))
    }
    return { default: Page }
  }
  await mount(t, load, {}, async (view) => {
    const { window } = view
    const doc = window.document
    const send = async (element, event) => { await act(async () => { element.dispatchEvent(event) }); await view.settle() }
    const key = (element, name) => send(element, new window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))
    const press = (element) => send(element, new window.MouseEvent('click', { bubbles: true, cancelable: true }))
    const trigger = doc.querySelector('[aria-label="Show actions"]')
    const dialogs = () => doc.querySelectorAll('[role="dialog"]').length
    const dismissals = {
      Escape: () => key(doc.activeElement, 'Escape'),
      'the Close button': () => press([...doc.querySelectorAll('button')].find((node) => node.getAttribute('aria-label') === 'Close' || node.textContent.trim() === 'Close')),
      Cancel: () => press([...doc.querySelectorAll('button')].find((node) => node.textContent === 'Cancel')),
    }
    for (const [name, dismiss] of Object.entries(dismissals)) {
      trigger.focus()
      await key(trigger, 'Enter') // open the menu from the keyboard
      await press(doc.querySelector('[role="menuitem"]')) // choose the action that opens the dialog
      assert.equal(dialogs(), 1, `${name}: the dialog opened`)
      await dismiss()
      assert.equal(dialogs(), 0, `${name}: the dialog closed`)
      assert.equal(doc.activeElement, trigger, `${name}: focus is back on the menu trigger, not the page body`)
      doc.querySelector('[aria-label="Unrelated control"]').focus()
      assert.notEqual(doc.activeElement, trigger)
    }
    // Opened with the pointer instead of the keyboard.
    await send(trigger, new window.MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
    if (!doc.querySelector('[role="menuitem"]')) await key(trigger, 'Enter')
    await press(doc.querySelector('[role="menuitem"]'))
    assert.equal(dialogs(), 1)
    await key(doc.activeElement, 'Escape')
    assert.equal(doc.activeElement, trigger, 'pointer-opened menu: Escape returns to the trigger')
  })
})
