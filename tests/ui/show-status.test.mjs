// A postponed, cancelled or moved show on the pages (FT-0293): the Shows list, the calendar, the show page, Concert Day, and the administrator's
// dialog. Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs): real pages, stubbed fetch, no network.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, profile, json, mount, none, page, listShow, cards, selectTab } from '../helpers/ui/route-harness.mjs'

const id = (n) => `10000000-0000-4000-8000-0000000093${String(n).padStart(2, '0')}`
const postponed = listShow(id(1), 'Waiting Night', '10', { myStatus: 'going', lifecycle_status: 'postponed', date_time: '2020-01-10T01:00:00Z' })
const cancelled = listShow(id(2), 'Gone Night', '12', { myStatus: 'going', lifecycle_status: 'cancelled' })
const plain = listShow(id(3), 'Plain Night', '14', { myStatus: 'going' })
const moved = listShow(id(4), 'Moved Night', '16', { rescheduled_from: '2099-01-02T01:00:00Z' })
const words = (node) => node.textContent.replace(/\s+/g, ' ').trim()

test('Shows: postponed and cancelled shows stand apart from the upcoming ones, marked, and are not counted', async (t) => {
  await mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([postponed, cancelled, plain, moved]), '/api/shows/past': json(none) }, async (view) => {
    assert.deepEqual(cards(view).map((title) => title.replace(/(Postponed|Cancelled|New date)$/, '').trim()), ['Plain Night', 'Moved Night', 'Waiting Night', 'Gone Night'])
    const section = view.container.querySelector('section[aria-labelledby="shows-pending"]')
    assert.equal(section.querySelectorAll('article').length, 2)
    assert.match(words(section), /Postponed/); assert.match(words(section), /Cancelled/)
    assert.match(words(section), /New date to be announced/, 'the old date is never shown as the date')
    assert.match(words(view.container.querySelector('.show-result')), /^2 upcoming shows, 1 cancelled, 1 postponed$/, 'what takes place is counted, and the others are named')
    const closed = [...section.querySelectorAll('article')].find((card) => /Gone Night/.test(card.textContent))
    assert.equal(closed.querySelectorAll('.show-rsvp-options button').length, 0, 'a cancelled show takes no answer')
    assert.match(words(closed), /Your answer was Going/)
    const waiting = [...section.querySelectorAll('article')].find((card) => /Waiting Night/.test(card.textContent))
    assert.equal(waiting.querySelectorAll('.show-rsvp-options button').length, 3, 'a postponed one still does, whatever its old date')
  })
})

test('Shows, Past: a cancelled show is listed and marked, and the counts name it apart', async (t) => {
  const old = (n, title, day, more) => listShow(id(n), title, '10', { date_time: `2020-01-${day}T01:00:00Z`, myStatus: 'going', ...more })
  const past = [old(10, 'Held Night', '20'), old(11, 'Never Night', '12', { lifecycle_status: 'cancelled' })]
  const answer = (shows, months) => json({ shows, months, pagination: { page: 1, limit: 20, total: shows.length, totalPages: 1, hasNext: false, hasPrev: false } })
  const open = (shows, months, run) => mount(t, page('app/shows/ShowsPage.tsx'), { '/api/shows/upcoming': json([]), '/api/shows/past': answer(shows, months) }, async (view) => {
    await selectTab(view, 'Past')
    await run(view)
  })
  await open(past, [{ month: '2020-01', shows: 1, mine: 1, cancelled: 1 }], async (view) => {
      assert.equal(cards(view).length, 2)
      assert.match(words(view.container.querySelector('.show-result')), /^1 past show, 1 cancelled$/)
      assert.match(words(view.container.querySelector('.show-month')), /1 show, 1 cancelled, you went to 1$/)
      const off = [...view.container.querySelectorAll('article')].find((card) => /Never Night/.test(card.textContent))
      assert.match(words(off), /Cancelled/); assert.doesNotMatch(words(off), /\bPast\b|Went/)
    })
  await open(past.slice(1), [{ month: '2020-01', shows: 0, mine: 0, cancelled: 1 }], async (view) => { assert.match(words(view.container.querySelector('.show-result')), /^1 cancelled past show$/) })
})

