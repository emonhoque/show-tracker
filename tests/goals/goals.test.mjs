// WS-J (FT-0201): the goal rules. Pure counting, period edges and the same answers as the Recap. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'
import { migrationRel } from '../helpers/database/migration-source.mjs'

const { goalCount, goalProgress, goalTitle, periodLabel, periodProblem, periodState, yearPeriod, lifetimePeriod, draftFromTemplate, GOAL_TEMPLATES, GOAL_KINDS, isCalendarDay } = await import('../../lib/goals.ts')
const { attendedFacts } = await import('../../lib/goal-facts.ts')
const { buildRecap } = await import('../../lib/recap-stats.ts')
const { cityAttendanceKey: cityKey } = await import('../../lib/entities.ts')

const fact = (id, day, over = {}) => ({ id, day, startsAt: `${day}T20:00:00-05:00`, venue: 'venue:v1', city: 'boston', festival: null, artists: [], artistIds: [], ...over })
// A bucket list is the artists with the instant each was listed; a plain list is "listed long ago".
const ctx = (facts, bucket = []) => ({ facts, bucketList: new Map((Array.isArray(bucket) ? bucket.map((id) => [id, '2020-01-01T00:00:00Z']) : Object.entries(bucket)).map(([id, listed]) => [id, Array.isArray(listed) ? listed : [{ from: listed, until: null }]])) })
const goal = (kind, period = yearPeriod(2027), extra = {}) => ({ kind, artist_id: null, ...period, ...extra })

test('shows: counted on their Eastern day, both ends of a year included', () => {
  const facts = [fact('a', '2026-12-31'), fact('b', '2027-01-01'), fact('c', '2027-12-31'), fact('d', '2028-01-01')]
  assert.equal(goalCount(goal('shows'), ctx(facts)), 2)
  assert.equal(goalCount(goal('shows', lifetimePeriod()), ctx(facts)), 4)
  assert.equal(goalCount(goal('shows', { period_kind: 'custom', period_start: '2027-01-01', period_end: '2027-01-01' }), ctx(facts)), 1, 'a one-day range')
  assert.equal(goalCount(goal('shows', { period_kind: 'custom', period_start: '2028-02-29', period_end: '2028-02-29' }), ctx([fact('l', '2028-02-29')])), 1, 'a leap day')
})

test('unique artists: each artist once however often seen; new artists: only the first ever encounter inside the period', () => {
  const facts = [
    fact('a', '2026-06-01', { artists: ['artist:x', 'artist:y'] }),
    fact('b', '2027-02-01', { artists: ['artist:x', 'artist:z'] }),
    fact('c', '2027-03-01', { artists: ['artist:z', 'artist:w'] }),
  ]
  assert.equal(goalCount(goal('unique_artists'), ctx(facts)), 3, 'x, z and w')
  assert.equal(goalCount(goal('new_artists'), ctx(facts)), 2, 'z and w are new; x was seen in 2026')
  assert.equal(goalCount(goal('new_artists', lifetimePeriod()), ctx(facts)), 4, 'all time every artist is a first encounter once')
  assert.equal(goalCount(goal('new_artists', yearPeriod(2026)), ctx(facts)), 2, 'x and y in 2026')
})

test('new venues: the first ever visit must be in the period; a revisit is not new', () => {
  const facts = [fact('a', '2026-05-01', { venue: 'venue:a' }), fact('b', '2027-05-01', { venue: 'venue:a' }), fact('c', '2027-06-01', { venue: 'venue:b' }), fact('d', '2027-07-01', { venue: 'venue:b' }), fact('e', '2027-08-01', { venue: null })]
  assert.equal(goalCount(goal('new_venues'), ctx(facts)), 1)
  assert.equal(goalCount(goal('new_venues', lifetimePeriod()), ctx(facts)), 2, 'a show without a venue identity counts for none')
})

