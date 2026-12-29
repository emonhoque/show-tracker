// Live Mode (FT-0320, V2.1.3) on Concert Day: "I'm Here" switches to the compact live layout, is remembered across a reload, shows the
// green mark to other members, never touches the RSVP, undoes in one press with no question, works offline without sending anything,
// and keeps the schedule above who is going. Once arrived, "I'm Here" is not a control that stays on the screen: it is a pressed toggle inside
// the details the title opens (hidden and inert while they are closed), and pressing it undoes the check-in. Rendered with the shared jsdom harness: the real page, a stubbed fetch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, json, mount, profile } from '../helpers/ui/route-harness.mjs'

const SHOW_ID = '10000000-0000-4000-8000-000000000f31'
const ME = 'fixture-member'
const FRIEND = 'fixture-friend'
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString()
const resolved = { status: 'secured', providerOverride: null, accessMethod: null, questionResolved: true }

const companion = (arrivals = [FRIEND]) => ({
  viewerId: ME,
  show: {
    id: SHOW_ID, slug: 'live-night', title: 'Live Night', date_time: minutes(-30), time_local: '20:00', city: 'Boston', venue: 'Hall', myStatus: 'going', myTicket: resolved,
    poster_url: null, notes: null, venue_id: null, series: null,
    show_artists: [{ artist: 'Opener Act', position: 'Support', image_url: 'https://i.scdn.co/image/opener', spotify_id: '', spotify_url: '', entry_id: 'e1' }],
    rsvps: { going: [{ userId: ME, displayName: 'Fixture Member', avatarUrl: null }, { userId: FRIEND, displayName: 'Friend Fan', avatarUrl: null }], maybe: [], not_going: [] },
  },
  lineup: [], planners: {}, myPicks: [], details: null, autoTab: true, venue: null, checklist: [], festival: null, scheduleEdit: null,
  window: { opensAt: minutes(-360), closesAt: minutes(360) },
  schedule: [
    { id: 'i1', show_id: SHOW_ID, kind: 'set', label: 'Opener Act', entry_id: 'e1', stage: null, starts_at: minutes(-20), ends_at: minutes(40) },
    { id: 'i2', show_id: SHOW_ID, kind: 'set', label: 'The Headliner', entry_id: null, stage: null, starts_at: minutes(60), ends_at: minutes(150) },
  ],
  arrivals,
})

const page = () => import(new URL('components/companion/ConcertDay.tsx', root).href).then((module) => ({ default: () => createElement(module.ConcertDay, { showId: SHOW_ID }) }))
const key = `st-live-mode:${SHOW_ID}`

