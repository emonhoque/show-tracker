// Home dashboard: its badge figures and the session-scoped, bounded, failure-honest reads behind it (run against a recording
// mock client). Which plan leads, when it is over and how it is written is home-plans.test.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { firstName, formatClock, validTicketUrl } = await import('../../lib/dashboard/format.ts')
const queries = await import('../../lib/dashboard/queries.ts')
const { readOwnAccount } = await import('../../lib/own-account.ts')

test('clock and ticket helpers reject unusable input', () => {
  assert.equal(formatClock('19:05'), '7:05 PM')
  assert.equal(formatClock('00:30'), '12:30 AM')
  assert.equal(formatClock(null), null)
  assert.equal(formatClock('25:00'), null)
  assert.equal(validTicketUrl('https://example.com/t'), 'https://example.com/t')
  for (const bad of [null, '', 'javascript:alert(1)', 'not a url', 'ftp://example.com']) assert.equal(validTicketUrl(bad), null, String(bad))
})

// ---- MAINT-12: Home's recent badges come from the shared award presentation (lib/achievements/present.ts) ----

const row = (badge_key, unlocked_at, scope_year = null, metadata = null) => ({ badge_key, scope_year, unlocked_at, metadata })
const v1 = (achievedOn, origin = 'badges') => ({ v: 1, achievedOn, evidence: {}, rule: 1, origin })
const recent = (rows, watermark) => queries.recentBadgesFrom(queries.dashboardAwards(rows), watermark)

test('recent badges: newest three recorded; retired, financial and unknown keys never appear', () => {
  const picked = recent([
    row('then_and_now', '2026-01-01T12:00:00Z'), row('moved_up', '2026-11-01T12:00:00Z'), row('merch_whale', '2026-12-03T12:00:00Z'),
    row('festival_debut', '2026-06-01T12:00:00Z'), row('the_crew', '2026-12-01T12:00:00Z'), row('not_a_real_badge', '2026-12-02T12:00:00Z'),
  ])
  assert.deepEqual(picked.map((b) => b.key), ['the_crew|', 'moved_up|', 'festival_debut|'])
})

// ---- B-20: recent badges are deterministic when timestamps are equal ----

test('B-20: equal recorded timestamps resolve by prestige, then identity; reversing the input changes nothing', () => {
  const stamp = '2026-12-01T12:00:00Z'
  const tied = ['then_and_now', 'moved_up', 'festival_debut', 'the_crew', 'artist_devotee'].map((key) => row(key, stamp))
  const forward = recent(tied).map((b) => b.key)
  assert.deepEqual(forward, ['artist_devotee|', 'festival_debut|', 'moved_up|'])
  assert.deepEqual(recent([...tied].reverse()).map((b) => b.key), forward)
  // A higher tier recorded at the same moment leads; a newer award leads everything.
  const tier = row('inseparable', stamp)
  assert.deepEqual(recent([...tied, tier]).map((b) => b.key), ['inseparable|', 'artist_devotee|', 'festival_debut|'])
  const mixed = [...tied, row('dynamic_duo', '2026-11-30T12:00:00Z'), row('first_show', '2026-12-02T08:00:00Z')]
  assert.deepEqual(recent(mixed).map((b) => b.key), ['first_show|', 'artist_devotee|', 'festival_debut|'])
  assert.deepEqual(recent([...mixed].reverse()).map((b) => b.key), ['first_show|', 'artist_devotee|', 'festival_debut|'])
})

test('B-20: the full timestamp orders badges that fall on the same Boston day', () => {
  const morning = row('then_and_now', '2026-12-01T15:00:00Z')
  const evening = row('moved_up', '2026-12-01T23:00:00Z')
  for (const input of [[morning, evening], [evening, morning]]) {
    const picked = recent(input)
    assert.deepEqual(picked.map((b) => b.key), ['moved_up|', 'then_and_now|'])
    assert.equal(picked[0].earnedAt, picked[1].earnedAt, 'same calendar date')
  }
})