test('cities and festivals are distinct, so a multi-day festival and a repeated city count once', () => {
  const facts = [
    fact('a', '2027-06-01', { city: 'boston', festival: 'f1' }), fact('b', '2027-06-02', { city: 'boston', festival: 'f1' }),
    fact('c', '2027-07-01', { city: 'portland, me', festival: 'f2' }), fact('d', '2027-08-01', { city: 'portland, or' }), fact('e', '2027-09-01', { city: null }),
  ]
  assert.equal(goalCount(goal('festivals'), ctx(facts)), 2)
  assert.equal(goalCount(goal('cities'), ctx(facts)), 3, 'boston and the two Portlands; a show with no city counts for none')
  const key = (city) => cityKey({ city })
  assert.equal(key(' Boston. '), key('boston'), 'the shared city rule: case, stray spaces and full stops do not matter')
  assert.notEqual(key('Portland, ME'), key('Portland, OR'), 'the same city name in two states stays two cities when the text says so')
  assert.equal(key('  '), null)
})

test('bucket list artists seen: distinct, only listed artists, only in the period', () => {
  const facts = [fact('a', '2027-01-10', { artistIds: ['x', 'y'] }), fact('b', '2027-02-10', { artistIds: ['x'] }), fact('c', '2026-12-31', { artistIds: ['z'] })]
  assert.equal(goalCount(goal('bucket_list'), ctx(facts, ['x', 'z'])), 1, 'x twice is one; z was last year')
  assert.equal(goalCount(goal('bucket_list', lifetimePeriod()), ctx(facts, ['x', 'z'])), 2)
  assert.equal(goalCount(goal('bucket_list'), ctx(facts, [])), 0)
})

test('Q-08 and Q-09: bucket list goals count only shows after the artist was listed; listing again restarts from the new date', () => {
  const facts = [fact('a', '2027-01-10', { artistIds: ['x'] }), fact('b', '2027-03-10', { artistIds: ['y'] }), fact('c', '2027-05-10', { artistIds: ['x'] })]
  const lifetime = goal('bucket_list', lifetimePeriod())
  assert.equal(goalCount(lifetime, ctx(facts, { x: '2027-02-01T00:00:00Z', y: '2027-04-01T00:00:00Z' })), 1, 'x counts from its May show; y was seen before it was listed')
  assert.equal(goalCount(lifetime, ctx(facts, { x: '2027-06-01T00:00:00Z' })), 0, 'removed and listed again after every show: nothing counts yet')
  const first = [facts[0]]
  assert.equal(goalCount(lifetime, ctx(first, { x: '2027-01-11T01:00:00Z' })), 1, 'a show that started at the listing instant counts')
  assert.equal(goalCount(lifetime, ctx(first, { x: '2027-01-11T01:00:01Z' })), 0, 'one second later it does not')
  assert.equal(goalCount(goal('bucket_list'), ctx(facts, { x: '2026-01-01T00:00:00Z', y: '2026-01-01T00:00:00Z' })), 2, 'and only inside the goal period')
})

test('a specific artist: shows where they were seen, in the period', () => {
  const facts = [fact('a', '2027-01-10', { artistIds: ['x'] }), fact('b', '2027-02-10', { artistIds: ['x', 'y'] }), fact('c', '2028-01-10', { artistIds: ['x'] })]
  assert.equal(goalCount(goal('artist', yearPeriod(2027), { artist_id: 'x' }), ctx(facts)), 2)
  assert.equal(goalCount(goal('artist', yearPeriod(2027), { artist_id: 'q' }), ctx(facts)), 0)
  assert.equal(goalCount(goal('artist', yearPeriod(2027), { artist_id: null }), ctx(facts)), 0)
})

test('progress: reached at the target, never negative, zero history is zero', () => {
  const facts = [fact('a', '2027-01-01'), fact('b', '2027-01-02')]
  assert.deepEqual(goalProgress({ ...goal('shows'), target: 2 }, ctx(facts)), { current: 2, target: 2, reached: true })
  assert.deepEqual(goalProgress({ ...goal('shows'), target: 3 }, ctx(facts)), { current: 2, target: 3, reached: false })
  for (const kind of GOAL_KINDS) assert.equal(goalProgress({ ...goal(kind), target: 1 }, ctx([])).current, 0, kind)
})

