// One made-up history through every place that shows a number of shows, artists, venues, cities, sets or visits: Home, the profile,
// the community profile and its poster wall, Recap, Passport, Goals, the bucket list, badge progress, My Shows and its spending, the
// Past list, the artist, venue and group pages, search and the administration lists. The same thing must be the same number wherever
// it stands. Where two places differ today, the last section says so, with the reason: a change there is a decision, not a repair.
// Requests are translated to SQL (not PostgREST); grants, row level security and functions are real. All data is synthetic.
//
// Sets by label, back-to-back choices and the post-show review have their own checks in performances-application.mjs.
import assert from 'node:assert/strict'
import { mock } from 'node:test'
import './badge-permissions.mjs' // registers the session, admin client and badge-evaluation hooks used below
import { dbSession } from '../../helpers/database/db-session.mjs'
import { pgliteApi } from '../../helpers/database/pglite-api.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (family, n) => `f${family}000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ALEX = id(0, 1)
const BEA = id(0, 2)
const ADA = id(0, 3)
const artist = (n) => id(1, n)
const venue = (n) => id(2, n)
const show = (n) => id(3, n)
const FEST = id(4, 1)
const TOUR = id(4, 2)
const NOW = new Date('2026-06-15T16:00:00Z')

/** What Alex attended, counted by hand from SHOWS: 1 and 3 in 2025; 2, 4, 5, 6, 8, 12, 13 and 14 in 2026. */
const ALL_TIME = { shows: 10, artists: 6, venues: 6, sets: 16, b2bSets: 1, specialtySets: 1, repeatSets: 1, festivalDays: 2 }
const IN_2026 = { shows: 8, artists: 6, venues: 5, sets: 11, b2bSets: 0, specialtySets: 0, repeatSets: 0, festivalDays: 2 }
const IN_2025 = { shows: 2, artists: 4, venues: 1, sets: 5, b2bSets: 1, specialtySets: 1, repeatSets: 1, festivalDays: 0 }

const ARTISTS = { 1: 'Aurora Vale', 2: 'Kit Marlow', 3: 'Nova Pair', 4: 'Glass Pilot', 5: 'Echo Lane', 6: 'Skipped Act', 7: 'Binned Act', 8: 'Maybe Act', 9: 'Later Act' }
// [name, city, region, country, time zone]
const VENUES = {
  1: ['Harbor Hall', 'Boston', 'Massachusetts', 'US', 'America/New_York'],
  2: ['Harbour Hall', 'Boston', null, null, null], // merged into 1
  3: ['Sunset Hall', 'Los Angeles', 'California', 'US', 'America/Los_Angeles'],
  4: ['Fairground', 'Worcester', 'Massachusetts', 'US', 'America/New_York'],
  5: ['Old Name Room', 'Somerville', null, null, null], // renamed
  6: ['Pier Stage', 'Boston, MA', 'Massachusetts', 'US', null],
  7: ['Binned Room', 'Lowell', null, null, null],
  8: ['Maybe Room', 'Salem', null, null, null],
  9: ['Later Room', 'Quincy', null, null, null],
}
const a = (n, more = {}) => ({ name: ARTISTS[n], position: 'Support', artist_id: artist(n), ...more })
const text = (name) => ({ name, position: 'Local', artist_id: null })
/**
 * [show, start, venue number or [name, city] as written text, group, lineup, Alex's answer, Bea's answer].
 *  1 an artist twice on one bill, a back-to-back set and an act without an artist record
 *  2 and 3 New Year's Eve: 10 PM in Los Angeles is already the next year in New York, 11:30 PM in Boston is not; 3 is at a venue merged later
 *  4 to 7 a festival over three days with two shows on the first; Alex said Maybe to the last
 *  8 a set Alex did not see, at a venue renamed later      9 a show moved to the recycling bin      10 has not started
 *  11 Alex said Maybe      12 a venue written as text      13 a placeholder instead of a venue, no lineup      14 "Boston, MA", not "Boston"
 */