test('B-20: tiers recorded together show only the highest; yearly editions separate by year', () => {
  const stamp = '2026-12-01T12:00:00.000+00:00'
  const rows = [
    row('yearly_warrior', stamp, 2026), row('secret_hidden', stamp), row('yearly_warrior', stamp, 2025),
    row('shows_5', stamp), row('first_show', stamp), row('shows_10', stamp),
  ]
  const forward = recent(rows)
  assert.deepEqual(forward.map((b) => b.key), ['shows_10|', 'yearly_warrior|2025', 'yearly_warrior|2026'])
  assert.deepEqual(recent([...rows].reverse()).map((b) => b.key), forward.map((b) => b.key))
  assert.deepEqual(forward.map((b) => b.name), ['Double Digits', 'Year Warrior (2025)', 'Year Warrior (2026)'])
  assert.ok(forward.every((b) => b.unlockedAt === stamp), 'the full timestamp is preserved')
  assert.ok(!forward.some((b) => b.key.startsWith('secret_')), 'a secret row without its projection is never listed')
})

test('Achieved date when recorded, otherwise Recorded; New only after the watermark and never for a backfill', () => {
  const rows = [
    row('then_and_now', '2026-12-03T05:00:00Z', null, v1('2026-12-03')),
    row('moved_up', '2026-12-02T05:00:00Z', null, v1('2026-12-01', 'backfill')),
    row('festival_debut', '2026-11-02T05:00:00Z'),
  ]
  const picked = recent(rows, { through: '2026-12-01T00:00:00Z' })
  assert.deepEqual(picked.map((b) => [b.key, b.achievedOn, !!b.isNew]), [
    ['then_and_now|', '2026-12-03', true], ['moved_up|', '2026-12-01', false], ['festival_debut|', null, false],
  ])
  assert.ok(!recent(rows, null).some((b) => b.isNew), 'no watermark row, nothing marked New')
  assert.ok(!recent(rows, { through: '2026-12-04T00:00:00Z' }).some((b) => b.isNew), 'everything acknowledged')
  assert.ok(recent(rows, { through: null })[0].isNew, 'a null watermark acknowledges nothing; history without metadata is never New')
  const superseded = recent([row('back_to_back', '2024-01-01T00:00:00Z', 2023)])
  assert.equal(superseded[0].artworkKey, 'back_to_back_v2', 'a superseded version uses its successor\'s medal')
})

test('an earned secret appears with its projection, a locked one never', () => {
  const rows = [row('secret_one', '2026-12-01T12:00:00Z'), row('secret_two', '2026-12-02T12:00:00Z')]
  const projection = [{ badge_key: 'secret_one', scope_year: null, unlocked_at: '2026-12-01T12:00:00Z', secret_kind: 'artist', secret_name: 'Example', secret_description: 'Saw them.', secret_image_url: null }]
  const picked = queries.recentBadgesFrom(queries.dashboardAwards(rows, projection))
  assert.deepEqual(picked.map((b) => [b.key, b.secret]), [['secret_one|', true]])
})

// ---- Reads ----

const USER = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-12-04T15:00:00Z')

/** A chainable stand-in for the Supabase client that records every call and resolves per table. */
function mockDb(respond) {
  const calls = []
  const from = (table) => {
    const call = { table, ops: [] }
    calls.push(call)
    const builder = new Proxy({}, {
      get(_, method) {
        if (method === 'then') return (resolve, reject) => Promise.resolve(respond(call)).then(resolve, reject)
        return (...args) => { call.ops.push([method, ...args]); return builder }
      },
    })
    return builder
  }
  return { db: { from, rpc: (name) => from(`rpc/${name}`) }, calls }
}
const has = (call, ...op) => call.ops.some((o) => JSON.stringify(o) === JSON.stringify(op))
const op = (call, name) => call.ops.find((o) => o[0] === name)

