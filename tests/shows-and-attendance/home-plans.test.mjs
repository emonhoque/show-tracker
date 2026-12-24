// Home's plans (V2.2): which show leads, when a plan is over, how it is written, and what is one tap away. The rules are pure
// (lib/dashboard/selection.ts), so the server and an open page give the same answer. How long a show lasts is Concert Day's own rule.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const S = await import('../../lib/dashboard/selection.ts')
const { figureGoals } = await import('../../lib/dashboard/figures.ts')
const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')

const noTicket = { status: null, questionResolved: false }
const et = (date, clock) => new Date(`${date}T${clock}:00-05:00`)
/** A stored show; December is Eastern Standard Time. */
const show = (id, date, clock = '20:00', extra = {}) => ({
  id, slug: id, title: id, startsAt: et(date, clock).toISOString(), zone: null, time: clock, venue: 'V', city: 'C', status: 'going',
  artworkUrl: null, ticketUrl: null, ticketProvider: null, myTicket: noTicket, series: null, artists: [], ...extra,
})
const set = (label, starts, ends) => ({ kind: 'set', label, starts_at: starts.toISOString(), ends_at: ends?.toISOString() ?? null })
const pick = (shows, now, schedules) => {
  const plans = S.toPlans(shows, new Map(Object.entries(schedules ?? {})))
  const { lead, others } = S.selectPlans(plans, now)
  return { lead, others, ids: [lead?.id ?? null, ...others.map((plan) => plan.id)], timing: lead && S.planTiming(lead, now) }
}
const fest = { id: 'f', slug: 'bloom', name: 'Bloom', type: 'festival', artwork_url: null }
const NOW = et('2026-12-04', '10:00')

test('the first Going leads even when a Maybe is earlier; without one the first Maybe; without any, nothing', () => {
  assert.deepEqual(pick([show('going', '2026-12-20'), show('maybe', '2026-12-08', '20:00', { status: 'maybe' }), show('going-2', '2026-12-30')], NOW).ids, ['going', 'maybe', 'going-2'])
  assert.deepEqual(pick([show('b', '2026-12-20', '20:00', { status: 'maybe' }), show('a', '2026-12-09', '20:00', { status: 'maybe' })], NOW).ids, ['a', 'b'])
  assert.deepEqual(pick([show('past', '2026-12-01')], NOW).ids, [null])
})

test('B-19: order is the start instant, then the id; a displayed time that disagrees never reorders two shows', () => {
  const early = show('early', '2026-12-09', '18:00', { time: '21:00' }), late = show('late', '2026-12-09', '20:00', { time: '20:00' })
  for (const input of [[early, late], [late, early]]) assert.deepEqual(pick(input, NOW).ids, ['early', 'late'])
  const same = ['c', 'a', 'b'].map((id) => show(id, '2026-12-09'))
  for (const input of [same, [...same].reverse()]) assert.deepEqual(pick(input, NOW).ids, ['a', 'b', 'c'])
  // 1:30 AM happens twice when daylight saving ends: only the instant separates them.
  const hour = (id, startsAt) => show(id, '2026-11-01', '01:30', { startsAt })
  assert.deepEqual(pick([hour('a-repeat', '2026-11-01T06:30:00Z'), hour('b-first', '2026-11-01T05:30:00Z')], et('2026-10-30', '10:00')).ids, ['b-first', 'a-repeat'])
})

// ---- The reported defect: a show vanished the moment it started --------------------------------------------------------

test('a show stays while it is on, says so, and gives way when Concert Day closes: never at its start', () => {
  const shows = [show('tonight', '2026-12-04'), show('next', '2026-12-12')]
  assert.equal(pick(shows, et('2026-12-04', '19:59')).timing, 'Tonight')
  for (const clock of ['20:00', '20:01', '23:30']) {
    const { ids, timing } = pick(shows, et('2026-12-04', clock))
    assert.deepEqual(ids, ['tonight', 'next'], clock)
    assert.equal(timing, 'On now', clock)
  }
  // Nothing published: six hours and the two-hour grace, so it is still there past midnight, and gone at 4 AM.
  assert.equal(pick(shows, et('2026-12-05', '03:59')).timing, 'On now')
  assert.deepEqual(pick(shows, et('2026-12-05', '04:00')).ids, ['next'])
})

