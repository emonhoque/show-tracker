// Home dashboard (Phase 3): selection rules, calendar-day countdown, and the session-scoped,
// bounded, failure-honest reads behind it (run against a recording mock client).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import './helpers/load-app-typescript.mjs'

const { selectUpcomingShows, selectRecentBadges } = await import('../lib/dashboard/selection.ts')
const { calendarDaysUntil, countdownFor, firstName, formatClock, validTicketUrl } = await import('../lib/dashboard/format.ts')
const queries = await import('../lib/dashboard/queries.ts')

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

const badge = (key, unlockedAt) => ({ key, name: key, category: 'attendance', unlockedAt, earnedAt: unlockedAt.slice(0, 10), imageUrl: null })

test('recent badges: newest three unlocked, nothing without a valid timestamp', () => {
  const picked = selectRecentBadges([
    badge('a', '2026-01-01T12:00:00Z'), badge('b', '2026-11-01T12:00:00Z'), badge('c', ''),
    badge('d', '2026-06-01T12:00:00Z'), badge('e', '2026-12-01T12:00:00Z'),
  ])
  assert.deepEqual(picked.map((b) => b.key), ['e', 'b', 'd'])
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

test('B-20: equal unlock timestamps resolve by badge identity; reversing the input changes nothing', () => {
  const stamp = '2026-12-01T12:00:00Z'
  const tied = ['k5', 'k3', 'k1', 'k4', 'k2'].map((key) => badge(key, stamp))
  const forward = selectRecentBadges(tied).map((b) => b.key)
  assert.deepEqual(forward, ['k1', 'k2', 'k3'])
  assert.deepEqual(selectRecentBadges([...tied].reverse()).map((b) => b.key), forward)
  // A newer badge still leads; the tie only decides the remaining places.
  const mixed = [...tied, badge('older', '2026-11-30T12:00:00Z'), badge('newest', '2026-12-02T08:00:00Z')]
  assert.deepEqual(selectRecentBadges(mixed).map((b) => b.key), ['newest', 'k1', 'k2'])
  assert.deepEqual(selectRecentBadges([...mixed].reverse()).map((b) => b.key), ['newest', 'k1', 'k2'])
})

test('B-20: the full timestamp orders badges that fall on the same Boston day', () => {
  const morning = badge('morning', '2026-12-01T15:00:00Z')
  const evening = badge('evening', '2026-12-01T23:00:00Z')
  assert.equal(morning.earnedAt, evening.earnedAt, 'same calendar date')
  for (const input of [[morning, evening], [evening, morning]]) {
    assert.deepEqual(selectRecentBadges(input).map((b) => b.key), ['evening', 'morning'])
  }
})

test('B-20: recentBadgesFrom keeps secret filtering and breaks ties by badge key and scope year', () => {
  const stamp = '2026-12-01T12:00:00.000+00:00'
  const rows = [
    { badge_key: 'yearly_warrior', scope_year: 2026, unlocked_at: stamp },
    { badge_key: 'secret_hidden', scope_year: null, unlocked_at: stamp },
    { badge_key: 'yearly_warrior', scope_year: 2025, unlocked_at: stamp },
    { badge_key: 'shows_5', scope_year: null, unlocked_at: stamp },
    { badge_key: 'first_show', scope_year: null, unlocked_at: stamp },
    { badge_key: 'shows_10', scope_year: null, unlocked_at: stamp },
  ]
  const forward = queries.recentBadgesFrom(rows)
  assert.deepEqual(forward.map((b) => b.key), ['first_show|', 'shows_10|', 'shows_5|'])
  assert.deepEqual(queries.recentBadgesFrom([...rows].reverse()).map((b) => b.key), forward.map((b) => b.key))
  // Year-scoped rows of one badge separate by scope year (older year first for equal timestamps).
  const scoped = rows.filter((row) => row.badge_key === 'yearly_warrior')
  assert.deepEqual(queries.recentBadgesFrom(scoped).map((b) => b.key), ['yearly_warrior|2025', 'yearly_warrior|2026'])
  assert.ok(forward.every((b) => b.unlockedAt === stamp), 'the full timestamp is preserved')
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
  assert.deepEqual(stats.thisYear, { pastShows: 1, uniqueArtists: 2 })
  assert.deepEqual(stats.allTime, { pastShows: 3, uniqueArtists: 2 })
})

test('attendance and badges refuse to truncate silently', async () => {
  const over = mockDb(() => ({ data: [{ id: 'one', date_time: '2026-01-02T12:00:00Z' }], error: null, count: 1001 })).db
  await assert.rejects(queries.fetchAttendance(over, USER, NOW), /changed while loading/)
  const badges = mockDb(() => ({ data: [], error: null, count: 1001 })).db
  await assert.rejects(queries.fetchEarnedBadges(badges, USER), /row cap/)
})

test('badges: own rows only; counts by unlock year; recent list names only public badges', async () => {
  const rows = [
    { badge_key: 'secret_hidden', scope_year: null, unlocked_at: '2026-12-01T12:00:00Z' },
    { badge_key: 'first_show', scope_year: null, unlocked_at: '2026-11-20T12:00:00Z' },
    { badge_key: 'shows_10', scope_year: null, unlocked_at: '2025-05-01T12:00:00Z' },
    { badge_key: 'not_a_real_badge', scope_year: null, unlocked_at: '2026-12-02T12:00:00Z' },
  ]
  const { db, calls } = mockDb(() => ({ data: rows, error: null, count: 4 }))
  const earned = await queries.fetchEarnedBadges(db, USER)
  assert.equal(calls[0].table, 'user_badges')
  assert.ok(has(calls[0], 'eq', 'user_id', USER))
  assert.deepEqual(queries.countBadges(earned, NOW), { allTime: 4, thisYear: 3 })
  const recent = queries.recentBadgesFrom(earned)
  assert.deepEqual(recent.map((b) => b.earnedAt), ['2026-11-20', '2025-05-01'])
  assert.ok(recent.every((b) => b.name && b.category), 'secret and unknown keys are not listed')
})

test('B-17: badges unlocked count by unlock date, lifetime and year-scoped records alike', () => {
  const rows = [
    { badge_key: 'first_show', scope_year: null, unlocked_at: '2026-03-01T12:00:00Z' },
    { badge_key: 'yearly_warrior', scope_year: 2024, unlocked_at: '2026-12-01T12:00:00Z' }, // old year, evaluated this year
    { badge_key: 'yearly_warrior', scope_year: 2026, unlocked_at: '2025-12-31T12:00:00Z' }, // scope_year is not the basis
    { badge_key: 'yearly_warrior', scope_year: 2025, unlocked_at: '2026-01-01T03:00:00Z' }, // still Dec 31, 2025 in Boston
    { badge_key: 'secret_hidden', scope_year: null, unlocked_at: '2026-06-01T12:00:00Z' },
  ]
  assert.deepEqual(queries.countBadges(rows, NOW), { allTime: 5, thisYear: 3 })
  const source = readFileSync(new URL('../components/home/ActivityStats.tsx', import.meta.url), 'utf8')
  assert.match(source, /Badges unlocked/)
  assert.doesNotMatch(source, /Badges earned/)
})

test('B-18: the grid follows the visual order where supported, from one DOM, with no focus scripting', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const css = read('../components/home/home.css')
  assert.match(css, /\.home-grid \{[^}]*reading-flow: grid-order;/)
  for (const source of ['HomeDashboard', 'HomeShortcuts', 'HomeHeader', 'FeaturedShow', 'ComingUp', 'RecentBadges'].map((name) => read(`../components/home/${name}.tsx`))) {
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
  const sources = [read('../app/page.tsx'), read('../lib/dashboard/queries.ts'), read('../lib/badge-definitions.ts')]
  for (const source of sources) {
    assert.doesNotMatch(source, /supabase\/admin|lib\/db|SUPABASE_SECRET|synthetic/i)
  }
  assert.match(sources[0], /getAuthenticatedUser/)
  assert.throws(() => readFileSync(new URL('../lib/dashboard/synthetic.ts', import.meta.url)), /ENOENT/)
})

test('mobile shortcuts point at existing Profile sections and never repeat Shows or Music (Draft 3)', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const hrefs = (source) => [...source.matchAll(/href: '([^']+)'/g)].map((match) => match[1])
  const shortcuts = hrefs(read('../components/home/HomeShortcuts.tsx'))
  const tabs = hrefs(read('../components/ProfileTabs.tsx'))
  assert.deepEqual(shortcuts, ['/my-profile', '/my-profile/badges', '/my-profile/recap'])
  for (const href of shortcuts) assert.ok(tabs.includes(href), `${href} is a Profile tab destination`)
  assert.doesNotMatch(read('../components/home/HomeShortcuts.tsx'), /href: '\/(shows|music)'/)
  // Header and shortcuts are mobile-only: hidden from the 1024px desktop navigation breakpoint.
  assert.match(read('../components/home/home.css'), /@media \(min-width: 1024px\) \{\s*\.home-header,\s*\.home-shortcuts \{ display: none; \}/)
})

test('the greeting uses the first name only', () => {
  assert.equal(firstName('Alex Morgan'), 'Alex')
  assert.equal(firstName('  Sam   Lee Jr '), 'Sam')
  assert.equal(firstName('Prince'), 'Prince')
  assert.equal(firstName('   '), null)
  assert.equal(firstName(null), null)
})