const SHOWS = [
  [1, '2025-10-11T00:00:00Z', 1, TOUR, [a(1, { position: 'Headliner' }), a(1, { set_tag: 'Detox' }), a(2, { b2b_group: 1 }), a(3, { b2b_group: 1 }), text('The Larks')], 'going', 'going'],
  [2, '2026-01-01T06:00:00Z', 3, null, [a(4)], 'going', null],
  [3, '2026-01-01T04:30:00Z', 2, null, [a(2)], 'going', null],
  [4, '2026-05-29T19:00:00Z', 4, FEST, [a(1), a(5)], 'going', null],
  [5, '2026-05-30T02:00:00Z', 4, FEST, [text('the larks'), a(2)], 'going', null],
  [6, '2026-05-30T19:00:00Z', 4, FEST, [a(1), a(3)], 'going', 'going'],
  [7, '2026-05-31T19:00:00Z', 4, FEST, [a(8), text('The Larks')], 'maybe', null],
  [8, '2026-02-15T01:00:00Z', 5, null, [a(1), a(5), a(6)], 'going', null],
  [9, '2026-03-01T01:00:00Z', 7, null, [a(7)], 'going', 'going'],
  [10, '2035-07-20T01:00:00Z', 9, null, [a(9), a(1)], 'going', null],
  [11, '2026-04-02T01:00:00Z', 8, null, [a(8)], 'maybe', 'going'],
  [12, '2026-03-21T01:00:00Z', ['Basement', 'Providence'], null, [a(3)], 'going', null],
  [13, '2026-04-21T01:00:00Z', ['TBA', 'Boston'], null, [], 'going', null],
  [14, '2026-06-02T01:00:00Z', 6, TOUR, [a(1)], 'going', null],
]

