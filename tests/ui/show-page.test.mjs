// The show page's header (FT-0379): what, you and who in one place, the days of a festival edition, the way into Concert Day and
// Festival Mode before and after it opens, the member's own Artists Seen, and the first twelve names. Rendered with the shared jsdom
// harness: the real page, stubbed fetch, no network. The opening rules themselves are in tests/shows-and-attendance/event-companion.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act, createElement } from 'react'
import { root, profile, json, pending, mount, failure, listShow, withFeatures } from '../helpers/ui/route-harness.mjs'

const id = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const HOUR = 3_600_000
const at = (hours) => new Date(Date.now() + hours * HOUR).toISOString()
const FESTIVAL = { id: '30000000-0000-4000-8000-0000000000fe', slug: 'bloom', name: 'Spring Bloom', type: 'festival', description: null, artwork_url: null }
const TOUR = { ...FESTIVAL, id: '30000000-0000-4000-8000-0000000000aa', slug: 'run', name: 'Winter Run', type: 'tour' }
const entry = (n, artist, more = {}) => ({ entry_id: id(900 + n), artist, position: n ? 'Support' : 'Headliner', spotify_id: '', spotify_url: '', ...more })
const person = (n) => ({ displayName: `Person ${n}`, avatarUrl: null, userId: null, username: null })
const showPage = (showId) => () => import(new URL('components/ShowDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.ShowDetail, { showId }) }))

/** Mounts one show; `days` are the festival's shows, or a handler. */
const visit = (t, show, run, { days, routes = {}, width = 390, off } = {}) => mount(t, off ? withFeatures(showPage(show.id), off) : showPage(show.id), {
  [`/api/shows/${show.id}`]: () => json(show), [`/api/shows/${show.id}/costs`]: json({ costs: [] }), [`/api/shows/${show.id}/presales`]: json({ presales: [] }),
  [`/api/series/${FESTIVAL.id}`]: typeof days === 'function' ? days : json({ series: FESTIVAL, shows: days ?? [] }), ...routes,
}, run, {}, width)
const all = (view, selector) => [...view.container.querySelectorAll(selector)]
const words = (node) => node?.textContent.replace(/\s+/g, ' ').trim()
/** Whether `first` stands before `second` in the page, which is also the keyboard's and a screen reader's order. */
const before = (view, first, second) => Boolean(view.container.querySelector(first).compareDocumentPosition(view.container.querySelector(second)) & 4)

test('An upcoming show: the answer, the actions, the lineup and the compact way in are in the header; nothing is said twice', async (t) => {
  const show = listShow(id(1), 'Midnight Session', '15', { myStatus: 'going', show_artists: [entry(0, 'Night Bureau'), entry(1, 'Kestrel')], notes: 'Doors 9 PM.', series: TOUR, series_id: TOUR.id, rsvps: { going: [person(1), person(2)], maybe: [person(3)], not_going: [] } })
  await visit(t, show, async (view) => {
    for (const part of ['h1', '.show-hero-you [aria-label="Your RSVP for Midnight Session"]', '.show-actions', '.show-hero-bill']) assert.ok(view.has(`.show-hero ${part}`), part)
    assert.ok(before(view, '.show-hero-you', '.show-hero .show-actions') && before(view, '.show-hero .show-actions', '.show-hero-bill'))
    assert.deepEqual(all(view, 'h2').map(words).slice(0, 3), ['Your plan', 'Lineup', 'Who’s going'], 'every section keeps its heading for a screen reader')
    assert.ok(!view.has('button[aria-label*="Copy"]') && !/2 going · 1 maybe/.test(view.text()), 'no second Copy button and no second count')
    assert.equal(all(view, 'a.show-hero-series').map((link) => link.getAttribute('href')).join(), '/series/run', 'a tour stop links to its tour')
    assert.ok(!view.has('.show-hero-days'), 'a tour has no row of days')
    const line = view.container.querySelector('a.companion-line')
    assert.equal(line.getAttribute('href'), `/shows/${show.id}/day`, 'the line still opens Concert Day')
    assert.match(words(line), /^Concert Day Opens \w{3} Jan 14, 6 AM/)
    assert.ok(!view.has('.companion-entry'), 'one way in, not two')
    assert.ok(!view.requests.some((path) => /attendance$|\/series\//.test(path)), 'an ordinary upcoming show reads nothing more than before')
  })
})

test('Names: a section of their own under the header on a phone, along its foot from 560px; the first twelve, then everyone', async (t) => {
  const show = listShow(id(2), 'The Whole Crew', '15', { rsvps: { going: Array.from({ length: 10 }, (_, i) => person(i + 1)), maybe: Array.from({ length: 4 }, (_, i) => person(i + 11)), not_going: [person(15)] } })
  await visit(t, show, async (view) => {
    assert.equal(all(view, '.show-hero .show-attendance').length, 0)
    assert.equal(all(view, '.show-attendance li').length, 12)
    assert.deepEqual(all(view, '.show-attendance-label').map(words), ['Going (10)', 'Maybe (4)', 'Not going (1)'], 'the counts are always whole')
    await view.click('Show all 15 people')
    assert.equal(all(view, '.show-attendance li').length, 15)
    await view.click('Show fewer')
    assert.equal(all(view, '.show-attendance li').length, 12)
    await view.resize(1280)
    assert.equal(all(view, '.show-hero .show-attendance').length, 1, 'along the foot of the header')
    assert.equal(all(view, '.show-attendance').length, 1, 'and only there')
  })
  const twelve = { ...show, rsvps: { going: Array.from({ length: 12 }, (_, i) => person(i)), maybe: [], not_going: [] } }
  await visit(t, twelve, async (view) => { assert.ok(!/Show all/.test(view.text()), 'twelve need no button') })
})

test('Concert Day: the full doorway replaces the line when it opens, above the lineup on a phone; gone a day after the start', async (t) => {
  const make = (hours) => listShow(id(3), 'Tonight', '15', { date_time: at(hours), show_artists: [entry(0, 'Kestrel')] })
  await visit(t, make(1), async (view) => {
    assert.ok(!view.has('.companion-line'))
    assert.match(words(view.container.querySelector('.companion-entry')), /Concert DayOpen/)
    assert.ok(before(view, '.companion-entry', '.show-hero-bill'), 'near the top on the day')
    await view.resize(1280)
    assert.ok(before(view, '.show-hero-people', '.companion-entry'), 'on a computer it is the header’s foot')
    assert.equal(all(view, '.companion-entry').length, 1)
  })
  await visit(t, make(-23), async (view) => { assert.ok(view.has('.companion-entry'), 'the morning after') })
  await visit(t, make(-25), async (view) => { assert.ok(!view.has('.companion-entry, .companion-line')) })
})

test('A festival day: the other days of its own edition, two shows on one day with their times, and Festival Mode from any day', async (t) => {
  const day = (n, iso, title, local = '20:00') => listShow(id(n), title, '10', { slug: `day-${n}`, date_time: iso, time_local: local, series: FESTIVAL, series_id: FESTIVAL.id })
  const days = [
    day(10, '2098-01-10T19:00:00Z', 'Last Year', '14:00'), day(11, '2099-01-09T19:00:00Z', 'Friday', '14:00'), day(12, '2099-01-10T19:00:00Z', 'Saturday Day', '14:00'),
    day(13, '2099-01-11T03:00:00Z', 'Saturday Night', '22:00'), day(14, '2099-01-11T19:00:00Z', 'Sunday', '14:00'), day(15, '2100-01-10T19:00:00Z', 'Next Year', '14:00'),
  ]
  await visit(t, days[4], async (view) => {
    const nav = view.container.querySelector('nav[aria-label="Days of Spring Bloom"]')
    assert.deepEqual([...nav.querySelectorAll('a')].map(words), ['Fri 9', 'Sat 102:00 PM', 'Sat 1010:00 PM', 'Sun 11'])
    assert.deepEqual([...nav.querySelectorAll('a')].map((link) => link.getAttribute('href')), ['/shows/day-11', '/shows/day-12', '/shows/day-13', '/shows/day-14'])
    assert.equal(words(nav.querySelector('[aria-current="page"]')), 'Sun 11')
    const line = view.container.querySelector('a.companion-line')
    assert.equal(line.getAttribute('href'), '/series/bloom/festival')
    assert.match(words(line), /^Festival Mode Opens Fri Jan 9, 6 AM/, 'the first day opens it, on Sunday’s page too')
  }, { days })
  // The festival began: the later day's page opens too, and last year's edition stays apart.
  const live = [day(20, at(-24 * 365), 'A Year Ago'), day(21, at(-2), 'First Day'), day(22, at(46), 'Third Day')]
  await visit(t, live[2], async (view) => { assert.match(words(view.container.querySelector('.companion-entry')), /Festival ModeOpen/); assert.equal(all(view, '.show-hero-days a').length, 2) }, { days: live })
  await visit(t, live[0], async (view) => { assert.ok(!view.has('.companion-entry, .companion-line, .show-hero-days'), 'an old edition has no way in and no other day') }, { days: live })
})

test('A festival day without its festival: the page works on its own day', async (t) => {
  const show = listShow(id(30), 'Saturday', '10', { series: FESTIVAL, series_id: FESTIVAL.id })
  await visit(t, show, async (view) => {
    assert.ok(view.has('.show-hero-days[data-pending]'), 'its place is kept while it is read')
  }, { days: pending })
  await visit(t, show, async (view) => {
    assert.ok(!view.has('.show-hero-days') && view.has('a.show-hero-series[href="/series/bloom"]') && view.has('a.companion-line'))
    assert.ok(!view.has('[role="alert"]'), 'no error for something the member did not ask for')
  }, { days: failure })
})

test('A past show the member went to: their own Artists Seen, counted by set, read again after a save', async (t) => {
  const lineup = [entry(0, 'Aurora Vale'), entry(1, 'Glass Pilots', { b2b_group: 1 }), entry(2, 'Kestrel', { b2b_group: 1 }), entry(3, 'Lowtide Kids')]
  const show = listShow(id(40), 'Northern Lights', '10', { date_time: at(-24 * 30), myStatus: 'going', show_artists: lineup, lineup_revision: 1 })
  const row = (key, entries, selected) => ({ key, entryIds: entries.map((n) => id(900 + n)), artists: entries.map((n) => lineup[n].artist), tag: null, b2b: entries.length > 1, billing: null, note: null, selected, isNew: false, planned: false, startsAt: null, stage: null })
  const sheet = (last) => ({ eligible: true, custom: true, lineupRevision: 1, stateVersion: 1, review: null, artists: [], performances: [row('a', [0], true), row('b', [1, 2], true), row('c', [3], last)] })
  const url = `/api/shows/${show.id}/attendance`
  let saved = false
  const marks = (view) => all(view, '.lineup-set').map((set) => `${words(set)}|${set.dataset.seen}`)
  const routes = { [url]: (init) => { if (init?.method === 'PUT') { saved = true; return json({ stateVersion: 2 }) } return json(sheet(saved)) }, [`${url}/preview`]: json({ badges: [] }) }
  await visit(t, show, async (view) => {
    const button = view.container.querySelector('.show-hero-you .artists-seen')
    assert.equal(words(button), 'Artists Seen2 of 3', 'a back-to-back set counts once')
    assert.deepEqual(marks(view), ['Aurora Valeseen|true', 'Glass Pilotsb2bKestrelseen|true', 'Lowtide Kidsnot seen|false'])
    assert.doesNotMatch(view.text(), /which artists you saw/i, 'no promise about who sees what a member saw: a lineup kept in full is part of their history (DEC-194)')
    assert.ok(!view.has('.show-hero .show-actions .artists-seen'), 'one Artists Seen button')
    await act(async () => { button.click() }); await view.settle()
    const boxes = [...view.window.document.querySelectorAll('[role="dialog"] input[type="checkbox"]')]
    await act(async () => { boxes[2].click() })
    await act(async () => { [...view.window.document.querySelectorAll('[role="dialog"] button')].find((node) => node.textContent.trim() === 'Save').click() })
    await view.settle(); await view.settle()
    assert.equal(words(view.container.querySelector('.show-hero-you .artists-seen')), 'Artists Seen3 of 3')
    assert.ok(marks(view).every((mark) => mark.endsWith('true')))
  }, { routes })
  await visit(t, show, async (view) => {
    assert.equal(words(view.container.querySelector('.artists-seen')), 'Artists Seen', 'the way in stays when the count cannot be read')
    assert.ok(!view.has('.lineup-set'))
  }, { routes: { [url]: failure } })
  await visit(t, { ...show, myStatus: null }, async (view) => {
    assert.ok(!view.has('.artists-seen, .lineup-set') && !view.requests.includes(url), 'nothing is asked for a show they did not go to')
  }, { routes })
})

test('The actions keep their names and their order; what only an administrator may do stays theirs', async (t) => {
  const show = listShow(id(50), 'Ticketed', '10', { myStatus: 'going', ticket_url: 'https://www.ticketmaster.com/event/1', show_artists: [entry(0, 'Kestrel')] })
  const menu = async (view) => {
    const trigger = view.container.querySelector('button[aria-label="More options for Ticketed"]')
    await act(async () => { trigger.dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) }); await view.settle()
    return [...view.window.document.querySelectorAll('[role="menuitem"]')].map(words)
  }
  const member = ['Your ticket', 'Copy info', 'Copy link', 'Copy lineup', 'Edit show', 'Duplicate', 'Suggest a correction']
  await visit(t, show, async (view) => {
    const row = view.container.querySelector('.show-hero .show-actions')
    assert.equal(row.dataset.count, String(row.querySelectorAll(':scope > :is(a, button)').length), 'the count the layout decides from is the real one')
    assert.deepEqual(all(view, '.show-hero .show-actions .show-action-label').map(words), ['Tickets', 'Calendar', 'Download'])
    assert.deepEqual(await menu(view), member)
  }, { off: [] })
  await visit(t, show, async (view) => assert.deepEqual(await menu(view), member.slice(0, -1), 'nobody is offered a report while corrections are off'), { off: ['corrections'] })
  await visit(t, show, async (view) => { assert.deepEqual(await menu(view), [...member.slice(0, 5), 'Postpone or cancel', 'Duplicate', 'Suggest a correction', 'Move to recycling bin'])
    assert.deepEqual([...view.window.document.querySelectorAll('[role="menu"] [role="group"]')].map((group) => group.getAttribute('aria-label')), ['Your evening', 'Share', 'Change', 'Remove'])
    assert.equal(view.window.document.querySelectorAll('[role="menu"] [role="separator"]').length, 3, 'a line between the groups, none at the ends')
  }, { off: [], routes: { '/api/profile': json({ ...profile, is_admin: true }) } })
})

test('Duplicate asks before it adds a second show for everyone, and sends one request (FT-0370)', async (t) => {
  const show = listShow(id(51), 'Twice', '10', { show_artists: [entry(0, 'Kestrel')] })
  let calls = 0; let answer = () => json({ error: 'Could not duplicate show' }, 500)
  await visit(t, show, async (view) => {
    const doc = view.window.document
    const press = async (label, times = 1) => {
      const node = [...doc.querySelectorAll('[role="dialog"] button, [role="menuitem"]')].find((entry) => words(entry) === label)
      assert.ok(node, label)
      await act(async () => { for (let n = 0; n < times; n += 1) node.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) }); await view.settle()
    }
    const open = async () => {
      await act(async () => { view.container.querySelector('button[aria-label="More options for Twice"]').dispatchEvent(new view.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })) }); await view.settle()
      await press('Duplicate')
    }
    const dialog = () => doc.querySelector('[role="dialog"]')
    await open()
    assert.match(dialog().textContent, /Everyone will see a second/)
    assert.equal(calls, 0, 'nothing is added until the member confirms')
    await press('Cancel')
    assert.deepEqual([calls, dialog()], [0, null])
    await open()
    await press('Add copy', 2)
    assert.equal(calls, 1, 'a second press adds nothing')
    assert.match(dialog().textContent, /Could not duplicate show/, 'a failure stays in the question')
    answer = () => json({ ...show, id: id(52) })
    await press('Add copy')
    assert.deepEqual([calls, dialog()], [2, null])
  }, { routes: { [`/api/shows/${show.id}/duplicate`]: () => { calls += 1; return answer() } } })
})

test('A festival page: an edition that is over never makes the next one read as open (DR-470)', async (t) => {
  const load = () => import(new URL('components/SeriesDetail.tsx', root).href).then((module) => ({ default: () => createElement(module.SeriesDetail, { seriesId: FESTIVAL.id }) }))
  const day = (n, hours) => listShow(id(n), `Day ${n}`, '10', { date_time: at(hours) })
  const open = async (shows) => { let result; await mount(t, load, { [`/api/series/${FESTIVAL.id}`]: json({ series: FESTIVAL, shows }) }, async (view) => { const door = view.container.querySelector('.companion-entry'); result = door ? door.hasAttribute('data-open') : null }); return result }
  assert.equal(await open([day(60, -24 * 365), day(61, 24 * 120)]), false, 'last year was held, the next is months away')
  assert.equal(await open([day(60, -24 * 365), day(61, -3), day(62, 21)]), true, 'under way')
  assert.equal(await open([day(60, -24 * 365)]), null, 'over')
})
