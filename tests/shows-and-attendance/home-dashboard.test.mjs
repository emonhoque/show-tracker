// Home dashboard (Phase 3): selection rules, calendar-day countdown, and the session-scoped,
// bounded, failure-honest reads behind it (run against a recording mock client).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const { selectUpcomingShows } = await import('../../lib/dashboard/selection.ts')
const { calendarDaysUntil, countdownFor, firstName, formatClock, validTicketUrl } = await import('../../lib/dashboard/format.ts')
const queries = await import('../../lib/dashboard/queries.ts')

// `startsAt` defaults to the stored instant that agrees with the date and time (December: UTC-5).
const show = (id, date, status, time = '20:00', startsAt = `${date}T${time}:00-05:00`) =>
  ({ id, title: id, startsAt, date, time, venue: 'V', city: 'C', status, artworkUrl: null, ticketUrl: null })
const today = '2026-12-04'

test('featured show is the earliest Going, even when an earlier Maybe exists', () => {
  const { featured, comingUp } = selectUpcomingShows(
    [show('later-going', '2026-12-20', 'going'), show('earlier-maybe', '2026-12-08', 'maybe'), show('going-2', '2026-12-30', 'going')],
    today,
  )
  assert.equal(featured.id, 'later-going')
  assert.deepEqual(comingUp.map((s) => s.id), ['earlier-maybe', 'going-2'])
})

test('featured falls back to the earliest Maybe, then to nothing', () => {
  const maybes = selectUpcomingShows([show('b', '2026-12-20', 'maybe'), show('a', '2026-12-09', 'maybe')], today)
  assert.equal(maybes.featured.id, 'a')
  assert.deepEqual(maybes.comingUp.map((s) => s.id), ['b'])
  const none = selectUpcomingShows([show('past', '2026-12-03', 'going')], today)
  assert.equal(none.featured, null)
  assert.deepEqual(none.comingUp, [])
})

test('a show today is upcoming; Coming up is capped at four and ordered by date then time', () => {
  const shows = [
    show('s5', '2026-12-09', 'going'), show('s2', '2026-12-05', 'maybe', '21:00'), show('s1', '2026-12-05', 'maybe', '18:00'),
    show('today', '2026-12-04', 'going'), show('s3', '2026-12-06', 'going'), show('s4', '2026-12-07', 'going'), show('s6', '2026-12-10', 'going'),
  ]
  const { featured, comingUp } = selectUpcomingShows(shows, today)
  assert.equal(featured.id, 'today')
  assert.deepEqual(comingUp.map((s) => s.id), ['s1', 's2', 's3', 's4'])
})

test('countdown is whole calendar days: Today on the date, Tomorrow, then a day count', () => {
  assert.equal(calendarDaysUntil('2026-12-04', today), 0)
  assert.deepEqual(countdownFor('2026-12-04', today), { headline: 'Today', unit: null })
  assert.deepEqual(countdownFor('2026-12-05', today), { headline: 'Tomorrow', unit: null })
  assert.deepEqual(countdownFor('2026-12-20', today), { headline: '16', unit: 'days to go' })
  // Month, year and daylight-saving boundaries do not shift the count.
  assert.equal(calendarDaysUntil('2027-01-01', today), 28)
  assert.equal(calendarDaysUntil('2027-03-15', '2027-03-01'), 14)
})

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

// ---- B-19: chronology is the stored instant, never the displayed time ----

test('B-19: a stored display time that disagrees with the instant cannot reverse two shows', () => {
  // Same Boston day. `early` starts at 6 PM but was stored with time_local 21:00; `late` starts at 8 PM
  // with time_local 20:00. Sorting by (date, time_local) put `late` first; the instant puts `early` first.
  const early = show('early', '2026-12-09', 'going', '21:00', '2026-12-09T23:00:00Z')
  const late = show('late', '2026-12-09', 'going', '20:00', '2026-12-10T01:00:00Z')
  for (const input of [[early, late], [late, early]]) {
    const { featured, comingUp } = selectUpcomingShows(input, today)
    assert.equal(featured.id, 'early', 'the earliest upcoming Going show is featured')
    assert.deepEqual(comingUp.map((s) => s.id), ['late'])
  }
})

test('B-19: Maybe features only without a Going show; Coming up excludes the featured show and holds four', () => {
  // Display times are deliberately in reverse chronological order.
  const shows = [1, 2, 3, 4, 5, 6].map((n) => show('m' + n, '2026-12-12', 'maybe', `0${7 - n}:00`, `2026-12-12T1${n}:00:00Z`))
  const maybeOnly = selectUpcomingShows(shows, today)
  assert.equal(maybeOnly.featured.id, 'm1')
  assert.deepEqual(maybeOnly.comingUp.map((s) => s.id), ['m2', 'm3', 'm4', 'm5'])
  const going = show('g', '2026-12-30', 'going', '09:00', '2026-12-30T14:00:00Z')
  const withGoing = selectUpcomingShows([...shows, going], today)
  assert.equal(withGoing.featured.id, 'g', 'a later Going show still beats earlier Maybes')
  assert.deepEqual(withGoing.comingUp.map((s) => s.id), ['m1', 'm2', 'm3', 'm4'])
  assert.ok(!withGoing.comingUp.some((s) => s.id === 'g'))
})