test('periods: validation, labels and state', () => {
  assert.equal(periodProblem(yearPeriod(2027)), null)
  assert.equal(periodProblem(lifetimePeriod()), null)
  assert.match(periodProblem({ period_kind: 'year', period_start: '2027-02-01', period_end: '2027-12-31' }), /one calendar year/)
  assert.match(periodProblem({ period_kind: 'custom', period_start: '2027-05-01', period_end: '2027-04-01' }), /before/)
  assert.match(periodProblem({ period_kind: 'custom', period_start: '2027-02-30', period_end: '2027-03-01' }), /start and an end/)
  assert.match(periodProblem({ period_kind: 'lifetime', period_start: '2027-01-01', period_end: null }), /no dates/)
  assert.equal(isCalendarDay('2028-02-29'), true)
  assert.equal(isCalendarDay('2027-02-29'), false)
  assert.equal(periodLabel(yearPeriod(2027), 2027), 'This year')
  assert.equal(periodLabel(yearPeriod(2026), 2027), '2026')
  assert.equal(periodLabel(lifetimePeriod(), 2027), 'All time')
  assert.equal(periodLabel({ period_kind: 'custom', period_start: '2027-03-01', period_end: '2027-04-30' }, 2027), 'Mar 1 to Apr 30, 2027')
  assert.equal(periodState(yearPeriod(2027), '2026-12-31'), 'upcoming')
  assert.equal(periodState(yearPeriod(2027), '2027-01-01'), 'active')
  assert.equal(periodState(yearPeriod(2027), '2027-12-31'), 'active')
  assert.equal(periodState(yearPeriod(2027), '2028-01-01'), 'ended')
  assert.equal(periodState(lifetimePeriod(), '2099-01-01'), 'active')
})

test('wording reads as a sentence for every kind', () => {
  assert.equal(goalTitle({ kind: 'shows', target: 1 }), 'Attend 1 show')
  assert.equal(goalTitle({ kind: 'shows', target: 20 }), 'Attend 20 shows')
  assert.equal(goalTitle({ kind: 'unique_artists', target: 5 }), 'See 5 unique artists')
  assert.equal(goalTitle({ kind: 'new_artists', target: 1 }), 'Discover 1 new artist')
  assert.equal(goalTitle({ kind: 'cities', target: 3 }), 'Attend shows in 3 different cities')
  assert.equal(goalTitle({ kind: 'artist', target: 1 }, 'Band A'), 'See Band A')
  assert.equal(goalTitle({ kind: 'artist', target: 2 }, 'Band A'), 'See Band A 2 times')
  assert.equal(goalTitle({ kind: 'bucket_list', target: 3 }), 'See 3 artists from my bucket list')
})

test('templates only pre-fill: the current year, never a fixed one, every kind valid, nothing automatic', () => {
  for (const year of [2027, 2031]) {
    const draft = draftFromTemplate(GOAL_TEMPLATES[0], year)
    assert.equal(draft.period_start, `${year}-01-01`)
    assert.equal(draft.period_end, `${year}-12-31`)
    assert.equal(draft.artist_id, null, 'an artist is never chosen for the member')
  }
  for (const template of GOAL_TEMPLATES) assert.ok(GOAL_KINDS.includes(template.kind), template.label)
  assert.equal(new Set(GOAL_TEMPLATES.map((t) => t.label)).size, GOAL_TEMPLATES.length)
  assert.ok(GOAL_TEMPLATES.some((t) => t.kind === 'artist') && GOAL_TEMPLATES.some((t) => t.kind === 'unique_artists') && GOAL_TEMPLATES.some((t) => t.kind === 'bucket_list'))
  const scratch = draftFromTemplate(null, 2027)
  assert.equal(scratch.kind, 'shows', 'from scratch starts from the plain default')
  assert.ok(GOAL_TEMPLATES.every((t) => !/\b20(2\d|3\d)\b/.test(t.label)), 'no label carries a fixed year')
})