const planRow = (id, dateTime, status = 'going', extra = {}) => ({
  id, title: id, slug: id, date_time: dateTime, time_local: '20:00', venue: 'V', city: 'C', venue_place: null,
  ticket_url: 'javascript:alert(1)', ticket_provider: null, poster_url: null, show_artists: [], series: null, rsvps: [{ status }],
  show_ticket_status: [], show_ticket_private: [], ...extra,
})
const answer = (rows, times = []) => (call) => (call.table === 'show_schedule_items' ? { data: times, error: null } : { data: rows, error: null, count: rows.length })

test('plans: one read of the member\'s own Going and Maybe shows, reaching back far enough for one that has started', async () => {
  const rows = [1, 2, 3, 4, 5].map((n) => planRow('m' + n, `2026-12-1${n}T20:00:00Z`, 'maybe')).concat(planRow('g', '2026-12-28T01:00:00Z'))
  const { db, calls } = mockDb(answer(rows))
  const { plans, later } = await queries.fetchPlans(db, USER, NOW)
  assert.equal(calls.length, 1, 'no N+1, and no timetable read while nothing is near')
  const [call] = calls
  assert.equal(call.table, 'shows')
  assert.ok(has(call, 'eq', 'rsvps.user_id', USER), 'scoped to the session user')
  assert.ok(has(call, 'in', 'rsvps.status', ['going', 'maybe']))
  for (const relation of ['show_ticket_status', 'show_ticket_private']) assert.ok(has(call, 'eq', `${relation}.user_id`, USER), relation)
  assert.ok(has(call, 'or', 'date_time.gte.2026-11-20T15:00:00.000Z,lifecycle_status.eq.postponed'), 'a started show and a festival\'s first days are read too, and every show that waits for a date')
  assert.deepEqual(call.ops.filter((o) => o[0] === 'order').map((o) => o[1]), ['date_time', 'id'], 'ordered by instant, then id')
  assert.deepEqual(plans.map((plan) => plan.id), ['g', 'm1', 'm2', 'm3', 'm4', 'm5'], 'Going leads earlier Maybes; the others follow in time order')
  assert.equal(plans[0].days[0].ticketUrl, null, 'an unusable ticket link is dropped')
  assert.deepEqual(later, [])
})

test('plans: a show that has started stays, its published times are read, and one that is over is gone', async () => {
  const rows = [planRow('over', '2026-12-03T01:00:00Z'), planRow('on', '2026-12-04T13:00:00Z'), planRow('next', '2026-12-20T01:00:00Z')]
  const { db, calls } = mockDb(answer(rows, [{ show_id: 'on', kind: 'set', label: 'A', starts_at: '2026-12-04T13:00:00Z', ends_at: '2026-12-04T22:00:00Z' }]))
  const { plans } = await queries.fetchPlans(db, USER, NOW)
  assert.deepEqual(plans.map((plan) => plan.id), ['on', 'next'])
  assert.equal(plans[0].days[0].window.closesAt, '2026-12-05T00:00:00.000Z', 'the published end and its grace, not the default length')
  const times = calls.find((call) => call.table === 'show_schedule_items')
  assert.deepEqual(op(times, 'in')[2].includes('next'), false, 'only shows near now are asked about')
  // Without the published times the default length still applies: never an error, never a vanished show.
  const failing = mockDb((call) => (call.table === 'show_schedule_items' ? { data: null, error: { message: 'boom' } } : answer(rows)(call))).db
  assert.deepEqual((await queries.fetchPlans(failing, USER, NOW)).plans.map((plan) => plan.id), ['on', 'next'])
})

test('plans: a long calendar sends the first nine in full and the rest as dates', async () => {
  const rows = Array.from({ length: 14 }, (_, n) => planRow(`s${String(n).padStart(2, '0')}`, new Date(Date.UTC(2026, 11, 10 + n * 14)).toISOString()))
  const { plans, later } = await queries.fetchPlans(mockDb(answer(rows)).db, USER, NOW)
  assert.equal(plans.length, 9)
  assert.deepEqual(later.map((plan) => Object.keys(plan)), Array(5).fill(['startsAt', 'zone']))
  assert.deepEqual(await queries.fetchPlans(mockDb(answer([])).db, USER, NOW), { plans: [], later: [], artists: [], pending: [] }, 'nothing planned is a real empty result')
})