test('B-19: equal start instants order by id, whatever the arrival order', () => {
  const same = '2026-12-09T01:00:00Z'
  const a = show('a', '2026-12-08', 'going', '20:00', same)
  const b = show('b', '2026-12-08', 'maybe', '20:00', same)
  const c = show('c', '2026-12-08', 'maybe', '20:00', '2026-12-09T01:00:00+00:00') // same instant, different text
  for (const input of [[a, b, c], [c, b, a], [b, a, c]]) {
    const { featured, comingUp } = selectUpcomingShows(input, today)
    assert.equal(featured.id, 'a')
    assert.deepEqual(comingUp.map((s) => s.id), ['b', 'c'])
  }
})

test('B-19: the repeated hour when daylight saving ends keeps the real order', () => {
  // 2026-11-01 01:30 happens twice in Boston: 05:30Z (EDT) and 06:30Z (EST). Date and time_local are
  // identical, so only the instant separates them; the later one has the smaller id on purpose.
  const first = show('b-first', '2026-11-01', 'maybe', '01:30', '2026-11-01T05:30:00Z')
  const repeat = show('a-repeat', '2026-11-01', 'maybe', '01:30', '2026-11-01T06:30:00Z')
  const after = show('c-after', '2026-11-01', 'maybe', '02:00', '2026-11-01T07:00:00Z')
  for (const input of [[first, repeat, after], [after, repeat, first]]) {
    const { featured, comingUp } = selectUpcomingShows(input, '2026-10-31')
    assert.equal(featured.id, 'b-first')
    assert.deepEqual(comingUp.map((s) => s.id), ['a-repeat', 'c-after'])
  }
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

const planRow = (id, dateTime, status = 'going') => ({
  id, title: id, date_time: dateTime, time_local: '20:00', venue: 'V', city: 'C',
  ticket_url: 'javascript:alert(1)', poster_url: null, rsvps: [{ status }],
})

test('plans: every read is the signed-in member, upcoming only, and bounded', async () => {
  const maybes = [1, 2, 3, 4, 5].map((n) => planRow('m' + n, '2026-12-1' + n + 'T20:00:00Z', 'maybe'))
  const { db, calls } = mockDb((call) => ({
    data: has(call, 'limit', 1) ? [planRow('g', '2026-12-28T01:00:00Z')] : maybes, error: null,
  }))
  const { featured, comingUp } = await queries.fetchPlans(db, USER, NOW)
  assert.equal(calls.length, 2, 'no N+1: two reads')
  for (const call of calls) {
    assert.equal(call.table, 'shows')
    assert.ok(has(call, 'eq', 'rsvps.user_id', USER), 'scoped to the session user')
    assert.ok(has(call, 'gte', 'date_time', NOW.toISOString()), 'upcoming boundary is now')
    assert.ok(op(call, 'limit')[1] <= 5)
  }
  // Going beats earlier Maybes; the four earliest others follow; 01:00Z on the 28th is the 27th in Boston.
  assert.equal(featured.id, 'g')
  assert.equal(featured.date, '2026-12-27')
  assert.equal(featured.ticketUrl, null, 'an unusable ticket link is dropped')
  assert.deepEqual(comingUp.map((s) => s.id), ['m1', 'm2', 'm3', 'm4'])
})

test('B-19: plans keep the database order (date_time, id) even when time_local disagrees', async () => {
  // The database returned these in chronological order; time_local text is in the opposite order.
  const rows = [
    { ...planRow('earlier', '2026-12-09T23:00:00Z'), time_local: '21:00' },
    { ...planRow('later', '2026-12-10T01:00:00Z'), time_local: '20:00' },
  ]
  const { db } = mockDb((call) => ({ data: has(call, 'limit', 1) ? [rows[0]] : rows, error: null }))
  const { featured, comingUp } = await queries.fetchPlans(db, USER, NOW)
  assert.equal(featured.id, 'earlier')
  assert.equal(featured.time, '21:00', 'the stored local time is still what is displayed')
  assert.deepEqual(comingUp.map((s) => s.id), ['later'])
  const recorder = mockDb(() => ({ data: [], error: null }))
  await queries.fetchPlans(recorder.db, USER, NOW)
  for (const call of recorder.calls) {
    assert.deepEqual(call.ops.filter((o) => o[0] === 'order').map((o) => o[1]), ['date_time', 'id'], 'ordered by instant, then id')
  }
})

test('plans: only Maybe shows features the earliest Maybe; nothing planned is a real empty result', async () => {
  const { db } = mockDb((call) => ({ data: has(call, 'limit', 1) ? [] : [planRow('b', '2026-12-09T20:00:00Z', 'maybe'), planRow('a', '2026-12-06T20:00:00Z', 'maybe')], error: null }))
  const maybeOnly = await queries.fetchPlans(db, USER, NOW)
  assert.equal(maybeOnly.featured.id, 'a')
  assert.equal(maybeOnly.featured.status, 'maybe')
  const none = await queries.fetchPlans(mockDb(() => ({ data: [], error: null })).db, USER, NOW)
  assert.deepEqual(none, { featured: null, comingUp: [] })
})

test('a failed read is reported as a failure, never as an empty result', async () => {
  const failing = mockDb(() => ({ data: null, error: { message: 'boom' } })).db
  await assert.rejects(queries.fetchPlans(failing, USER, NOW), /boom/)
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
  const rows = [
    { id: 'one', date_time: '2026-06-01T02:00:00Z' },
    { id: 'two', date_time: '2026-01-01T03:00:00Z' },
    { id: 'three', date_time: '2025-08-01T02:00:00Z' },
  ]
  const lineup = [
    { show_id: 'one', slot: 0, artist_id: null, billed_name: 'Aurora ', billing: 'Headliner' },
    { show_id: 'one', slot: 1, artist_id: null, billed_name: 'Bex', billing: 'Support' },
    { show_id: 'two', slot: 0, artist_id: null, billed_name: 'aurora', billing: 'Headliner' },
  ]
  const { db, calls } = mockDb((call) => (call.table.startsWith('rpc/')
    ? { data: [], error: null, count: 0 }
    : { data: call.table === 'shows' ? rows : lineup, error: null, count: 3 }))
  const stats = await queries.fetchAttendance(db, USER, NOW)
  const [call] = calls
  assert.ok(has(call, 'eq', 'rsvps.user_id', USER) && has(call, 'eq', 'rsvps.status', 'going'))
  assert.ok(has(call, 'lt', 'date_time', NOW.toISOString()), 'only shows already past')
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
  const source = readFileSync(new URL('../../components/home/ActivityStats.tsx', import.meta.url), 'utf8')
  assert.match(source, /Badges earned/)
  assert.match(source, /Badges count by the year they were achieved/)
  assert.doesNotMatch(source, /Badges unlocked'/)
})

test('B-18: the grid follows the visual order where supported, from one DOM, with no focus scripting', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const css = read('../../components/home/home.css')
  assert.match(css, /\.home-grid \{[^}]*reading-flow: grid-order;/)
  for (const source of ['HomeDashboard', 'HomeShortcuts', 'FeaturedShow', 'ComingUp', 'RecentBadges'].map((name) => read(`../../components/home/${name}.tsx`))) {
    assert.doesNotMatch(source, /tabIndex=\{?["']?[1-9]|\.focus\(/, 'no positive tabindex and no scripted focus')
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

test('profile read is scoped to the session user', async () => {
  const { db, calls } = mockDb(() => ({ data: { display_name: '  Sample ', avatar_url: 'https://example.com/a.png' }, error: null }))
  assert.deepEqual(await queries.fetchProfile(db, USER), { displayName: 'Sample', avatarUrl: 'https://example.com/a.png' })
  assert.ok(has(calls[0], 'eq', 'id', USER))
  assert.deepEqual(op(calls[0], 'select'), ['select', 'display_name, avatar_url'])
  const bare = mockDb(() => ({ data: { display_name: ' ', avatar_url: '' }, error: null })).db
  assert.deepEqual(await queries.fetchProfile(bare, USER), { displayName: null, avatarUrl: null })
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

test('mobile shortcuts point at existing Profile sections and never repeat Shows or Music (Draft 3)', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const hrefs = (source) => [...source.matchAll(/href: '([^']+)'/g)].map((match) => match[1])
  const shortcuts = hrefs(read('../../components/home/HomeShortcuts.tsx'))
  const tabs = hrefs(read('../../components/ProfileTabs.tsx'))
  assert.deepEqual(shortcuts, ['/profile', '/profile/badges', '/profile/recap'])
  for (const href of shortcuts) assert.ok(tabs.includes(href), `${href} is a Profile tab destination`)
  assert.doesNotMatch(read('../../components/home/HomeShortcuts.tsx'), /href: '\/(shows|music)'/)
  // Shortcuts are mobile-only: hidden from the 1024px desktop navigation breakpoint.
  assert.match(read('../../components/home/home.css'), /@media \(min-width: 1024px\) \{\s*\.home-shortcuts \{ display: none; \}/)
})

test('the greeting uses the first name only', () => {
  assert.equal(firstName('Alex Morgan'), 'Alex')
  assert.equal(firstName('  Sam   Lee Jr '), 'Sam')
  assert.equal(firstName('Prince'), 'Prince')
  assert.equal(firstName('   '), null)
  assert.equal(firstName(null), null)
})