// ---- the same answers as the Recap -----------------------------------------------------------------------------------------
test('goal facts agree with the Recap: shows, unique artists and venues for the same year, a selection respected, a festival day once', () => {
  const ME = 'u-me', OTHER = 'u-other'
  const V1 = '11111111-1111-4111-8111-111111111111', V2 = '22222222-2222-4222-8222-222222222222'
  const going = [{ user_id: ME, name: null, status: 'going' }]
  const show = (id, date, over = {}) => ({ id, title: id, date_time: date, venue: `Hall ${id}`, city: 'Boston', venue_id: null, rsvps: going, ...over })
  const shows = [
    show('s1', '2027-02-01T01:00:00Z', { venue_id: V1 }),
    show('s2', '2027-03-05T23:00:00Z', { venue_id: V1 }),
    show('s3', '2027-07-04T20:00:00Z', { venue_id: V2, festival: true, series_id: 'fest' }),
    show('s4', '2027-07-05T20:00:00Z', { venue_id: V2, festival: true, series_id: 'fest' }),
    show('s5', '2027-08-01T20:00:00Z', { rsvps: [{ user_id: OTHER, name: null, status: 'going' }] }),
    show('s6', '2099-01-01T20:00:00Z'),
  ]
  const lineup = [
    { id: 'l1', show_id: 's1', slot: 0, billed_name: 'A', billing: 'Headliner', artist_id: 'a1' },
    { id: 'l2', show_id: 's1', slot: 1, billed_name: 'B', billing: 'Support', artist_id: 'a2' },
    { id: 'l3', show_id: 's2', slot: 0, billed_name: 'A', billing: 'Headliner', artist_id: 'a1' },
    { id: 'l4', show_id: 's3', slot: 0, billed_name: 'C', billing: 'Headliner', artist_id: 'a3' },
    { id: 'l5', show_id: 's3', slot: 1, billed_name: 'Solo Name', billing: 'Support', artist_id: null },
    { id: 'l6', show_id: 's4', slot: 0, billed_name: 'D', billing: 'Headliner', artist_id: 'a4' },
    { id: 'l7', show_id: 's5', slot: 0, billed_name: 'E', billing: 'Headliner', artist_id: 'a5' },
  ]
  const venues = new Map([[V1, { id: V1, name: 'Hall One', city: 'Boston', image_url: null }], [V2, { id: V2, name: 'Field', city: 'Mansfield', image_url: null }]])
  const overrides = new Map([['s4', new Map([[ME, new Set([])]])]])  // at s4 the member saw nobody listed
  const now = new Date('2027-12-01T00:00:00Z')
  const input = { userId: ME, now, shows, lineup, overrides, venues }
  const facts = attendedFacts(input)
  const recap = buildRecap({ year: 2027, viewerId: ME, now, shows: shows.filter((s) => s.id !== 's6'), lineup, overrides, artists: new Map(), venues, members: new Map() })
  const year = (kind) => goalCount(goal(kind), ctx(facts))
  assert.equal(year('shows'), recap.personal.totalShows)
  assert.equal(year('unique_artists'), recap.personal.artists.unique.total)
  assert.equal(year('new_venues'), recap.personal.venues.unique.total, 'the first year, so every venue is new')
  assert.equal(year('shows'), 4, 'another member\'s show and the future show are not mine')
  assert.equal(year('festivals'), 1, 'two festival days are one festival')
  assert.equal(year('cities'), 2, 'Boston and Mansfield')
  assert.deepEqual(facts.find((f) => f.id === 's4').artists, [], 'a selection that excludes every artist is respected')
  assert.equal(facts.find((f) => f.id === 's1').day, '2027-01-31', 'the Eastern day, not the UTC one (01:00Z on 1 February is still 31 January)')
  assert.equal(year('shows'), goalCount(goal('shows', { period_kind: 'custom', period_start: '2027-01-31', period_end: '2027-12-31' }), ctx(facts)))
})

test('the sets behind the Profile figures are the Recap\'s: a back-to-back set is one, a second set by one artist is another, a selection is respected', async () => {
  const { lifetimeFigures } = await import('../../lib/profile-overview.ts')
  const ME = 'u-me', now = new Date('2027-12-01T00:00:00Z')
  const show = (id, date) => ({ id, title: id, date_time: date, venue: `Hall ${id}`, city: 'Boston', venue_id: null, rsvps: [{ user_id: ME, name: null, status: 'going' }] })
  const entry = (id, show_id, slot, artist_id, over = {}) => ({ id, show_id, slot, billed_name: artist_id, billing: null, artist_id, ...over })
  const shows = [show('s1', '2027-02-01T01:00:00Z'), show('s2', '2027-03-05T23:00:00Z'), show('s3', '2027-04-05T23:00:00Z')]
  const lineup = [
    entry('l1', 's1', 0, 'a1', { b2b_group: 1 }), entry('l2', 's1', 1, 'a2', { b2b_group: 1 }), entry('l3', 's1', 2, 'a1', { set_tag: 'Detox' }),
    entry('l4', 's2', 0, 'a1'), entry('l5', 's2', 1, 'a3'),
  ]
  const input = { userId: ME, now, shows, lineup, overrides: new Map([['s2', new Map([[ME, new Set(['l4'])]])]]), venues: new Map() }
  const figures = lifetimeFigures(attendedFacts(input))
  const recap = buildRecap({ ...input, year: 2027, viewerId: ME, artists: new Map(), members: new Map() })
  assert.deepEqual([figures.shows, figures.sets, figures.artists], [3, 3, 2], 's1 has the joint set and the Detox set, s2 the one set seen, s3 no lineup')
  assert.equal(figures.sets, recap.personal.sets.sets)
})