test('History of a venue, artist or group: the cancelled shows are listed, and none of its past shows', async (t) => {
  const { ShowHistory } = await import(new URL('components/detail/ShowHistory.tsx', root).href)
  const shows = Array.from({ length: 10 }, (_, i) => ({ id: `h${i}`, date_time: `2020-0${1 + (i % 9)}-15T01:00:00Z`, lifecycle_status: i === 4 ? 'cancelled' : null, mine: i < 3 }))
  const personal = { label: 'I went', matches: (show) => show.mine, emptyText: 'None' }
  await mount(t, async () => ({ default: () => createElement(ShowHistory, { shows, personal, renderShow: (show) => createElement('article', { key: show.id }, show.id) }) }), {}, async (view) => {
    assert.equal(view.container.querySelectorAll('article').length, 10)
    assert.match(view.text(), /Past shows9 shows, 1 cancelled/)
    assert.match(words(view.container.querySelector('.detail-year h3')), /^2020 9 shows, 1 cancelled$/)
    await press(view, [...view.container.querySelectorAll('input[type="radio"]')].find((input) => input.value === 'mine'))
    assert.match(view.text(), /3 of 9 shows, 1 cancelled/)
  })
})

test('Calendar: a show that is off keeps its place, marked, and is not the next one', async (t) => {
  const off = { ...cancelled, date_time: '2099-01-08T01:00:00Z' }
  await mount(t, async () => { const { ShowCalendar } = await page('components/ShowCalendar.tsx')(); return { default: () => createElement(ShowCalendar, { month: '2099-01', day: null, onMonthChange() {}, onDayChange() {} }) } },
    { '/api/shows/month': json({ month: '2099-01', shows: [off, plain] }), '/api/calendar/subscription': json({ available: false }) }, async (view) => {
      assert.match(words(view.container.querySelector('.cal-subtitle')), /^1 show, 1 cancelled/)
      const rows = [...view.container.querySelectorAll('.cal-agenda > li')]
      assert.match(words(rows[0]), /Cancelled/); assert.doesNotMatch(words(rows[0]), /going|went|Next up|PM/)
      assert.match(words(rows[1]), /Next up/)
      assert.match(view.container.querySelector('button.cal-day[data-day="2099-01-07"]').getAttribute('aria-label'), /1 cancelled/)
    })
})

const showPage = (showId) => () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.ShowDetail, { showId }) }))
const menuOf = async (view, title) => {
  const trigger = view.container.querySelector(`button[aria-label="More options for ${title}"]`)
  await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) })
  await view.settle()
  return [...view.window.document.querySelectorAll('[role="menuitem"]')]
}
const press = async (view, node) => { await act(async () => { node.click() }); await view.settle() }

test('Show page: it says what happened and keeps the member’s records in reach', async (t) => {
  await mount(t, showPage(cancelled.id), { [`/api/shows/${cancelled.id}`]: json({ ...cancelled, myTicket: { status: 'secured', providerOverride: null, accessMethod: null, questionResolved: true } }), [`/api/shows/${cancelled.id}/costs`]: json({ costs: [] }) }, async (view) => {
    assert.match(words(view.container.querySelector('.show-hero')), /Cancelled\. This show was planned for .* and does not take place\. Your answer, ticket and expenses are kept\./)
    assert.match(view.text(), /Your answer was Going/)
    assert.match(view.text(), /Your ticket: secured/)
    assert.ok(view.requests.includes(`/api/shows/${cancelled.id}/costs`), 'expenses stay')
    assert.doesNotMatch(view.text(), /Who went|In \d+ days/)
  })
})