test('published times decide when it is over, across midnight; no end is ever invented for the page to say', () => {
  const shows = [show('late', '2026-12-04', '22:00'), show('next', '2026-12-12')]
  const times = { late: [{ kind: 'doors', label: 'Doors', starts_at: et('2026-12-04', '21:00').toISOString() }, set('A', et('2026-12-05', '00:30'), et('2026-12-05', '05:00'))] }
  assert.equal(pick(shows, et('2026-12-05', '06:59'), times).timing, 'On now', 'a set until 5 AM and the grace')
  assert.deepEqual(pick(shows, et('2026-12-05', '07:00'), times).ids, ['next'])
  const [plan] = S.toPlans(shows, new Map(Object.entries(times)))
  assert.deepEqual(plan.days[0].timetable.map((entry) => entry.label), ['Doors', 'A'])
  assert.equal(S.toPlans(shows)[0].days[0].timetable, undefined, 'without published times the card shows none')
  assert.doesNotMatch(read('components/home/LeadShow.tsx'), /closesAt|ends? (?:at|around)/i, 'the page never states an end')
})

test('a show that is on leads over an earlier-listed Maybe, and Concert Day opens for Going only', () => {
  const shows = [show('maybe', '2026-12-04', '18:00', { status: 'maybe' }), show('going', '2026-12-04', '20:00')]
  const { lead, others } = pick(shows, et('2026-12-04', '19:00'))
  assert.equal(lead.id, 'going')
  assert.equal(S.companionOpen(lead, et('2026-12-04', '19:00')), true)
  assert.equal(S.companionOpen(others[0], et('2026-12-04', '19:00')), false)
  assert.equal(S.companionOpen(lead, et('2026-12-04', '05:59')), false, 'it opens at 6 AM on the day')
  // A started Maybe stays an answerable plan until it is over; it never opens the companion.
  assert.deepEqual(pick([shows[0]], et('2026-12-04', '19:00')).ids, ['maybe'])
})

test('two shows in one night: the first leads until it is over or the second one starts, then the second', () => {
  const shows = [show('early', '2026-12-04', '17:00'), show('late', '2026-12-04', '23:00')]
  assert.equal(pick(shows, et('2026-12-04', '18:00')).lead.id, 'early')
  assert.equal(pick(shows, et('2026-12-05', '01:30')).lead.id, 'late')
})

test('the page is told exactly when something changes, and nothing in between', () => {
  const plans = S.toPlans([show('tonight', '2026-12-04')])
  const at = (now) => S.planBoundaries(plans, now).map((value) => new Date(value).toISOString())
  assert.deepEqual(at(NOW), ['2026-12-05T01:00:00.000Z', '2026-12-05T05:00:00.000Z', '2026-12-05T09:00:00.000Z'], 'the start, midnight, the end')
  assert.deepEqual(at(et('2026-12-05', '03:00')).slice(0, 1), ['2026-12-05T09:00:00.000Z'])
  const clock = read('components/home/useHomeClock.ts')
  assert.doesNotMatch(clock, /setInterval/, 'no polling')
  for (const event of ['visibilitychange', 'pageshow', 'online']) assert.match(clock, new RegExp(`addEventListener\\('${event}'`))
  assert.match(clock, /navigator\.onLine/, 'without a connection the page moves on by itself and reads again later')
})

// ---- Venue time zones --------------------------------------------------------------------------------------------------

test('a venue in another zone: its own calendar day, date and clock', () => {
  // 10 PM on December 5 in Los Angeles is 1 AM on the 6th in Boston.
  const west = show('west', '2026-12-06', '01:00', { zone: 'America/Los_Angeles', time: '22:00' })
  const { lead } = pick([west], et('2026-12-05', '18:00'))
  assert.equal(S.planDate(lead.days[0]), '2026-12-05')
  assert.equal(S.planTiming(lead, et('2026-12-05', '18:00')), 'Tonight')
  assert.equal(S.planTiming(lead, et('2026-12-04', '18:00')), 'Tomorrow')
  assert.equal(S.planDates(lead, NOW, true), 'Saturday, December 5')
  assert.match(S.planClock(lead.days[0]), /^10:00 PM P/)
})

// ---- Festivals ---------------------------------------------------------------------------------------------------------