test('Q-10: statistics that share a definition agree across Recap, Goals, Passport and Badges for the same shows (and unrelated ones are not forced to)', async () => {
  const { buildPassport } = await import('../../lib/passport.ts')
  const { progressFigures } = await import('../../lib/achievements/rules.ts')
  const { artistsAtShow, entriesSeen } = await import('../../lib/artist-attendance.ts')
  const { venueAttendanceKey } = await import('../../lib/entities.ts')
  const { cityIdentity, countedCountry } = await import('../../lib/place-identity.ts')
  const ME = 'u-me', OTHER = 'u-other'
  const V1 = '11111111-1111-4111-8111-111111111111', V2 = '22222222-2222-4222-8222-222222222222'
  const going = [{ user_id: ME, name: null, status: 'going' }]
  const show = (id, date, over = {}) => ({ id, title: id, date_time: date, venue: `Hall ${id}`, city: 'Boston', venue_id: null, rsvps: going, ...over })
  const shows = [
    show('s1', '2027-02-01T01:00:00Z', { venue_id: V1 }),
    show('s2', '2027-03-05T23:00:00Z', { venue_id: V1 }),
    show('s3', '2027-07-04T20:00:00Z', { venue_id: V2, festival: true, series_id: 'fest' }),
    show('s4', '2027-07-05T20:00:00Z', { venue_id: V2, festival: true, series_id: 'fest' }),
    show('s5', '2027-08-01T20:00:00Z', { rsvps: [{ user_id: OTHER, name: null, status: 'going' }] }),
    show('s6', '2099-01-01T20:00:00Z'),
    show('s7', '2027-09-09T20:00:00Z', { venue: '', city: null }),
  ]
  const lineup = [
    { id: 'l1', show_id: 's1', slot: 0, billed_name: 'A', billing: 'Headliner', artist_id: 'a1' },
    { id: 'l2', show_id: 's1', slot: 1, billed_name: 'B', billing: 'Support', artist_id: 'a2' },
    { id: 'l3', show_id: 's2', slot: 0, billed_name: 'A', billing: 'Headliner', artist_id: 'a1' },
    { id: 'l4', show_id: 's3', slot: 0, billed_name: 'C', billing: 'Headliner', artist_id: 'a3' },
    { id: 'l5', show_id: 's3', slot: 1, billed_name: 'Solo Name', billing: 'Support', artist_id: null },
    { id: 'l6', show_id: 's4', slot: 0, billed_name: 'D', billing: 'Headliner', artist_id: 'a4' },
    { id: 'l7', show_id: 's5', slot: 0, billed_name: 'E', billing: 'Headliner', artist_id: 'a5' },
    { id: 'l8', show_id: 's7', slot: 0, billed_name: 'solo name', billing: 'Headliner', artist_id: null },
  ]
  const venues = new Map([[V1, { id: V1, name: 'Hall One', city: 'Boston', image_url: null, region: 'MA', country: 'US' }], [V2, { id: V2, name: 'Field', city: 'Mansfield', image_url: null, region: 'MA', country: 'US' }]])
  const now = new Date('2027-12-01T00:00:00Z')
  const overrides = new Map([['s4', new Map([[ME, new Set([])]])]])
  const facts = attendedFacts({ userId: ME, now, shows, lineup, overrides, venues })
  const recap = buildRecap({ year: 2027, viewerId: ME, now, shows: shows.filter((s) => s.id !== 's6'), lineup, overrides, artists: new Map(), venues, members: new Map() })
  const passport = buildPassport(facts)

  // The Badges evaluator builds each show exactly as lib/badges.ts does (the same venue key, city identity and seen-artist rules).
  const byShow = new Map(); for (const row of lineup) byShow.set(row.show_id, [...(byShow.get(row.show_id) ?? []), row])
  const selections = new Map([['s4', new Set()]])
  const ruleShows = facts.map((fact) => {
    const row = shows.find((candidate) => candidate.id === fact.id)
    const venue = row.venue_id ? venues.get(row.venue_id) : undefined
    const place = cityIdentity({ city: venue?.city?.trim() ? venue.city : row.city, region: venue?.region, country: venue?.country })
    return { id: row.id, startsAt: row.date_time, date: fact.day, time: null, venueKey: venueAttendanceKey(row), venueId: row.venue_id, cityKey: place?.key ?? null, countryKey: countedCountry(venue),
      groupId: row.series_id ?? null, groupType: null, artists: artistsAtShow(entriesSeen(byShow.get(row.id) ?? [], selections.get(row.id))), going: new Set([ME]) }
  })
  const figures = progressFigures({ userId: ME, shows: ruleShows, groups: new Map(), merch: [] }, 2027)

  const lifetime = (kind) => goalCount(goal(kind, lifetimePeriod()), ctx(facts))
  // Shows: one definition (attended: Going, started, the member's own).
  assert.equal(figures.shows, recap.personal.totalShows)
  assert.equal(lifetime('shows'), recap.personal.totalShows)
  assert.equal(facts.length, recap.personal.totalShows)
  // Artists seen: one definition (distinct identities among the artists the member saw).
  assert.equal(figures.artists, recap.personal.artists.unique.total)
  assert.equal(lifetime('unique_artists'), recap.personal.artists.unique.total)
  // Venues: the Recap, the Passport, the Badges and a new-venues goal count the same venue identities.
  assert.equal(figures.venues, recap.personal.venues.unique.total)
  assert.equal(passport.totals.venues, recap.personal.venues.unique.total)
  assert.equal(lifetime('new_venues'), recap.personal.venues.unique.total)
  // Cities: Goals, the Passport and the Badges share one city identity.
  assert.equal(figures.cities, passport.totals.cities)
  // Countries: the Passport and the country achievements share one rule.
  assert.equal(figures.countries, passport.totals.countries)
  assert.equal(lifetime('cities'), passport.totals.cities)
  // Not forced: a festival counts festival days as shows but is one festival; a venue seen twice is one venue but two visits.
  assert.equal(lifetime('festivals'), 1)
  assert.ok(figures.shows > lifetime('festivals'))
  assert.ok(facts.length > passport.totals.venues)
})