test('Show page: a moved show asks once whether the answer holds, and one press settles it', async (t) => {
  const people = { [`/api/rsvps/${id(7)}`]: json({ going: [], maybe: [], not_going: [] }) }
  const was = listShow(id(7), 'Shifted Night', '20', { rescheduled_from: '2099-01-02T01:00:00Z' })
  for (const [status, question, yes] of [['going', /Are you still going on the new date\?/, 'Yes, still going'], ['maybe', /Is it still Maybe on the new date\?/, 'Yes, still maybe']]) {
    const sent = []
    await mount(t, showPage(was.id), { [`/api/shows/${was.id}`]: json({ ...was, myStatus: status, reconfirm: true }), ...people, '/api/rsvp': (init) => { sent.push(JSON.parse(init.body)); return json({ status }) } }, async (view) => {
      const asked = () => view.container.querySelector('[data-slot="reconfirm"]')
      assert.match(words(view.container.querySelector('.show-hero')), /New date.*Moved from .*Jan 1, 2099\./)
      // Among the facts beside the poster: loose in the grid it opened a column of its own and squeezed the title.
      assert.ok(view.has('.show-hero-info > [data-moved]'))
      assert.match(words(asked()), question); assert.match(words(asked()), /Your answer is kept/)
      assert.equal(view.container.querySelectorAll('.show-rsvp-options button').length, 3, 'every other answer is one press away')
      assert.equal(sent.length, 0, 'opening the page saves nothing')
      await press(view, [...asked().querySelectorAll('button')].find((node) => words(node) === yes))
      assert.deepEqual(sent, [{ show_id: was.id, status }], 'the same answer again')
      assert.equal(asked(), null)
      assert.equal(view.container.querySelector(`.show-rsvp-options [data-status="${status}"]`).getAttribute('aria-pressed'), 'true')
      assert.ok(!view.has('[data-slot="ticket-question"]') && !view.has('[data-slot="guest-question"]'), 'and nothing else is asked')
    })
  }
  // Another answer settles it too, and a page that was not told to ask only says where the show came from.
  await mount(t, showPage(was.id), { [`/api/shows/${was.id}`]: json({ ...was, myStatus: 'going', reconfirm: true }), ...people, '/api/rsvp': json({ status: 'not_going' }) }, async (view) => {
    await press(view, view.container.querySelector('.show-rsvp-options [data-status="not_going"]'))
    assert.ok(!view.has('[data-slot="reconfirm"]'))
  })
  await mount(t, showPage(was.id), { [`/api/shows/${was.id}`]: json({ ...was, myStatus: 'going' }) }, async (view) => {
    assert.ok(!view.has('[data-slot="reconfirm"]')); assert.match(view.text(), /Moved from/)
  })
})

test('Journal: no card is offered for a show that did not take place, and one that exists stays in reach', async (t) => {
  const { NightCard } = await import(new URL('components/journal/NightCard.tsx', root).href)
  const showId = id(8), card = { id: 'card-1', showId, revision: 1, facts: { showName: 'Gone Night', day: '2020-01-01' }, previewUrl: null, updatedAt: '2020-01-02T00:00:00Z' }
  const seen = async (offered, found) => {
    let text
    await mount(t, async () => ({ default: () => createElement(NightCard, { member: 'm', showId, offered }) }), { [`/api/journal/shows/${showId}`]: json({ card: found }) }, async (view) => { await view.settle(); text = view.text() })
    return text
  }
  assert.match(await seen(true, null), /Make a card/)
  assert.equal((await seen(false, null)).trim(), '', 'nothing to make')
  assert.match(await seen(false, card), /Your card/)
})

test('Studio: no ticket is offered for a show that did not take place, and a stub that exists stays in reach', async (t) => {
  const { StubRow } = await import(new URL('components/studio/StubRow.tsx', root).href)
  const showId = id(9)
  const stub = { id: 'stub-1', kind: 'stub', revision: 1, createdAt: '2020-01-02T00:00:00Z', showId, posterUrl: null, document: { format: 1, design: 'club', color: 0, note: '', printed: ['#120b0e', '#fff1f1', '#ff5a6e', '#2c1b21'] },
    facts: { showName: 'Gone Night', day: '2020-01-01', venue: 'Hall', city: 'Boston', code: 'BOS', artists: ['Fen'], stamp: 1, no: 1, visit: 1, again: null, posterUrl: null } }
  const seen = async (offered, found) => {
    let text
    await mount(t, async () => ({ default: () => createElement(StubRow, { member: `m${offered}${Boolean(found)}`, showId, offered }) }), { [`/api/studio/shows/${showId}`]: json({ stub: found }) }, async (view) => { await view.settle(); text = view.text() })
    return text
  }
  assert.match(await seen(true, null), /Tear your ticket/)
  assert.equal((await seen(false, null)).trim(), '', 'nothing to tear')
  assert.match(await seen(false, stub), /Your ticket stub/)
})