const days = (statuses, extra = {}) => statuses.map((status, n) => show(`d${n + 1}`, `2026-12-1${n + 1}`, '13:00', { status, series: fest, ...extra }))

test('a festival is one plan with its dates and each day\'s own answer', () => {
  const { lead, others } = pick([...days(['going', 'going', 'maybe']), show('later', '2026-12-20')], NOW)
  assert.equal(lead.title, 'Bloom')
  assert.deepEqual([lead.festival, lead.days.length, lead.href, lead.companionHref], [true, 3, '/series/bloom', '/series/bloom/festival'])
  assert.deepEqual(others.map((plan) => plan.id), ['later'])
  assert.equal(S.planDates(lead, NOW), 'Fri, Dec 11 to Sun, Dec 13')
  assert.equal(S.planAnswers(lead, NOW), 'Going Fri and Sat, maybe Sun')
  assert.equal(S.planAnswers(S.toPlans(days(['going', 'going']))[0], NOW), null, 'one word covers them')
})

test('a festival stays through the night between two days and follows the member\'s own days', () => {
  const shows = [...days(['going', 'going']), show('later', '2026-12-20')]
  assert.equal(pick(shows, et('2026-12-11', '14:00')).timing, 'On now')
  const night = pick(shows, et('2026-12-12', '05:00'))
  assert.equal(night.lead.festival, true, 'between the first day and the second')
  assert.equal(S.companionOpen(night.lead, et('2026-12-12', '05:00')), true, 'Festival Mode stays open overnight')
  assert.equal(S.currentDay(night.lead, et('2026-12-12', '05:00')).id, 'd2')
  assert.deepEqual(pick(shows, et('2026-12-12', '21:00')).ids, ['later'], 'over when the last of the member\'s days is')
  // Another year of the same festival is another plan.
  const next = show('ny', '2027-12-11', '13:00', { series: fest })
  assert.equal(S.toPlans([...days(['going']), next]).length, 2)
})

test('one answered day of a festival keeps that day\'s own title and page, with Festival Mode', () => {
  const [plan] = S.toPlans(days(['going']))
  assert.deepEqual([plan.title, plan.href, plan.companionHref], ['d1', '/shows/d1', '/series/bloom/festival'])
})

// ---- Tickets -----------------------------------------------------------------------------------------------------------

test('tickets: only what the member recorded; Buy only for a recorded "not yet"', () => {
  const at = (status) => S.toPlans([show('s', '2026-12-20', '20:00', { ticketUrl: 'https://www.axs.com/x', ticketProvider: 'axs', myTicket: { ...noTicket, status } })])[0]
  assert.deepEqual(S.planTicket(at('secured'), NOW), { secured: true, label: 'Ticket secured' })
  assert.deepEqual(S.planTicket(at('not_yet'), NOW), { secured: false, label: 'No ticket yet' })
  assert.equal(S.planTicket(at(null), NOW), null, 'nothing recorded, nothing claimed')
  assert.equal(S.planTicketAction(at('not_yet'), NOW, { mobile: false }).kind, 'purchase')
  assert.notEqual(S.planTicketAction(at('secured'), NOW, { mobile: false }).kind, 'purchase')
  const partly = S.toPlans(days(['going', 'going']).map((day, n) => ({ ...day, myTicket: { ...noTicket, status: n ? null : 'secured' } })))[0]
  assert.match(S.planTicket(partly, NOW).label, /1 of 2/)
})

// ---- The rest of the plans --------------------------------------------------------------------------------------------

test('zero to fourteen plans: never repeated, never lost, four beside the lead and the rest by month', () => {
  for (let count = 0; count <= 14; count++) {
    const shows = Array.from({ length: count }, (_, n) => show(`s${String(n).padStart(2, '0')}`, new Date(Date.UTC(2026, 11, 8 + n * 12)).toISOString().slice(0, 10), '19:00'))
    const { lead, others, ids } = pick(shows, NOW)
    assert.equal(new Set(ids.filter(Boolean)).size, count)
    assert.equal(others.includes(lead), false)
    const months = S.planMonths(others.slice(S.SIDE_PLAN_LIMIT), [], NOW)
    assert.equal(months.reduce((sum, month) => sum + month.count, 0), Math.max(0, count - 1 - S.SIDE_PLAN_LIMIT))
    assert.deepEqual(months.map((month) => month.month), [...months.map((month) => month.month)].sort())
  }
})