// ---- privacy and the celebration, as the source guarantees them -------------------------------------------------------------
import { readFileSync } from 'node:fs'
const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8')

test('private by design: the routes and reads use the member\'s own session, never an elevated client or a cache', () => {
  for (const file of ['app/api/goals/route.ts', 'app/api/goals/[id]/route.ts', 'app/api/goals/[id]/celebrate/route.ts', 'lib/goals.server.ts']) {
    const source = read(file).replace(/\/\/.*$/gm, '')
    assert.match(source, /getAuthenticatedUser|SupabaseClient/, file)
    assert.doesNotMatch(source, /createAdminClient|serviceRole|service_role|SUPABASE_SECRET_KEY|getServiceClient/i, `${file} uses no elevated client`)
  }
  assert.match(read('app/api/goals/route.ts'), /Cache-Control': 'private, no-store'/)
})

test('a celebration is claimed by one conditional update, so only the first session or device is told to celebrate', () => {
  const source = read('app/api/goals/[id]/celebrate/route.ts')
  assert.match(source, /\.update\(\{ celebrated_at: [^}]+\}\)[\s\S]*\.is\('celebrated_at', null\)[\s\S]*\.select\('id'\)/)
  assert.match(source, /celebrate: \(data\?\.length \?\? 0\) === 1/)
})

test('budget goals are deferred: no budget kind exists in the rules, the table or the form', () => {
  assert.ok(!GOAL_KINDS.includes('budget'))
  assert.doesNotMatch(read(migrationRel('20261231100000_member_goals.sql')).split('create or replace function public.admin_merge_artists')[0].replace(/--.*$/gm, ''), /budget|expense|spend/i)
})