test('plans: a postponed or cancelled show is never one, and is told beside them while it is news (FT-0293)', async () => {
  const off = (id, dateTime, lifecycle_status) => planRow(id, dateTime, 'going', { lifecycle_status })
  const rows = [off('waiting', '2026-08-01T00:00:00Z', 'postponed'), off('gone', '2026-12-01T01:00:00Z', 'cancelled'), off('called-off', '2026-12-10T01:00:00Z', 'cancelled'), planRow('next', '2026-12-20T01:00:00Z')]
  const { plans, pending } = await queries.fetchPlans(mockDb(answer(rows)).db, USER, NOW)
  assert.deepEqual(plans.map((plan) => plan.id), ['next'], 'the earlier cancelled show does not lead Home')
  assert.deepEqual(pending.map(({ id, status, href }) => [id, status, href]), [['waiting', 'postponed', '/shows/waiting'], ['called-off', 'cancelled', '/shows/called-off']], 'a cancelled show whose day has passed is history')
  const only = await queries.fetchPlans(mockDb(answer(rows.slice(0, 1))).db, USER, NOW)
  assert.deepEqual([only.plans, only.pending.length], [[], 1])
})

test('the community\'s next shows: three events with the member\'s own answer, bounded, a festival counted once', async () => {
  const fest = { series: { id: 'f', slug: 'fest', name: 'Fest', type: 'festival', artwork_url: null } }
  const rows = [planRow('a', '2026-12-05T01:00:00Z', 'not_going'), planRow('f1', '2026-12-11T18:00:00Z', undefined, { ...fest, rsvps: [] }), planRow('f2', '2026-12-12T18:00:00Z', undefined, { ...fest, rsvps: [] }),
    planRow('b', '2026-12-20T01:00:00Z', undefined, { rsvps: [] }), planRow('c', '2026-12-21T01:00:00Z', undefined, { rsvps: [] })]
  const { db, calls } = mockDb(answer(rows))
  const plans = await queries.fetchCommunityPlans(db, USER, NOW)
  assert.deepEqual(plans.map((plan) => [plan.title, plan.days.length, plan.days[0].status]), [['a', 1, 'not_going'], ['Fest', 2, null], ['b', 1, null]])
  assert.equal(calls.length, 1)
  assert.ok(has(calls[0], 'gte', 'date_time', NOW.toISOString()), 'upcoming only')
  assert.ok(op(calls[0], 'limit')[1] <= 12)
  assert.ok(has(calls[0], 'eq', 'rsvps.user_id', USER), 'nobody else\'s answer')
  // It is read only for a member with no plans, once the plans are known.
  assert.match(readFileSync(new URL('../../app/page.tsx', import.meta.url), 'utf8'), /const community = plans\.then\(\(read\) => \(read\.ok && read\.value\.plans\.length === 0 \? /)
})

test('a failed read is reported as a failure, never as an empty result', async () => {
  const failing = mockDb(() => ({ data: null, error: { message: 'boom' } })).db
  await assert.rejects(queries.fetchPlans(failing, USER, NOW), /Could not load/)
  const quiet = console.error
  console.error = () => {}
  try {
    assert.deepEqual(await queries.settle('plans', queries.fetchPlans(failing, USER, NOW)), { ok: false })
  } finally {
    console.error = quiet
  }
  assert.deepEqual(await queries.settle('x', Promise.resolve(0)), { ok: true, value: 0 })
})

test('attendance: own past Going shows; unique artists are case-insensitive; years use the show time zone', async () => {
  const entries = [
    { show_id: 'one', slot: 0, artist_id: null, billed_name: 'Aurora ', billing: 'Headliner' },
    { show_id: 'one', slot: 1, artist_id: null, billed_name: 'Bex', billing: 'Support' },
    { show_id: 'two', slot: 0, artist_id: null, billed_name: 'aurora', billing: 'Headliner' },
    { show_id: 'ahead', slot: 0, artist_id: null, billed_name: 'Not seen yet', billing: 'Headliner' },
  ]
  const rows = [
    ['one', '2026-06-01T02:00:00Z'], ['two', '2026-01-01T03:00:00Z'], ['three', '2025-08-01T02:00:00Z'],
    ['ahead', new Date(NOW.getTime() + 60_000).toISOString()],
  ].map(([id, date_time]) => ({ id, date_time, lineup: entries.filter((entry) => entry.show_id === id) }))
  const { db, calls } = mockDb((call) => (call.table === 'shows' ? { data: rows, error: null, count: rows.length } : { data: [], error: null, count: 0 }))
  const stats = await queries.fetchAttendance(db, USER, NOW)
  const [call] = calls
  assert.equal(call.table, 'shows')
  assert.ok(has(call, 'eq', 'mine.user_id', USER) && has(call, 'eq', 'mine.status', 'going'))
  for (const own of calls.slice(1)) assert.ok(has(own, 'eq', 'user_id', USER), `${own.table}: the member's own rows`)
  // The read holds the shows ahead as well (the goals count toward them); only shows already past are counted here.
  assert.equal(stats.year, 2026)
  // 2026-01-01T03:00Z is still Dec 31, 2025 in Boston, so it is not this year.
  // V2.1 Task 6: the set figures come with the show and artist figures; this fixture has no back-to-back, labelled or festival sets.
  assert.deepEqual(stats.thisYear, { pastShows: 1, uniqueArtists: 2, sets: 2, b2bSets: 0, specialtySets: 0, repeatSets: 0, festivalDays: 0 })
  assert.deepEqual(stats.allTime, { pastShows: 3, uniqueArtists: 2, sets: 3, b2bSets: 0, specialtySets: 0, repeatSets: 0, festivalDays: 0 })
})

test('attendance and badges refuse to truncate silently', async () => {
  const over = mockDb(() => ({ data: [{ id: 'one', date_time: '2026-01-02T12:00:00Z' }], error: null, count: 1001 })).db
  await assert.rejects(queries.fetchAttendance(over, USER, NOW), /changed while loading/)
  const badges = mockDb(() => ({ data: [], error: null, count: 1001 })).db
  await assert.rejects(queries.fetchEarnedBadges(badges, USER), /row cap/)
})

test('badges: own rows only; counts exclude retired, financial, unknown and hidden secret rows', async () => {
  const rows = [
    row('secret_hidden', '2026-12-01T12:00:00Z'),
    row('first_show', '2026-11-20T12:00:00Z', null, v1('2026-11-19')),
    row('then_and_now', '2025-05-01T12:00:00Z'),
    row('not_a_real_badge', '2026-12-02T12:00:00Z'),
    row('merch_big_spender', '2026-12-02T12:00:00Z'),
    row('first_concert', '2026-12-02T12:00:00Z'),
  ]
  const { db, calls } = mockDb(() => ({ data: rows, error: null, count: rows.length }))
  const earned = await queries.fetchEarnedBadges(db, USER)
  assert.equal(calls[0].table, 'user_badges')
  assert.ok(has(calls[0], 'eq', 'user_id', USER))
  assert.deepEqual(op(calls[0], 'select'), ['select', 'badge_key, scope_year, unlocked_at, metadata', { count: 'exact' }])
  const awards = queries.dashboardAwards(earned)
  assert.deepEqual(queries.countBadges(awards, NOW), { allTime: 2, thisYear: 1 })
  assert.deepEqual(queries.recentBadgesFrom(awards).map((b) => b.earnedAt), ['2026-11-20', '2025-05-01'])
})

test('B-17 and M12-D8: the year figure counts awards by achievement year, never the recorded date', () => {
  const rows = [
    row('first_show', '2026-03-01T12:00:00Z', null, v1('2026-02-28')),
    row('yearly_warrior', '2026-12-01T12:00:00Z', 2024), // old year, evaluated this year
    row('yearly_warrior', '2025-12-31T12:00:00Z', 2026), // the edition year decides
    row('yearly_warrior', '2026-01-01T03:00:00Z', 2025),
    row('then_and_now', '2026-06-01T12:00:00Z'), // historical: no achievement date, not counted this year
    row('moved_up', '2027-01-01T03:00:00Z', null, v1('2026-12-31')), // Dec 31 in Boston
  ]
  assert.deepEqual(queries.countBadges(queries.dashboardAwards(rows), NOW), { allTime: 6, thisYear: 3 })
  const source = readFileSync(new URL('../../components/home/HomeYear.tsx', import.meta.url), 'utf8')
  assert.match(source, /Badges count by the year they were achieved/)
})

test('Home\'s year figure counts the highest tier of each track, as the Recap and the year drawer do; all time counts every one', () => {
  const awards = queries.dashboardAwards([
    row('shows_5', '2026-02-01T12:00:00Z', null, v1('2026-01-31')),
    row('shows_10', '2026-06-01T12:00:00Z', null, v1('2026-05-31')),
    row('then_and_now', '2026-01-05T12:00:00Z', null, v1('2026-01-04')),
  ])
  assert.deepEqual(queries.countBadges(awards, NOW), { allTime: 3, thisYear: 2 })
})

test('B-18: the page is in reading order in the markup, with no reordering in the styles and no positive tab order', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  assert.doesNotMatch(read('../../components/home/home.css'), /grid-template-areas|grid-area:|reading-flow|(?:row|column)-reverse/)
  const home = read('../../components/home/HomeDashboard.tsx')
  const at = ['<Review ', '<Plans ', '<HomeInstallInvitation', '<Year ', 'home-music', '<Foot '].map((part) => home.indexOf(part))
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'review, plans, installation, the year, music, then the foot')
  assert.ok(!at.includes(-1))
  for (const name of ['HomeDashboard', 'LeadShow', 'AlsoComingUp', 'CommunityShows', 'HomeYear']) {
    assert.doesNotMatch(read(`../../components/home/${name}.tsx`), /tabIndex=\{?["']?[1-9]/, name)
  }
})

test('releases: six newest from the community catalog inside the Music page window', async () => {
  const { db, calls } = mockDb(() => ({ data: [], error: null }))
  await queries.fetchRecentReleases(db, NOW)
  const [call] = calls
  assert.equal(call.table, 'releases')
  assert.deepEqual(op(call, 'limit'), ['limit', 6])
  assert.deepEqual(op(call, 'gte'), ['gte', 'release_date', '2026-09-04'])
  assert.ok(has(call, 'order', 'release_date', { ascending: false }))
})

const release = (id, artist, date, credits) => ({ id, artist_id: artist, spotify_id: id, name: id, release_type: 'single', release_date: date, artists: credits ?? [], image_url: null })
const releaseDb = (newest, theirs) => mockDb((call) => (call.table === 'releases'
  ? { data: call.ops.some((o) => o[0] === 'in' && o[1] === 'artist_id') ? theirs : newest, error: null } : { data: [], error: null }))
const planned = (artistId, startsAt, zone = null) => ({ artistId, href: `/shows/${artistId}`, startsAt, zone })

test('releases: the artists on the member\'s plans come first, in the order of their shows, and each names its show', async () => {
  const newest = [1, 2, 3, 4, 5, 6].map((n) => release(`n${n}`, `x${n}`, `2026-11-2${n}`))
  const { db, calls } = releaseDb(newest, [release('old', 'b', '2026-10-01'), release('new', 'a', '2026-11-28')])
  // 01:00Z on January 17 is the evening of the 16th in Boston.
  const shown = await queries.fetchHomeReleases(db, NOW, Promise.resolve([planned('b', '2026-12-20T01:00:00Z'), planned('a', '2027-01-17T01:00:00Z')]))
  assert.deepEqual(shown.map((r) => [r.id, r.show?.label ?? null]), [
    ['old', 'Your Dec 19 show'], ['new', 'Your Jan 16 show'], ['n6', null], ['n5', null], ['n4', null], ['n3', null],
  ])
  assert.equal(shown[0].show.href, '/shows/b')
  const reads = calls.filter((call) => call.table === 'releases')
  assert.equal(reads.length, 2)
  for (const call of reads) assert.deepEqual(op(call, 'gte'), ['gte', 'release_date', '2026-09-04'], 'the same window for both')
})

test('releases: one row once, no plans no second read, and a failed second read keeps the newest', async () => {
  const both = release('n1', 'a', '2026-11-28')
  const shown = await queries.fetchHomeReleases(releaseDb([both], [both]).db, NOW, Promise.resolve([planned('a', '2026-12-20T01:00:00Z')]))
  assert.deepEqual(shown.map((r) => [r.id, r.show.label]), [['n1', 'Your Dec 19 show']])
  const none = releaseDb([both], [])
  assert.deepEqual((await queries.fetchHomeReleases(none.db, NOW, Promise.resolve([]))).map((r) => r.show), [undefined])
  assert.equal(none.calls.filter((call) => call.table === 'releases').length, 1)
  const failing = mockDb((call) => (call.table === 'releases' && op(call, 'in') ? { data: null, error: { message: 'boom' } } : { data: call.table === 'releases' ? [both] : [], error: null }))
  assert.equal((await queries.fetchHomeReleases(failing.db, NOW, Promise.resolve([planned('a', '2026-12-20T01:00:00Z')])))[0].show.label, 'Your Dec 19 show')
})

test('the account read is scoped to the session user, and answers the greeting and the badge watermark at once', async () => {
  const through = '2026-12-01T00:00:00Z'
  const { db, calls } = mockDb(() => ({ data: { display_name: '  Sample ', avatar_url: 'https://example.com/a.png', preferences: { badges_acknowledged_through: through } }, error: null }))
  const own = readOwnAccount(db, USER)
  assert.deepEqual(await queries.fetchProfile(own), { displayName: 'Sample', avatarUrl: 'https://example.com/a.png' })
  assert.deepEqual(await queries.fetchBadgeWatermark(own), { through })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].table, 'profiles')
  assert.ok(has(calls[0], 'eq', 'id', USER))
  const bare = readOwnAccount(mockDb(() => ({ data: { display_name: ' ', avatar_url: '', preferences: null }, error: null })).db, USER)
  assert.deepEqual(await queries.fetchProfile(bare), { displayName: null, avatarUrl: null })
  assert.deepEqual(await queries.fetchBadgeWatermark(bare), { through: null })
  const failed = readOwnAccount(mockDb(() => ({ data: null, error: { message: 'boom' } })).db, USER)
  await assert.rejects(queries.fetchProfile(failed), /boom/)
  assert.equal(await queries.fetchBadgeWatermark(failed), null, 'a failed read marks nothing New')
})

test('Home reads use the member session only and ship no synthetic data', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const sources = [read('../../app/page.tsx'), read('../../lib/dashboard/queries.ts'), read('../../lib/achievements/catalogue.ts'), read('../../lib/achievements/present.ts')]
  for (const source of sources) {
    assert.doesNotMatch(source, /supabase\/admin|lib\/db|SUPABASE_SECRET|synthetic/i)
  }
  assert.match(sources[0], /getAuthenticatedUser/)
  assert.throws(() => readFileSync(new URL('../lib/dashboard/synthetic.ts', import.meta.url)), /ENOENT/)
})

test('the member\'s history stays one tap away on a phone, and the old shortcut row is gone', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const year = read('../../components/home/HomeYear.tsx')
  for (const href of ['/profile', '/profile/badges', '/profile/recap', '/profile/goals']) assert.ok(year.includes(`'${href}'`) || year.includes(`"${href}"`), href)
  assert.throws(() => read('../../components/home/HomeShortcuts.tsx'), /ENOENT/)
})

test('the new member\'s welcome uses the first name only', () => {
  assert.equal(firstName('Alex Morgan'), 'Alex')
  assert.equal(firstName('  Sam   Lee Jr '), 'Sam')
  assert.equal(firstName('Prince'), 'Prince')
  assert.equal(firstName('   '), null)
  assert.equal(firstName(null), null)
})