export async function figuresChecks(db, ok) {
  const { q, member } = dbSession(db)
  await seedMembers(db, [
    { id: ALEX, email: 'figures-alex@example.test', name: 'Alex Figures' },
    { id: BEA, email: 'figures-bea@example.test', name: 'Bea Figures' },
    { id: ADA, email: 'figures-ada@example.test', name: 'Ada Figures' },
  ], [ADA])
  for (const [n, name] of Object.entries(ARTISTS)) await q('insert into artists(id, artist_name, is_active) values ($1, $2, false)', [artist(n), name])
  for (const [n, row] of Object.entries(VENUES)) await q('insert into venues(id, name, city, region, country, time_zone) values ($1, $2, $3, $4, $5, $6)', [venue(n), ...row])
  await q("insert into show_series(id, name, slug, type) values ($1, 'Figures Fest', 'figures-fest', 'festival'), ($2, 'Figures Tour', 'figures-tour', 'tour')", [FEST, TOUR])
  for (const [n, start, place, group, lineup, alex, bea] of SHOWS) {
    const [name, city] = Array.isArray(place) ? place : VENUES[place]
    await q('insert into shows(id, title, date_time, time_local, venue, city, venue_id, series_id) values ($1, $2, $3, $4, $5, $6, $7, $8)',
      [show(n), `Figures ${n}`, start, '21:00', name, city, Array.isArray(place) ? null : venue(place), group])
    if (lineup.length) await member(ALEX, () => q('select public.set_show_lineup($1, $2)', [show(n), JSON.stringify(lineup)]))
    for (const [who, answer] of [[ALEX, alex], [BEA, bea]]) if (answer) await q('insert into rsvps(show_id, user_id, status) values ($1, $2, $3)', [show(n), who, answer])
  }
  await q("insert into rsvps(show_id, name, status) values ($1, 'Old Friend', 'going')", [show(1)])
  await q("insert into show_costs(show_id, user_id, category, amount_minor) values ($1, $4, 'ticket', 5000), ($2, $4, 'ticket', 3000), ($3, $4, 'ticket', 2000)", [show(1), show(11), show(9), ALEX])
  await q("insert into artist_bucket_list(user_id, artist_id, created_at) values ($1, $2, '2026-03-01T00:00:00Z')", [ALEX, artist(1)])
  // Alex saw everybody at show 8 except artist 6.
  await q('insert into show_attendance_selections(user_id, show_id, reviewed_revision) select $1, id, lineup_revision from shows where id = $2', [ALEX, show(8)])
  await q('insert into show_attendance_entries(user_id, show_id, entry_id) select $1, show_id, id from show_lineup where show_id = $2 and artist_id <> $3', [ALEX, show(8), artist(6)])

  const api = pgliteApi(db, { cap: 1000 })
  globalThis.permissionEvaluations = new Set()
  const drain = async () => {
    while (globalThis.permissionEvaluations.size) await Promise.allSettled([...globalThis.permissionEvaluations])
    await api.idle()
  }
  const signIn = (who) => { globalThis.permissionSession = { user: who ? { id: who } : null, supabase: api.client('authenticated', who) } }
  globalThis.permissionAdmin = api.client('service_role', null)

  const { NextRequest } = await import('next/server.js')
  const app = '../../../app/api'
  const route = async (path) => import(`${app}/${path}/route.ts`)
  const get = async (path, query = '', given) => {
    const response = await (await route(path)).GET(new NextRequest(`http://localhost/api/x${query}`), { params: Promise.resolve({ id: given }) })
    const body = await response.json()
    await drain()
    assert.equal(response.status, 200, `${path}${query}: ${JSON.stringify(body)}`)
    return body
  }
  const { fetchAttendance } = await import('../../../lib/dashboard/queries.ts')
  const { readMemberProfile } = await import('../../../lib/member-profile-read.ts')
  const { readProfileOverview } = await import('../../../lib/profile-overview.server.ts')
  const { readGoalStart, readAttendedFacts } = await import('../../../lib/goals.server.ts')
  const { yearPeriod, lifetimePeriod } = await import('../../../lib/goals.ts')
  const { buildPassport } = await import('../../../lib/passport.ts')
  const { readBucketList } = await import('../../../lib/bucket-list.server.ts')
  const { getOwnAchievements } = await import('../../../lib/badges.ts')
  const { summarizeSeries, distinctArtistCount, festivalLineup } = await import('../../../lib/series.ts')
  const { findIdentityCandidates } = await import('../../../lib/artist-identity-guard.ts')

  /** Every surface has the figures it shows; each of them must be the expected one. */
  const agree = (expected, surfaces) => {
    for (const [surface, figures] of Object.entries(surfaces)) {
      assert.deepEqual(figures, Object.fromEntries(Object.keys(figures).map((key) => [key, expected[key]])), surface)
    }
  }
  const setFigures = ({ sets, b2bSets, specialtySets, repeatSets }) => ({ sets, b2bSets, specialtySets, repeatSets })
  const ofHome = (tally) => ({ shows: tally.pastShows, artists: tally.uniqueArtists, ...setFigures(tally), festivalDays: tally.festivalDays })
  // The community profile shows no festival days, so it does not read which shows belong to a festival.
  const ofProfile = (stats) => ({ shows: stats.shows, artists: stats.uniqueArtists, venues: stats.uniqueVenues, ...setFigures(stats) })
  const ofRecap = ({ personal }) => ({ shows: personal.totalShows, artists: personal.artists.unique.total, venues: personal.venues.unique.total, ...personal.sets })

  const logs = []
  const originalError = console.error
  console.error = (...args) => { if (!String(args[0]).startsWith('(node:')) logs.push(args) } // Node prints its own warnings this way
  const engineNow = Date.now
  mock.timers.enable({ apis: ['Date'], now: NOW })
  Date.now = engineNow
  try {
    const own = () => globalThis.permissionSession.supabase
    // Before the figures are read: a venue gets another name, one is merged into another and a show goes to the bin.
    signIn(ADA)
    await q("update venues set name = 'New Name Room' where id = $1", [venue(5)])
    const merged = await own().rpc('merge_venues', { p_source: venue(2), p_target: venue(1), p_expected_shows: 1 })
    assert.equal(merged.data?.status, 'merged', JSON.stringify(merged))
    const binned = await own().rpc('recycle_shows', { p_ids: [show(9)], p_note: null })
    assert.equal(binned.data?.status, 'recycled', JSON.stringify(binned))

    // -- The member's own figures ----------------------------------------------------------------------------------------------
    signIn(ALEX)
    const home = await fetchAttendance(own(), ALEX, NOW)
    const profile = await readMemberProfile(own(), ALEX, NOW)
    const wallYear = async (year) => ({ shows: (await get('members/[id]/shows', `?year=${year}`, ALEX)).total })
    const wallYears = Object.fromEntries(profile.data.wall.years.map(({ year, shows }) => [year, { shows }]))
    const recap = { all: await get('recap', '?year=all'), 2026: await get('recap', '?year=2026'), 2025: await get('recap', '?year=2025') }
    const overview = await readProfileOverview(own(), ALEX, NOW, true)
    const passport = buildPassport(await readAttendedFacts(own(), ALEX, NOW))
    const goal = (kind, period) => readGoalStart(own(), ALEX, { kind, artist_id: kind === 'artist' ? artist(1) : null, ...period }, NOW)
    const badges = (await getOwnAchievements(own(), ALEX, NOW)).details.figures
    const spending = async (year) => ({ shows: (await get('costs/summary', `?year=${year}`)).total_attended_shows })
    const myShows = await get('my-shows', '?year=all'), paid = await get('costs/shows', '?year=all')
    const past = await get('shows/past', '?rsvp=going&months=1')

    agree(ALL_TIME, {
      Home: ofHome(home.allTime),
      'community profile': ofProfile(profile.stats.allTime),
      'community profile, header': { shows: profile.data.totals.shows, artists: profile.data.totals.artists, venues: profile.data.totals.venues },
      Recap: ofRecap(recap.all),
      'Recap, community leaderboard': { shows: recap.all.community.leaderboard.find((row) => row.userId === ALEX).totalShows },
      Profile: { shows: overview.figures.shows, artists: overview.figures.artists, venues: overview.figures.venues, sets: overview.figures.sets },
      Passport: { venues: passport.totals.venues },
      'Profile, Passport row': { venues: overview.sections.passport.venues },
      Goals: { shows: await goal('shows', lifetimePeriod()), artists: await goal('unique_artists', lifetimePeriod()), venues: await goal('new_venues', lifetimePeriod()) },
      'badge progress': { shows: badges.shows, artists: badges.artists, venues: badges.venues },
      spending: await spending('all'),
      'My Shows': { shows: myShows.past.length },
      'Spending, past and Going': { shows: paid.past.filter((row) => row.my_status === 'going').length },
      'Past list, Going': { shows: past.pagination.total },
      'Past list, months': { shows: past.months.reduce((sum, month) => sum + month.mine, 0) },
    })
    agree(IN_2026, {
      Home: ofHome(home.thisYear),
      'community profile': ofProfile(profile.stats.byYear[2026]),
      'poster wall, years': wallYears[2026],
      'poster wall, page': await wallYear(2026),
      Recap: ofRecap(recap[2026]),
      'My Shows': { shows: (await get('my-shows', '?year=2026')).past.length },
      'Profile, Recap row': { shows: overview.sections.recap.shows },
      Goals: { shows: await goal('shows', yearPeriod(2026)), artists: await goal('unique_artists', yearPeriod(2026)) },
      'badge progress': { shows: badges.year.shows },
      spending: await spending(2026),
    })
    agree(IN_2025, {
      'community profile': ofProfile(profile.stats.byYear[2025]),
      'poster wall, years': wallYears[2025],
      'poster wall, page': await wallYear(2025),
      Recap: ofRecap(recap[2025]),
      'My Shows': { shows: (await get('my-shows', '?year=2025')).past.length },
      Goals: { shows: await goal('shows', yearPeriod(2025)), artists: await goal('unique_artists', yearPeriod(2025)), venues: await goal('new_venues', yearPeriod(2025)) },
      spending: await spending(2025),
    })
    assert.equal(recap[2026].comparison.shows, 0, 'the year before is cut at the same day: both shows of 2025 came later in the year')
    assert.deepEqual([await goal('new_artists', lifetimePeriod()), await goal('new_artists', yearPeriod(2026)), await goal('new_venues', yearPeriod(2026))],
      [6, 2, 5], 'first encounters: two artists were new in 2026, and every venue of 2026 was')
    assert.deepEqual([paid.upcoming.length, paid.past.length], [1, 11], 'Spending also lists the Maybe with an expense, never the show in the bin')
    // My Shows (FT-0385): the nights and what each was, and every plan whatever the year. No amount, and no Maybe that is over (DEC-943).
    const noted = (body, n) => [...body.upcoming, ...body.past].find((row) => row.id === show(n))
    assert.equal(noted(myShows, 11), undefined)
    assert.deepEqual([1, 2, 3, 4, 13, 14].map((n) => noted(myShows, n).note), [
      { text: 'First time seeing Aurora Vale, new venue', first: true }, { text: 'First time seeing Glass Pilot, new venue', first: true }, { text: 'Your 2nd time seeing Kit Marlow', first: false },
      { text: 'Your 3rd time seeing Aurora Vale, new venue', first: false }, null, { text: 'Your 5th time seeing Aurora Vale, new venue', first: false },
    ])
    assert.deepEqual([noted(myShows, 4).festival?.name, noted(myShows, 14).festival, noted(myShows, 1).going.map((who) => who.displayName).sort()], ['Figures Fest', null, ['Alex Figures', 'Bea Figures', 'Old Friend']])
    assert.doesNotMatch(JSON.stringify(myShows), /amount|cents|cost|google_photos/i, 'My Shows carries no amount')
    await q("update rsvps set status = 'maybe' where show_id = $1 and user_id = $2", [show(10), ALEX])
    for (const year of ['2025', '2026', 'all']) assert.deepEqual((await get('my-shows', `?year=${year}`)).upcoming.map((row) => [row.id, row.status, row.note.text]), [[show(10), 'maybe', 'Would be your first time seeing Later Act']], year)
    await q("update rsvps set status = 'going' where show_id = $1 and user_id = $2", [show(10), ALEX])
    assert.equal((await (await route('my-shows')).GET(new NextRequest('http://localhost/api/x?year=soon'))).status, 400)
    ok('My Shows lists the nights with what each was, and every plan with a Maybe told apart, without an amount', true)

    // FT-0384: hiding every optional feature changes no other row and no figure; an administrator's rights and other members do not matter to it.
    await get('badges')
    const tables = (await q("select tablename from pg_tables where schemaname = 'public' and tablename <> 'member_preferences' order by 1")).map((row) => row.tablename)
    const everything = async () => { const rows = {}; for (const table of tables) rows[table] = (await q(`select md5(coalesce(string_agg(t::text, '|' order by t::text), '')) d from public."${table}" t`))[0].d; return rows }
    const own_ = async () => ({ costs: await get('costs/summary', '?year=all'), merch: await get('merch'), goals: await get('goals'), bucket: await get('bucket-list'), badges: await get('badges'), recap: await get('recap', '?year=all'), nights: await get('my-shows', '?year=all') })
    const { PATCH } = await route('profile/features')
    const choose = async (feature, visible) => { const response = await PATCH(new Request('http://localhost/api/profile/features', { method: 'PATCH', body: JSON.stringify({ feature, visible }) })); return [response.status, await response.json()] }
    const before = await everything(), answers = await own_()
    for (const feature of ['spending', 'merch', 'goals', 'bucket_list']) assert.equal((await choose(feature, false))[0], 200)
    assert.deepEqual((await choose('goals', false))[1], { features: { spending: false, merch: false, goals: false, bucket_list: false } })
    assert.deepEqual(await own_(), answers, 'the member\'s own requests are answered as before: hiding decides no access')
    assert.deepEqual(await everything(), before, 'no row of any other table changed')
    for (const feature of ['spending', 'merch', 'goals', 'bucket_list']) assert.equal((await choose(feature, true))[0], 200)
    assert.deepEqual([await everything(), await own_()], [before, answers], 'shown again, everything is as it was')
    for (const body of [{ feature: 'badges', visible: false }, { feature: 'goals', visible: 'no' }, { feature: 'goals', visible: false, user_id: BEA }]) {
      assert.equal((await PATCH(new Request('http://localhost/api/profile/features', { method: 'PATCH', body: JSON.stringify(body) }))).status, 400, JSON.stringify(body))
    }
    signIn(null)
    assert.equal((await choose('goals', false))[0], 401)
    signIn(ALEX)
    ok('hiding every optional feature and showing it again deletes, changes and refuses nothing', true)
    ok('every place that shows a member\'s shows, artists, venues and sets agrees, for all time and for each year', true)

    // -- One artist, one venue, one group -----------------------------------------------------------------------------------------
    const artistPage = await get('artists/[id]', '', artist(1))
    const bucket = (await readBucketList(own(), ALEX)).entries[0]
    assert.deepEqual({
      'artist page': artistPage.stats.personal.attended, 'artist page, shows with sets': artistPage.stats.personal.sets.shows,
      'Recap ranking': recap.all.personal.artists.ranking.find((row) => row.artistId === artist(1)).count,
      goal: await goal('artist', lifetimePeriod()), 'badge progress': badges.bestArtist,
    }, { 'artist page': 5, 'artist page, shows with sets': 5, 'Recap ranking': 5, goal: 5, 'badge progress': 5 })
    assert.equal(artistPage.stats.personal.sets.sets, 6, 'the second set at show 1 is a set, not a show')
    assert.equal(Object.values(artistPage.billing).reduce((sum, count) => sum + count, 0), 6, 'billed once for each show, the upcoming one included')
    assert.deepEqual([bucket.times_before, bucket.completed_show_id, bucket.upcoming_total, await goal('bucket_list', lifetimePeriod())], [2, show(4), 1, 1],
      'listed on 1 March: seen at shows 1 and 8 before, first seen since at show 4')
    assert.deepEqual([badges.year.bestArtist, await goal('artist', yearPeriod(2026))], [4, 4])

    const venuePage = await get('venues/[id]', '?view=page', venue(1))
    const passportVenue = passport.groups.flatMap((country) => country.regions)
      .flatMap((region) => region.cities).flatMap((city) => city.venues).find((row) => row.key === `venue:${venue(1)}`)
    assert.deepEqual([venuePage.stats.personal.attended, passportVenue.visits, recap.all.personal.venues.ranking.find((row) => row.venueId === venue(1)).count],
      [2, 2, 2], 'a merged venue has the visits of both')
    assert.deepEqual([await goal('cities', lifetimePeriod()), badges.cities, passport.totals.cities, overview.sections.passport.cities], [5, 5, 5, 5],
      'a show at a placeholder is in no city')
    assert.deepEqual(venuePage.seenHere.map((row) => [row.name, row.shows]), [['Kit Marlow', 2], ['Aurora Vale', 1], ['Nova Pair', 1], ['The Larks', 1]])

    const groupPage = async (id) => { const { shows } = await get('series/[id]', '', id); return { shows, summary: summarizeSeries(shows, NOW) } }
    const fest = await groupPage(FEST)
    assert.deepEqual([fest.summary.count, fest.summary.attended, fest.summary.days, fest.summary.attendedDays], [4, 3, 3, ALL_TIME.festivalDays])
    assert.equal(await goal('festivals', lifetimePeriod()), 1, 'a festival is one, however many days')
    ok('one artist, one venue and one group have the same figures on their page, in Recap, Goals, Passport, badges and the bucket list', true)

    // -- Two members, and everyone --------------------------------------------------------------------------------------------------
    assert.equal(badges.bestPair, 2)
    const community = recap.all.community
    assert.deepEqual([community.showsHeld, community.attendances, community.attendees], [12, 14, 3], 'shows somebody could have gone to: not the one in the bin, not the one ahead')
    const { shared } = (await (async () => { signIn(BEA); return readMemberProfile(own(), ALEX, NOW, BEA) })()).data
    const together = await get('members/[id]/shows', '?with=me', ALEX)
    assert.deepEqual([shared.count, together.total, shared.artists.total], [2, 2, 4], 'shows 1 and 6, and the four artists of show 1')
    assert.deepEqual([artistPage.stats.community.pastShows, artistPage.stats.community.membersAttended, artistPage.stats.community.attendances,
      community.artists.ranking.find((row) => row.artistId === artist(1)).count], [5, 3, 8, 8])
    assert.deepEqual([venuePage.stats.community.membersAttended, venuePage.stats.community.attendances,
      community.venues.ranking.find((row) => row.venueId === venue(1)).count], [3, 4, 4], 'imported names nobody has claimed count at a venue too')
    ok('shows together, and the community figures of Recap, the artist page and the venue page, agree', true)

    // -- Search and administration ---------------------------------------------------------------------------------------------------
    signIn(ADA)
    const found = async (query, type) => (await get('search', `?q=${query}`)).groups.find((group) => group.type === type).results
    const venuesFound = (await get('venues', '?q=a')).venues
    const directory = (await get('venues/directory')).venues
    const showsOf = (rows, name) => rows.find((row) => row.name === name)?.show_count
    assert.deepEqual([showsOf(venuesFound, 'Harbor Hall'), showsOf(directory, 'Harbor Hall'), venuePage.stats.community.pastShows], [2, 2, 2])
    assert.equal((await found('Harbor', 'venues'))[0].context, 'Boston, MA · 2 shows')
    assert.deepEqual([showsOf(directory, 'Fairground'), showsOf(directory, 'Binned Room'), showsOf(directory, 'Later Room'), showsOf(directory, 'Old Name Room')], [4, 0, 1, undefined])
    const groups = (await get('series/directory')).groups
    assert.deepEqual([showsOf(groups, 'Figures Fest'), (await found('Figures', 'series')).find((row) => row.name === 'Figures Fest').context], [4, '4 shows'])
    assert.equal((await get('shows/directory')).total, 13, 'every show except the one in the bin')
    const checks = (await get('admin/data')).checks
    assert.deepEqual([checks.recycled_shows.count, checks.shows_without_venue.count, checks.shows_without_lineup.count, checks.shows_without_poster.count], [1, 1, 1, 13])
    ok('search and the administration lists count the shows of a venue and a group as their pages do', true)

    // Aurora Vale has two sets at show 1: seven line-up entries, six shows (one still ahead).
    const billed = (rows, key) => rows.find((row) => row.artist_name === 'Aurora Vale')[key]
    assert.equal((await found('Aurora', 'artists'))[0].context, '6 shows')
    assert.equal(artistPage.stats.community.pastShows + artistPage.stats.community.upcomingShows, 6)
    assert.deepEqual([
      billed((await get('artists/directory')).artists, 'show_count'), billed((await get('artists/identities', '?q=aurora')).artists, 'lineup_count'),
      (await findIdentityCandidates(own(), 'Aurora Vale'))[0].lineup_count,
    ], [6, 6, 6])
    ok('the administration and the artist pickers count shows, not sets', true)

    // A tour at two venues in Boston, one written "Boston" and one "Boston, MA": one city, as in Goals, badges and the Passport.
    const tour = await groupPage(TOUR)
    assert.deepEqual([new Set(tour.shows.map((row) => row.city)).size, tour.summary.places], [2, 'Boston, MA'])
    assert.deepEqual(groups.find((row) => row.name === 'Figures Tour').places, ['Boston, MA'])
    ok('a group knows one city written in two ways as one', true)

    // -- Where two places differ today -------------------------------------------------------------------------------------------------
    // 1. The Past list puts a show in the month its card shows, the venue's own (DEC-741); every year is New York's. 10 PM on New Year's
    //    Eve in Los Angeles stands under December 2025 in the list and in 2026 everywhere else.
    assert.deepEqual([past.months.find((row) => row.month === '2025-12').mine, recap[2025].personal.monthlyCounts[11]], [2, 1])
    // 2. A festival's lineup counts every act without an artist record by itself, as it lists them; everywhere else one written name is one artist.
    assert.equal(distinctArtistCount(festivalLineup(fest.shows)), 7)
    assert.equal(new Set(fest.shows.flatMap((row) => row.show_artists.map((entry) => entry.artist_id ?? entry.artist.toLowerCase()))).size, 6)
    // 3. Spending for each artist divides by artists seen at each show, and by one for a show without a lineup: 16 + 1, where the others say 6 different artists.
    assert.equal((await (async () => { signIn(ALEX); return get('costs/summary', '?year=all') })()).cost_per_artist, 2.94)
    ok('the known differences between places are exactly the ones written down here', true)

    assert.deepEqual(logs, [], 'nothing was logged as an error')
  } finally {
    console.error = originalError
    Date.now = engineNow
    mock.timers.reset()
    globalThis.permissionSession = undefined
  }
}