const EFFECT = { shows: 1, members: 2, badges: [], keptDates: 1, years: [{ year: 2020, members: 2 }], goals: { changed: 0, reached: 0, noLongerReached: 0 }, figures: { artists: 0, venues: 0, cities: 0 }, told: { shows: 0, members: 0 }, print: 'seen' }

test('Administrator: cancelling a show of the past shows first what it means for members, and is saved only after that', async (t) => {
  const was = listShow(id(5), 'Old Night', '10', { date_time: '2020-01-10T01:00:00Z' })
  const sent = []
  await mount(t, showPage(was.id), {
    '/api/profile': json({ ...profile, is_admin: true }), [`/api/shows/${was.id}`]: json(was),
    [`/api/shows/${was.id}/lifecycle`]: (init) => {
      sent.push(JSON.parse(init.body))
      return sent.length === 1 ? json({ error: 'Check first', reason: 'effect', effect: EFFECT }, 409) : json({ show: { ...was, lifecycle_status: 'cancelled' } })
    },
  }, async (view) => {
    const item = (await menuOf(view, 'Old Night')).find((node) => words(node) === 'Postpone or cancel')
    await press(view, item)
    await view.until(() => view.window.document.querySelector('[role="dialog"]'))
    const dialog = () => view.window.document.querySelector('[role="dialog"]')
    const button = (name) => [...dialog().querySelectorAll('button')].find((node) => words(node) === name)
    assert.deepEqual([...dialog().querySelectorAll('input[type="radio"]')].map((input) => input.value), ['reschedule', 'postpone', 'cancel'])
    assert.ok(button('Choose what happens').disabled)
    await press(view, dialog().querySelector('input[value="cancel"]'))
    await press(view, button('Cancel show'))
    assert.deepEqual(sent, [{ action: 'cancel', expected: { lifecycle_status: null, date_time: was.date_time } }])
    assert.match(words(dialog()), /What changes for members/)
    await press(view, button('Cancel show'))
    assert.equal(sent[1].effect_print, 'seen')
    assert.ok(globalThis.routeStatesToasts.some((toast) => toast.title === 'Show cancelled'))
  })
  // The same menu for a member has no such item.
  await mount(t, showPage(was.id), { [`/api/shows/${was.id}`]: json(was) }, async (view) => {
    assert.ok(!(await menuOf(view, 'Old Night')).some((node) => /Postpone|status/.test(words(node))))
  })
})

test('Concert Day: a show that is off counts nothing down and asks nobody to check in', async (t) => {
  const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString()
  const showId = id(6)
  const day = (lifecycle_status) => ({
    viewerId: 'fixture-member', show: { ...listShow(showId, 'Tonight', '10'), date_time: minutes(-30), myStatus: 'going', myTicket: { status: 'secured', providerOverride: null, accessMethod: null, questionResolved: true }, poster_url: null, notes: null, venue_id: null, series: null, show_artists: [], lifecycle_status },
    lineup: [], planners: {}, myPicks: [], details: null, autoTab: true, venue: null, checklist: [], festival: null, scheduleEdit: null, window: { opensAt: minutes(-360), closesAt: minutes(360) }, schedule: [], arrivals: [],
  })
  const concert = () => import(new URL('components/companion/ConcertDay.tsx', root).href).then((module) => ({ default: () => createElement(module.ConcertDay, { showId }) }))
  await mount(t, concert, { [`/api/shows/${showId}/companion`]: json(day(null)) }, async (view) => { assert.ok(view.has('.companion-arrive-button')) })
  for (const status of ['postponed', 'cancelled']) {
    await mount(t, concert, { [`/api/shows/${showId}/companion`]: json(day(status)) }, async (view) => {
      assert.ok(!view.has('.companion-arrive-button'), status)
      assert.match(words(view.container.querySelector('.companion-hero-board')), new RegExp(`^${status}\\. `, 'i'))
      assert.doesNotMatch(view.text(), /The show is on|Who went|Thanks for going/)
    })
  }
})