const toggle = (view) => view.container.querySelector('.companion-arrived-toggle')
const toggleOpen = (view) => Boolean(toggle(view)?.closest('.companion-collapse[data-open]'))
/** Opens the details the title opens (the chevron beside the event's name), where the checked "I'm Here" lives. */
async function openDetails(view) {
  const title = view.container.querySelector('.companion-title-toggle')
  assert.ok(title, 'the title opens the details')
  await act(async () => { title.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
  await view.settle()
  assert.ok(toggleOpen(view), 'the checked I’m Here is in the opened details')
  return toggle(view)
}
async function undo(view) {
  const button = await openDetails(view)
  await act(async () => { button.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
  await view.settle()
}

function routes(data, writes) {
  return {
    [`/api/shows/${SHOW_ID}/companion`]: () => json(data),
    [`/api/shows/${SHOW_ID}/arrival`]: (init) => { writes.push(JSON.parse(init.body)); return json({ ok: true }) },
    '/api/profile': json(profile),
  }
}

test('before arriving: a large "I’m Here" with its explanation; no live board; the schedule comes before who is going', async (t) => {
  await mount(t, page, routes(companion(), []), async (view) => {
    assert.match(view.text(), /Let your friends know you’ve arrived and switch to live view\./)
    assert.ok(view.has('.companion-arrive-button'))
    assert.ok(!view.has('.companion-live'), 'Live Mode is never started by the clock')
    assert.ok(!view.has('.companion-arrived-toggle'), 'no checked toggle before arriving')
    const headings = [...view.container.querySelectorAll('h2')].map((h) => h.textContent)
    assert.ok(headings.indexOf('Schedule') >= 0 && headings.indexOf('Schedule') < headings.findIndex((text) => /Who/.test(text)), headings.join('|'))
  })
})

test('pressing "I’m Here" shows the live board and moves "I’m Here" into the opened details as a pressed toggle, shares the arrival, and keeps the RSVP untouched', async (t) => {
  const writes = []
  await mount(t, page, routes(companion(), writes), async (view) => {
    await view.click('I’m Here')
    assert.deepEqual(writes, [{ arrived: true }])
    assert.ok(!view.has('.companion-pill'), 'the pill is gone')
    assert.ok(!view.has('.companion-arrive-button'))
    // Closed, the toggle is out of sight and out of reach: the compact header shows no I’m Here control.
    assert.ok(!toggleOpen(view), 'nothing named I’m Here is active in the compact header')
    assert.equal(view.container.querySelector('.companion-title-toggle').getAttribute('aria-expanded'), 'false')
    const button = await openDetails(view)
    assert.equal(button.getAttribute('aria-pressed'), 'true', 'announced as pressed')
    assert.match(button.textContent, /I’m Here/)
    assert.match(button.textContent, /You are checked in\. Press to undo\./)
    assert.equal(writes.length, 1, 'opening the details sends nothing')
    await view.click('Live Night')
    assert.ok(!toggleOpen(view), 'closing the details hides it again')
    assert.ok(view.has('.companion-hero[data-compact]'))
    const board = view.container.querySelector('.companion-live')?.textContent.replace(/\s+/g, ' ') ?? ''
    assert.match(board, /On now/)
    assert.match(board, /Opener Act/)
    assert.match(board, /\d+ min remaining\s+Ends /)
    assert.doesNotMatch(board, /of \d+ min/)
    assert.match(board, /The Headliner/)
    assert.ok(view.container.querySelector('.companion-meter'), 'the horizontal progress bar stays')
    assert.ok(view.window.localStorage.getItem(key))
    // The confirmation block and the oversized Went button are gone, and the RSVP was never written.
    assert.doesNotMatch(view.text(), /Thanks for coming|It counts in your history/)
    assert.ok(!view.requests.some((path) => /rsvp/.test(path)))
    // Ticket access stays in the contracted header, one tap away.
    await view.click('Live Night')
    assert.ok(view.container.querySelector('.companion-hero-tickets .companion-collapse[data-open]'))
    // Preparation sections are collapsed, not removed.
    assert.ok([...view.container.querySelectorAll('.companion-secondary .disclosure-trigger')].every((button) => button.getAttribute('aria-expanded') === 'false'))
  })
})

test('who is going: a friend who arrived has the green mark, the member who did not has none, and the order is unchanged', async (t) => {
  await mount(t, page, routes(companion([FRIEND]), []), async (view) => {
    const rows = [...view.container.querySelectorAll('.show-attendance-members li')]
    assert.equal(rows.length, 2)
    assert.match(rows[0].textContent, /Fixture Member/)
    assert.match(rows[1].textContent, /Friend Fan/)
    const marked = [...view.container.querySelectorAll('.show-attendance-members li')].filter((li) => li.querySelector('.member-arrived-dot'))
    assert.equal(marked.length, 1)
    assert.match(marked[0].textContent, /Friend Fan/)
  })
})

test('live mode is remembered when the page is opened again, and pressing the checked I’m Here in the opened details undoes it with no question', async (t) => {
  const writes = []
  const stored = JSON.stringify({ showId: SHOW_ID, since: minutes(-5), until: minutes(300) })
  await mount(t, page, routes(companion([ME, FRIEND]), writes), async (view) => {
    assert.ok(view.has('.companion-arrived-toggle'), 'opened live again')
    assert.ok(view.has('.companion-live'))
    await undo(view)
    assert.deepEqual(writes, [{ arrived: false }])
    assert.ok(view.has('.companion-arrive-button'), 'the original layout is back')
    assert.ok(!view.has('.companion-live'))
    assert.equal(view.window.localStorage.getItem(key), null)
    assert.ok(!view.has('[role="dialog"]'), 'no confirmation')
  }, { [key]: stored })
})

test('a remembered check-in whose event is over is forgotten, and the clock alone never starts live mode', async (t) => {
  const expired = JSON.stringify({ showId: SHOW_ID, since: minutes(-900), until: minutes(-10) })
  await mount(t, page, routes(companion([]), []), async (view) => {
    assert.ok(!view.has('.companion-arrived-toggle'))
    assert.ok(view.has('.companion-arrive-button'))
  }, { [key]: expired })
})

// ---- Festival Mode ------------------------------------------------------------------------------------------------------------

const DAY_ONE = '10000000-0000-4000-8000-000000000f41'
const DAY_TWO = '10000000-0000-4000-8000-000000000f42'
const SERIES = '30000000-0000-4000-8000-0000000000f4'
const dayShow = (id, title, offset) => ({
  id, slug: null, title, date_time: minutes(offset), time_local: '14:00', city: 'Boston', venue: 'Fields', myStatus: 'going', myTicket: resolved, poster_url: null, notes: null, venue_id: null,
  series: { id: SERIES, name: 'Fixture Fest', type: 'festival', slug: null }, show_artists: [],
  rsvps: { going: [{ userId: ME, displayName: 'Fixture Member', avatarUrl: null }], maybe: [], not_going: [] },
})
const festival = (arrivals = {}) => ({
  viewerId: ME,
  festival: { id: SERIES, name: 'Fixture Fest', type: 'festival', slug: null, description: null, artwork_url: null },
  planners: {}, myPicks: [], checklist: [],
  window: { opensAt: minutes(-600), closesAt: minutes(900) },
  days: [
    {
      show: dayShow(DAY_ONE, 'Fest Day One', -60), venue: null, details: null, autoTab: true, window: { opensAt: minutes(-600), closesAt: minutes(300) }, arrivals: arrivals[DAY_ONE] ?? [],
      schedule: [
        { id: 'f1', show_id: DAY_ONE, kind: 'set', label: 'Main Act', entry_id: null, stage: 'Main', starts_at: minutes(-30), ends_at: minutes(30) },
        { id: 'f2', show_id: DAY_ONE, kind: 'set', label: 'Tent Act', entry_id: null, stage: 'Tent', starts_at: minutes(-10), ends_at: minutes(120) },
      ],
    },
    {
      show: dayShow(DAY_TWO, 'Fest Day Two', 60), venue: null, details: null, autoTab: true, window: { opensAt: minutes(-300), closesAt: minutes(900) }, arrivals: arrivals[DAY_TWO] ?? [],
      schedule: [{ id: 'f3', show_id: DAY_TWO, kind: 'set', label: 'Sunday Act', entry_id: null, stage: 'Main', starts_at: minutes(120), ends_at: minutes(200) }],
    },
  ],
})
const festivalPage = () => import(new URL('components/companion/FestivalMode.tsx', root).href).then((module) => ({ default: () => createElement(module.FestivalMode, { seriesId: SERIES }) }))
const festivalRoutes = (data, writes) => ({
  [`/api/series/${SERIES}/festival`]: () => json(data),
  [`/api/shows/${DAY_ONE}/arrival`]: (init) => { writes.push([DAY_ONE, JSON.parse(init.body).arrived]); return json({ ok: true }) },
  [`/api/shows/${DAY_TWO}/arrival`]: (init) => { writes.push([DAY_TWO, JSON.parse(init.body).arrived]); return json({ ok: true }) },
  '/api/profile': json(profile),
})
const tapDay = async (view, index) => {
  await act(async () => { [...view.container.querySelectorAll('.companion-days input[type="radio"]')][index].dispatchEvent(new view.window.MouseEvent('click', { bubbles: true })) })
  await view.settle()
}

test('festival: simultaneous stages are both on, and a check-in belongs to one day only', async (t) => {
  const writes = []
  await mount(t, festivalPage, festivalRoutes(festival(), writes), async (view) => {
    await view.click('I’m Here')
    assert.deepEqual(writes, [[DAY_ONE, true]])
    const board = view.container.querySelector('.companion-live')?.textContent.replace(/\s+/g, ' ') ?? ''
    assert.match(board, /Main Act/)
    assert.match(board, /Tent Act/, 'two stages are on at once')
    assert.ok(view.window.localStorage.getItem(`st-live-mode:${DAY_ONE}`))
    assert.equal(view.window.localStorage.getItem(`st-live-mode:${DAY_TWO}`), null)
    // The other day is not checked in: it keeps the original layout and its own call.
    await tapDay(view, 1)
    assert.ok(view.has('.companion-arrive-button'), 'day two is not live')
    assert.ok(!view.has('.companion-live'))
    await tapDay(view, 0)
    assert.ok(view.has('.companion-arrived-toggle'), 'day one is still live')
  })
})

test('festival: only an administrator is offered the timetable import (FT-0174)', async (t) => {
  await mount(t, festivalPage, festivalRoutes(festival(), []), async (view) => assert.doesNotMatch(view.container.textContent, /Import times/))
  await mount(t, festivalPage, { ...festivalRoutes(festival(), []), '/api/profile': json({ ...profile, is_admin: true }) }, async (view) => {
    await view.click('Import times')
    assert.match(view.window.document.querySelector('[role="dialog"]').textContent, /Fixture Fest/)
  })
})

test('festival: a stage that has finished never ends the day, and the day ends only after its last set', async (t) => {
  const data = festival()
  data.days[0].schedule = [
    { id: 'f1', show_id: DAY_ONE, kind: 'set', label: 'Main Act', entry_id: null, stage: 'Main', starts_at: minutes(-120), ends_at: minutes(-60) },
    { id: 'f2', show_id: DAY_ONE, kind: 'set', label: 'Tent Act', entry_id: null, stage: 'Tent', starts_at: minutes(-30), ends_at: minutes(90) },
  ]
  const stored = JSON.stringify({ showId: DAY_ONE, since: minutes(-90), until: minutes(300) })
  await mount(t, festivalPage, festivalRoutes(data, []), async (view) => {
    const board = view.container.querySelector('.companion-live')?.textContent.replace(/\s+/g, ' ') ?? ''
    assert.match(board, /On now/)
    assert.match(board, /Final set/)
    assert.match(board, /Tent Act/)
    assert.doesNotMatch(board, /That’s all for tonight/)
  }, { [`st-live-mode:${DAY_ONE}`]: stored })
  data.days[0].schedule = data.days[0].schedule.map((set) => ({ ...set, starts_at: minutes(-300), ends_at: minutes(-240) }))
  await mount(t, festivalPage, festivalRoutes(data, []), async (view) => {
    assert.match(view.container.querySelector('.companion-live')?.textContent ?? '', /That’s all for tonight\. Get home safe\./)
  }, { [`st-live-mode:${DAY_ONE}`]: stored })
})

test('a day with no schedule never says goodnight', async (t) => {
  const data = companion([])
  data.schedule = []
  const stored = JSON.stringify({ showId: SHOW_ID, since: minutes(-5), until: minutes(300) })
  await mount(t, page, routes(data, []), async (view) => {
    const board = view.container.querySelector('.companion-live')?.textContent.replace(/\s+/g, ' ') ?? ''
    assert.doesNotMatch(board, /That’s all for tonight/)
    assert.match(board, /No times yet/)
  }, { [key]: stored })
})

test('offline (the saved copy): the compact live layout works locally, says the arrival is not shared, and sends and queues nothing', async (t) => {
  const savedPage = () => import(new URL('components/companion/ConcertDay.tsx', root).href).then((module) => ({
    default: () => createElement(module.ConcertDay, { showId: SHOW_ID, saved: companion([]) }),
  }))
  const writes = []
  await mount(t, savedPage, routes(companion([]), writes), async (view) => {
    await view.click('I’m Here')
    assert.ok(view.has('.companion-arrived-toggle'))
    assert.ok(view.has('.companion-hero[data-compact]'))
    assert.match(view.container.querySelector('.companion-arrive-note')?.textContent ?? '', /Offline\. Friends can’t see you’ve arrived\./)
    assert.match(view.container.querySelector('.companion-live')?.textContent ?? '', /Opener Act/, 'the saved schedule drives the board')
    assert.deepEqual(writes, [])
    assert.ok(!view.requests.some((path) => path.endsWith('/arrival')), 'nothing is sent')
    assert.ok(view.window.localStorage.getItem(key), 'remembered on this device only')
    // Undo is local too.
    await undo(view)
    assert.ok(view.has('.companion-arrive-button'))
    assert.deepEqual(writes, [])
  })
})