test('the month links open Shows at that month, once, and never over a return with Back', () => {
  assert.match(read('components/home/AlsoComingUp.tsx'), /href=\{`\/shows\?month=\$\{month\}`\}/)
  assert.match(read('app/shows/ShowsPage.tsx'), /arrival: !calendarView && !filters\.restored && parseMonth\(searchParams\.get\('month'\)\)/)
  assert.match(read('lib/hooks/use-month-jump.ts'), /if \(!target \|\| !ready\) return/)
})

test('the acts: nobody the title already names, and a long bill is cut short', () => {
  const acts = (...names) => names.map((artist, n) => ({ artist, position: n ? 'Support' : 'Headliner' }))
  assert.equal(S.actsLine('Glass Pilots', acts('Glass Pilots', 'Lowtide Kids')), 'with Lowtide Kids')
  assert.equal(S.actsLine('Glass Pilots', acts('Glass Pilots')), null)
  assert.equal(S.actsLine('Album Release Show', acts('Paper Satellites')), 'Paper Satellites')
  assert.equal(S.actsLine('Fest', acts('A1', 'B2', 'C3', 'D4', 'E5', 'G6'), true), 'with A1, B2, C3 and 3 more')
})

test('nothing on Home opens Concert Day or Festival Mode by itself, and a missing poster is the shared generated artwork', () => {
  for (const name of ['HomePlans', 'LeadShow', 'useHomeClock']) assert.doesNotMatch(read(`components/home/${name}.${name.startsWith('use') ? 'ts' : 'tsx'}`), /router\.(?:push|replace)|location\.(?:href|assign)/, name)
  assert.match(read('components/home/HomeArtwork.tsx'), /PosterImage|PosterArt|GeneratedPoster|ShowPoster/)
  for (const name of ['LeadShow', 'AlsoComingUp', 'CommunityShows']) assert.match(read(`components/home/${name}.tsx`), /<HomeArtwork [^>]*art=\{\{ id: day\.id, title: plan\.title, venue: day\.venue, city: day\.city \}\}/, name)
})

// ---- Goals on the figures ----------------------------------------------------------------------------------------------

const goal = (id, kind, current, target, extra = {}) => ({ id, kind, current, target, artist_id: null, artist_name: null, period_kind: 'year', period_start: '2026-01-01', period_end: '2026-12-31', ...extra })
const lifetime = { period_kind: 'lifetime', period_start: null, period_end: null }

test('a goal joins a figure only when both count the same thing over the same time and have reached the same number', () => {
  const values = { pastShows: 17, uniqueArtists: 40 }
  const join = (goals, period = 'year', figures = values) => { const { joined, others } = figureGoals(goals, figures, period, 2026); return [[...joined].map(([key, g]) => [key, g.id]), others.map((g) => g.id)] }
  assert.deepEqual(join([goal('a', 'shows', 17, 20)]), [[['pastShows', 'a']], []])
  assert.deepEqual(join([goal('a', 'shows', 17, 20)], 'all'), [[], ['a']], 'this year\'s goal is not an all-time figure')
  assert.deepEqual(join([goal('a', 'unique_artists', 40, 50, lifetime)], 'all'), [[['uniqueArtists', 'a']], []])
  assert.deepEqual(join([goal('a', 'shows', 17, 20, { period_start: '2025-01-01', period_end: '2025-12-31' })]), [[], ['a']], 'another year')
  assert.deepEqual(join([goal('a', 'shows', 3, 5, { period_kind: 'custom', period_start: '2026-06-01', period_end: '2026-12-31' })]), [[], ['a']], 'its own range')
  assert.deepEqual(join([goal('a', 'shows', 16, 20)]), [[], ['a']], 'a number that disagrees is never written over the figure')
  assert.deepEqual(join([goal('a', 'new_venues', 3, 5), goal('b', 'artist', 1, 4)]), [[], ['a', 'b']])
  assert.deepEqual(join([goal('a', 'shows', 17, 20), goal('b', 'shows', 17, 50)]), [[['pastShows', 'a']], ['b']], 'one goal on a figure')
})
