// Recap 2.0 (Phase 8): the shared calculation module, the story model and the story player. Synthetic fixtures only.
// The route itself (Eastern year window, attendance shared with Home and My Shows, spending privacy) is exercised
// against the PostgREST double in tests/shows-and-attendance/attendance-finance.test.mjs; the page's states and owner-only panels in
// tests/ui/route-recap.test.mjs.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test, { mock } from 'node:test'
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { transpileTsx, stubResolution } from '../helpers/app/tsx-loader.mjs'
import { installDom } from '../helpers/ui/jsdom-env.mjs'

const root = new URL('../../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt, onError }) { return createElement('img', { src: String(src), alt, onError }) }`,
  // The member's theme, which only the All time story follows.
  '@/components/ThemeProvider': `export function useTheme() { return { preferences: { theme_id: globalThis.recapStoryTheme ?? null } } }`,
}
const inRepo = (url) => url.startsWith(root.href) && !url.includes('/node_modules/')
const withExtension = (url) => {
  for (const extension of ['.tsx', '.ts', '/index.ts']) if (existsSync(fileURLToPath(url + extension))) return url + extension
  return url
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    if (specifier.startsWith('@/')) return next(withExtension(new URL(specifier.slice(2), root).href), context)
    if (specifier.startsWith('.') && context.parentURL && inRepo(context.parentURL) && !/[.](?:[mc]?[jt]sx?)$/.test(specifier)) {
      return next(withExtension(new URL(specifier, context.parentURL).href), context)
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!inRepo(url) || !/[.]tsx?$/.test(url)) return next(url, context)
    return transpileTsx(url, { es2022: true })
  },
})

const { buildRecap, buildLifetimeRecap, availableYears, rankArtists } = await import('../../lib/recap-stats.ts')
const { showAttendees, competitionRanks } = await import('../../lib/statistics/rules.ts')
const { memberPath } = await import('../../lib/entities.ts')
const { toStoryRecap, buildRecapSlides, formatRecapSummary } = await import('../../components/recap/stories/buildRecapSlides.ts')
const { generateCopySummary, getMonthlyChartCopy } = await import('../../components/recap/stories/recapCopy.ts')
const { ordinal } = await import('../../lib/ordinal.ts')

// ---- Fixtures ----------------------------------------------------------------------------------------------------

const ME = '20000000-0000-4000-8000-0000000000a1'
const OTHER = '20000000-0000-4000-8000-0000000000b2'
const THIRD = '20000000-0000-4000-8000-0000000000c3'
const NO_PROFILE = '20000000-0000-4000-8000-0000000000d4'
const sid = (n) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const aid = (n) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const vid = (n) => `50000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const NOW = new Date('2026-06-15T16:00:00Z')
const SPOTIFY_IMAGE = 'https://i.scdn.co/image/ab6761610000e5eb0000000000000000000000aa'

const going = (user_id) => ({ user_id, name: null, status: 'going' })
const show = (n, date_time, rsvps, extra = {}) => ({
  id: sid(n), title: `Show ${n}`, date_time, venue: 'Fixture Hall', city: 'Boston', venue_id: null, show_artists: [], rsvps, ...extra,
})
const line = (n, slot, billed_name, artist_id = null, billing = 'Headliner') => ({ show_id: sid(n), slot, billed_name, billing, artist_id })
const members = new Map([
  [ME, { display_name: 'Avery', username: 'avery', avatar_url: null }],
  [OTHER, { display_name: 'Blake', username: null, avatar_url: null }],
  [THIRD, { display_name: 'Casey', username: 'casey', avatar_url: null }],
])
const recap = (shows, { lineup = [], artists = [], venues = [], viewerId = ME, now = NOW } = {}) => buildRecap({
  year: 2026, viewerId, now, shows, lineup,
  artists: new Map(artists.map((a) => [a.id, a])),
  venues: new Map(venues.map((v) => [v.id, v])),
  members,
})

// ---- Attendance ----------------------------------------------------------------------------------------------------

test('attendance: only a started show with a Going RSVP counts; Maybe, Not Going, none and upcoming Going do not', () => {
  const shows = [
    show(1, '2026-03-01T01:00:00Z', [going(ME)]),
    show(2, '2026-03-02T01:00:00Z', [{ user_id: ME, name: null, status: 'maybe' }]),
    show(3, '2026-03-03T01:00:00Z', [{ user_id: ME, name: null, status: 'not_going' }]),
    show(4, '2026-03-04T01:00:00Z', []),
    show(5, '2026-08-01T01:00:00Z', [going(ME)]), // upcoming at NOW
  ]
  const data = recap(shows)
  assert.equal(data.personal.totalShows, 1)
  assert.equal(data.community.showsHeld, 4, 'the upcoming show has not been held')
  assert.equal(data.community.attendances, 1)
  assert.deepEqual(showAttendees(shows[4], NOW), [], 'an upcoming Going is not attendance')
  assert.deepEqual(showAttendees(shows[4], new Date('2026-08-01T01:00:01Z')), [ME], 'it counts once the show has started')
})

test('attendance: months and weekdays use Eastern time (a 10 PM EDT March 31 show is March, a Tuesday)', () => {
  const data = recap([show(1, '2026-04-01T02:00:00Z', [going(ME)])])
  assert.equal(data.personal.busiestMonth.month, 'March')
  assert.equal(data.personal.monthlyCounts[2], 1)
  assert.equal(data.personal.mostCommonDay.day, 'Tuesday')
})

test('attendance: every date of a series counts on its own, and a duplicated RSVP row counts once', () => {
  const series = { series_id: 'fixture-series' }
  const data = recap([
    show(1, '2026-05-01T23:00:00Z', [going(ME), going(ME)], series),
    show(2, '2026-05-02T23:00:00Z', [going(ME)], series),
    show(3, '2026-05-03T23:00:00Z', [going(ME)], series),
  ])
  assert.equal(data.personal.totalShows, 3)
  assert.equal(data.community.attendances, 3)
  assert.equal(data.personal.backToBack.count, 2, 'three consecutive nights are two back-to-back pairs')
  assert.deepEqual(data.personal.backToBack.runs, [['2026-05-01', '2026-05-02', '2026-05-03']])
})

test('attendance: the longest break counts Eastern calendar days, across a daylight-saving change', () => {
  // March 7 9 PM EST to March 9 9 PM EDT is two calendar days although only 47 hours apart.
  const data = recap([show(1, '2026-03-08T02:00:00Z', [going(ME)]), show(2, '2026-03-10T01:00:00Z', [going(ME)])])
  assert.equal(data.personal.longestGap.days, 2)
  assert.equal(data.personal.longestGap.from.id, sid(1))
  assert.equal(data.personal.firstShow.id, sid(1))
  assert.equal(data.personal.lastShow.id, sid(2))
})

test('empty year: no shows gives zeros, no highlights and an empty leaderboard', () => {
  const data = recap([])
  assert.equal(data.personal.totalShows, 0)
  assert.equal(data.personal.rank, null)
  assert.equal(data.personal.busiestMonth, null)
  assert.equal(data.personal.artists.mostSeen, null)
  assert.equal(data.personal.venues.topVenue, null)
  assert.equal(data.community.showsHeld, 0)
  assert.deepEqual(data.community.leaderboard, [])
  assert.equal(data.community.mostActive, null)
  assert.equal(data.community.averagePerAttendee, 0)
})

test('a member with no attendance sees the community year, with no rank and no personal figures', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(OTHER)])])
  assert.equal(data.personal.totalShows, 0)
  assert.equal(data.personal.rank, null)
  assert.equal(data.personal.solos, 0)
  assert.equal(data.community.leaderboard.length, 1)
  assert.equal(data.community.mostSolos.member.userId, OTHER)
})

// ---- Artists -------------------------------------------------------------------------------------------------------

test('artists: an artist listed twice on one lineup counts once for that show, at their highest billing', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(ME)])], {
    lineup: [line(1, 0, 'Nova', aid(1), 'Support'), line(1, 1, 'Nova', aid(1), 'Headliner')],
    artists: [{ id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: null }],
  })
  assert.equal(data.personal.artists.ranking.length, 1)
  assert.equal(data.personal.artists.ranking[0].count, 1)
  assert.equal(data.personal.artists.ranking[0].positions.Headliner, 1, 'one show, one headline credit')
  assert.equal(rankArtists(data.personal.artists.ranking, 'Headliner')[0].count, 1)
  assert.equal(rankArtists(data.personal.artists.ranking, 'Support').length, 0)
  assert.equal(data.personal.artists.unique.confirmed, 1)
})

test('artists: two identities sharing a name stay apart, each linked to its own page', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(ME)]), show(2, '2026-02-02T01:00:00Z', [going(ME)])], {
    lineup: [line(1, 0, 'Echo', aid(1)), line(2, 0, 'Echo', aid(2))],
    artists: [
      { id: aid(1), artist_name: 'Echo', disambiguation: 'Boston band', image_url: null },
      { id: aid(2), artist_name: 'Echo', disambiguation: 'DJ', image_url: null },
    ],
  })
  const top = data.personal.artists.ranking
  assert.equal(top.length, 2)
  assert.deepEqual(top.map((a) => a.rank), [1, 1], 'equal counts share a rank')
  assert.deepEqual(top.map((a) => a.artistId).sort(), [aid(1), aid(2)])
  assert.deepEqual(top.map((a) => a.disambiguation).sort(), ['Boston band', 'DJ'])
  assert.equal(data.personal.artists.unique.confirmed, 2)
  assert.equal(data.personal.artists.mostSeen.tiedWith, 1)
})

test('artists: an unresolved historical entry still counts, under its billed name, never merged into a same-named identity', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(ME)]), show(2, '2026-02-02T01:00:00Z', [going(ME)]), show(3, '2026-02-03T01:00:00Z', [going(ME)])], {
    lineup: [line(1, 0, 'Nova', aid(1)), line(2, 0, 'Nova'), line(3, 0, 'Nova')],
    artists: [{ id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: null }],
  })
  const [first, second] = data.personal.artists.ranking
  assert.equal(first.confirmed, false, 'the two unresolved entries rank first, as their own row')
  assert.deepEqual([first.rank, second.rank], [1, 2])
  assert.equal(first.count, 2)
  assert.equal(first.artistId, null, 'no link to a guessed identity')
  assert.equal(second.artistId, aid(1))
  assert.equal(second.count, 1)
  assert.deepEqual(data.personal.artists.unique, { confirmed: 1, unresolvedNames: 1, total: 2 })
  assert.equal(data.personal.artists.unresolvedEntries, 2)
  assert.equal(data.personal.artistDiversity, 2 / 3)
})

test('artists: missing normalized lineups contribute zero artists; stale JSON is never a fallback', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(ME)], {
    show_artists: [{ artist: 'Legacy Act', position: 'Headliner', image_url: SPOTIFY_IMAGE }],
  })])
  assert.equal(data.personal.totalShows, 1)
  assert.deepEqual(data.personal.artists.ranking, [])
  assert.equal(data.personal.artists.unique.total, 0)
})

test('artists: identity artwork wins; untrusted lineup artwork is never used', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(ME)], {
    show_artists: [{ artist: 'Nova', image_url: SPOTIFY_IMAGE }, { artist: 'Keeps art', image_url: SPOTIFY_IMAGE }, { artist: 'Rogue', image_url: 'http://attacker.example/x.png' }],
  })], {
    lineup: [line(1, 0, 'Nova', aid(1)), line(1, 1, 'Rogue'), line(1, 2, 'Keeps art')],
    artists: [{ id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: 'https://i.scdn.co/image/identity' }],
  })
  const byName = Object.fromEntries(data.personal.artists.ranking.map((a) => [a.name, a]))
  assert.equal(byName.Nova.imageUrl, 'https://i.scdn.co/image/identity')
  assert.equal(byName.Rogue.imageUrl, null)
  assert.equal(byName['Keeps art'].imageUrl, SPOTIFY_IMAGE, 'trusted display metadata survives without contributing an artist identity')
})

test('artists: the community counts each attending member, so two members at one show are two sightings', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(ME), going(OTHER)])], {
    lineup: [line(1, 0, 'Nova', aid(1))],
    artists: [{ id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: null }],
  })
  assert.equal(data.community.artists.mostSeen.count, 2)
  assert.equal(data.personal.artists.mostSeen.count, 1)
})

// ---- Venues --------------------------------------------------------------------------------------------------------

test('venues: identities sharing a name stay apart; unresolved text counts by name and city; placeholders are not venues', () => {
  const data = recap([
    show(1, '2026-02-01T01:00:00Z', [going(ME)], { venue: 'The Hall', city: 'Boston', venue_id: vid(1) }),
    show(2, '2026-02-02T01:00:00Z', [going(ME)], { venue: 'The Hall', city: 'Austin', venue_id: vid(2) }),
    show(3, '2026-02-03T01:00:00Z', [going(ME)], { venue: 'The Hall', city: 'Boston', venue_id: vid(1) }),
    show(4, '2026-02-04T01:00:00Z', [going(ME)], { venue: 'Old Barn', city: 'Salem', venue_id: null }),
    show(5, '2026-02-05T01:00:00Z', [going(ME)], { venue: 'TBA', city: 'Boston', venue_id: null }),
    show(6, '2026-02-06T01:00:00Z', [going(ME)], { venue: '  secret   location ', city: 'Boston', venue_id: null }),
  ], {
    venues: [
      { id: vid(1), name: 'The Hall', city: 'Boston', image_url: null },
      { id: vid(2), name: 'The Hall', city: 'Austin', image_url: null },
    ],
  })
  const v = data.personal.venues
  assert.equal(v.topVenue.venueId, vid(1))
  assert.equal(v.topVenue.count, 2)
  assert.deepEqual(v.ranking.map((x) => [x.name, x.city, x.venueId, x.rank]), [
    ['The Hall', 'Boston', vid(1), 1], ['Old Barn', 'Salem', null, 2], ['The Hall', 'Austin', vid(2), 2],
  ], 'one visit each share 2nd; the most recently visited lists first')
  assert.deepEqual(v.unique, { confirmed: 2, unresolvedNames: 1, total: 3 })
  assert.equal(v.showsWithoutVenue, 3, 'one unresolved text and two placeholders')
  assert.ok(!v.ranking.some((x) => /tba|secret/i.test(x.name)))
})

test('venues: equal visits list the most recent first, then the name, then the identifier, and report the tie', () => {
  const data = recap([
    show(1, '2026-02-01T01:00:00Z', [going(ME)], { venue: 'Later', city: 'X' }),
    show(2, '2026-01-05T01:00:00Z', [going(ME)], { venue: 'Earlier', city: 'X' }),
  ])
  assert.equal(data.personal.venues.topVenue.name, 'Later')
  assert.equal(data.personal.venues.topVenue.tiedWith, 1)
  const sameNight = recap([
    show(1, '2026-02-01T01:00:00Z', [going(ME)], { venue: 'Zulu', city: 'X' }),
    show(2, '2026-02-01T01:00:00Z', [going(ME)], { venue: 'Alpha', city: 'Y', venue_id: vid(2) }),
    show(3, '2026-02-01T01:00:00Z', [going(ME)], { venue: 'Alpha', city: 'X', venue_id: vid(1) }),
  ], { venues: [{ id: vid(1), name: 'Alpha', city: 'X', image_url: null }, { id: vid(2), name: 'Alpha', city: 'Y', image_url: null }] })
  assert.deepEqual(sameNight.personal.venues.ranking.map((v) => v.venueId), [vid(1), vid(2), null])
})

// ---- Rankings and month coverage (Phase 8 refinement) -------------------------------------------------------------

test('rankings: competition ranks share a place and skip the next (1, 2, 2, 4)', () => {
  assert.deepEqual(competitionRanks([9, 7, 7, 5, 5, 5, 1], (n) => n), [1, 2, 2, 4, 4, 4, 7])
  assert.deepEqual(competitionRanks([], (n) => n), [])
  assert.deepEqual(competitionRanks([3, 3, 3], (n) => n), [1, 1, 1])
})

test('rankings: artist ties follow headlining, then support, then most recent, then name, then identifier', () => {
  // Every act below is seen twice. `billings` is [date, billing] per appearance.
  const acts = [
    ['Most headline', [['02-01', 'Headliner'], ['02-02', 'Headliner']]],
    ['One headline, one support', [['02-03', 'Headliner'], ['02-04', 'Support']]],
    ['One headline, newer', [['06-01', 'Headliner'], ['06-02', 'Local']]],
    ['Two support', [['02-05', 'Support'], ['02-06', 'Support']]],
    ['Local, recent', [['05-01', 'Local'], ['05-02', 'Local']]],
    ['Local, alpha', [['04-01', 'Local'], ['04-02', 'Local']]],
    ['Local, beta', [['04-01', 'Local'], ['04-02', 'Local']]],
  ]
  const shows = []
  const lineup = []
  let n = 0
  for (const [name, billings] of acts) for (const [date, billing] of billings) {
    shows.push(show(++n, `2026-${date}T01:00:00Z`, [going(ME)]))
    // A second entry for the same act on the same night adds no credit and keeps the higher billing.
    lineup.push(line(n, 0, name, null, billing), line(n, 1, ` ${name.toUpperCase()} `, null, 'Local'))
  }
  const ranking = recap(shows, { lineup }).personal.artists.ranking
  assert.deepEqual(ranking.map((a) => a.name), acts.map(([name]) => name))
  assert.ok(ranking.every((a) => a.count === 2 && a.rank === 1), 'order never changes a count or a rank')
  assert.deepEqual(ranking[0].positions, { Headliner: 2, Support: 0, Local: 0 })
  assert.deepEqual(rankArtists([...ranking].reverse()).map((a) => a.key), ranking.map((a) => a.key), 'the order does not depend on input order')
  // Inside a billing view the count is that billing's and so is every tie-break: one Local night comes after two,
  // however much else the artist was seen.
  assert.deepEqual(rankArtists(ranking, 'Local').map((a) => [a.name, a.count]),
    [['Local, recent', 2], ['Local, alpha', 2], ['Local, beta', 2], ['One headline, newer', 1]])
})

test('rankings: the full artist ranking is kept, and views rank by billing', () => {
  const shows = []
  const lineup = []
  // Nova: 2 shows (headliner). Ash and Zed: 1 show each; Zed headlined, Ash supported. Beck: 1 show, local.
  // Twenty extra one-off supports: the ranking is never cut to a top N.
  shows.push(show(1, '2026-02-01T01:00:00Z', [going(ME)]), show(2, '2026-02-02T01:00:00Z', [going(ME)]))
  lineup.push(line(1, 0, 'Nova', aid(1)), line(2, 0, 'Nova', aid(1)), line(1, 1, 'Ash', aid(2), 'Support'), line(2, 1, 'Zed', aid(3)),
    line(2, 2, 'Beck', null, 'Local'))
  for (let i = 0; i < 20; i++) {
    shows.push(show(10 + i, `2026-03-${String(i + 1).padStart(2, '0')}T01:00:00Z`, [going(ME)]))
    lineup.push(line(10 + i, 0, `Extra ${String(i).padStart(2, '0')}`, null, 'Support'))
  }
  const ranking = recap(shows, { lineup, artists: [
    { id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: null },
    { id: aid(2), artist_name: 'Ash', disambiguation: null, image_url: null },
    { id: aid(3), artist_name: 'Zed', disambiguation: null, image_url: null },
  ] }).personal.artists.ranking
  assert.equal(ranking.length, 24, 'every artist of the year')
  assert.deepEqual(ranking.slice(0, 3).map((a) => [a.name, a.rank]), [['Nova', 1], ['Zed', 2], ['Extra 19', 2]],
    'Zed headlined, so lists first at the shared rank; then the most recent support act')
  assert.equal(ranking.findIndex((a) => a.name === 'Ash'), 22, 'seen longest ago among the support acts')
  assert.ok(ranking.slice(1).every((a) => a.rank === 2), 'all one-show artists share 2nd')
  assert.equal(ranking.find((a) => a.name === 'Beck').confirmed, false, 'unresolved entries stay marked')
  const support = rankArtists(ranking, 'Support')
  assert.equal(support.length, 21)
  assert.deepEqual(support.slice(0, 2).map((a) => a.name), ['Extra 19', 'Extra 18'], 'one billing lists the most recent first')
  assert.ok(support.every((a) => a.rank === 1))
  assert.deepEqual(rankArtists(ranking, 'Local').map((a) => [a.name, a.count, a.rank]), [['Beck', 1, 1]])
  assert.deepEqual(rankArtists(ranking, 'Headliner').map((a) => [a.name, a.count, a.rank]), [['Nova', 2, 1], ['Zed', 1, 2]])
  assert.deepEqual(rankArtists(ranking).map((a) => a.key), ranking.map((a) => a.key), 'the All view is the stored order')
})

test('month coverage: the current year divides by the months begun, a finished year by twelve, a future year by none', () => {
  const shows = [show(1, '2026-02-01T01:00:00Z', [going(ME)]), show(2, '2026-03-01T01:00:00Z', [going(ME)]), show(3, '2026-05-01T01:00:00Z', [going(ME)])]
  const current = recap(shows)
  assert.equal(current.complete, false)
  assert.equal(current.monthsCovered, 6, 'January to June at June 15')
  assert.equal(current.personal.avgPerMonth, 3 / 6)
  const finished = recap(shows, { now: new Date('2027-01-02T12:00:00Z') })
  assert.equal(finished.complete, true)
  assert.equal(finished.monthsCovered, 12)
  assert.equal(finished.personal.avgPerMonth, 3 / 12)
  // New Year's Eve 11 PM Eastern is still the old year: December is begun, the year not yet complete.
  const lastNight = recap(shows, { now: new Date('2027-01-01T04:00:00Z') })
  assert.deepEqual([lastNight.complete, lastNight.monthsCovered], [false, 12])
  const future = buildRecap({ year: 2027, viewerId: ME, now: NOW, shows: [], lineup: [], artists: new Map(), venues: new Map(), members })
  assert.deepEqual([future.complete, future.monthsCovered, future.personal.avgPerMonth], [false, 0, 0])
})

// ---- Community and leaderboard -------------------------------------------------------------------------------------

test('leaderboard: equal totals share a rank; the order and highlights are stable; ties are reported', () => {
  const data = recap([
    show(1, '2026-01-10T01:00:00Z', [going(ME), going(OTHER), going(THIRD)]),
    show(2, '2026-02-10T01:00:00Z', [going(ME), going(OTHER)]),
    show(3, '2026-03-10T01:00:00Z', [going(THIRD)]),
  ])
  const ranks = data.community.leaderboard.map((e) => [e.displayName, e.totalShows, e.rank])
  assert.deepEqual(ranks, [['Avery', 2, 1], ['Blake', 2, 1], ['Casey', 2, 1]])
  assert.deepEqual(data.personal.rank, { position: 1, total: 3, tiedWith: 2 })
  assert.equal(data.community.mostActive.tiedWith, 2)
  assert.equal(data.community.mostPeopleInOneShow.show.id, sid(1))
  assert.equal(data.community.mostPeopleInOneShow.count, 3)
  assert.equal(data.community.averagePerAttendee, 2)

  const later = recap([
    show(1, '2026-01-10T01:00:00Z', [going(ME), going(OTHER)]),
    show(2, '2026-02-10T01:00:00Z', [going(OTHER)]),
    show(3, '2026-03-10T01:00:00Z', [going(THIRD), going(OTHER)]),
  ])
  assert.deepEqual(later.community.leaderboard.map((e) => e.rank), [1, 2, 2], 'competition ranking: 1, 2, 2')
  assert.deepEqual(later.personal.rank, { position: 2, total: 3, tiedWith: 1 })
})

test('leaderboard: members link by account; unclaimed history and members without a profile are never linked', () => {
  const data = recap([show(1, '2026-01-10T01:00:00Z', [
    going(ME), going(OTHER), going(NO_PROFILE),
    { user_id: null, name: '  Legacy Lee ', status: 'going' },
    { user_id: null, name: 'Legacy Lee', status: 'going' },
  ])])
  const byName = Object.fromEntries(data.community.leaderboard.map((e) => [e.displayName, e]))
  assert.equal(memberPath(byName.Avery), '/member/avery')
  assert.equal(byName.Blake.userId, OTHER)
  assert.equal(memberPath(byName.Blake), `/member/id/${OTHER}`, 'no username yet: the stable UUID route')
  assert.equal(byName.Member.userId, null, 'an account without a profile is not linked')
  assert.equal(byName['Legacy Lee'].userId, null)
  assert.equal(byName['Legacy Lee'].historical, true)
  assert.equal(byName['Legacy Lee'].totalShows, 1)
  assert.equal(data.community.leaderboard.filter((entry) => entry.displayName === 'Legacy Lee').length, 2,
    'different stored historical identities can have identical display text')
  assert.equal(data.community.attendees, 5)
})

test('community: streaks, solos and diversity follow each member; the trend chart lists at most eight', () => {
  const shows = []
  let n = 0
  for (const month of [1, 2, 3]) shows.push(show(++n, `2026-0${month}-10T01:00:00Z`, [going(ME)]))
  shows.push(show(++n, '2026-05-10T01:00:00Z', [going(OTHER)]))
  for (let i = 0; i < 9; i++) shows.push(show(++n, '2026-04-10T01:00:00Z', [going(`20000000-0000-4000-8000-0000000001${String(i).padStart(2, '0')}`)]))
  const data = recap(shows)
  assert.equal(data.community.biggestStreak.member.userId, ME)
  assert.equal(data.community.biggestStreak.streak, 3)
  assert.equal(data.personal.solos, 3)
  assert.equal(data.community.mostSolos.member.userId, ME)
  assert.equal(data.community.monthlyData.length, 8)
  assert.ok(data.community.monthlyData.every((series) => series.color.startsWith('var(--')), 'series colours are theme tokens')
})

test('privacy: a recap carries no amount, expense, ticket, badge, email or authentication field', () => {
  const data = recap([show(1, '2026-01-10T01:00:00Z', [going(ME), going(OTHER)])])
  const keys = new Set()
  const walk = (value) => {
    if (Array.isArray(value)) value.forEach(walk)
    else if (value && typeof value === 'object') for (const [key, inner] of Object.entries(value)) { keys.add(key); walk(inner) }
  }
  walk(data)
  for (const key of keys) assert.doesNotMatch(key, /cost|spend|amount|price|ticket|badge|email|auth|role|admin/i, key)
})

test('artwork flyers: only the member\x27s own attended shows, trusted addresses, oldest first', async () => {
  const { blobHostForStore, TRUSTED_BLOB_STORE_IDS } = await import('../../lib/blob-store.ts')
  const poster = (n) => `https://${blobHostForStore(TRUSTED_BLOB_STORE_IDS[0])}/posters/${n}.jpg`
  const data = recap([
    show(1, '2026-03-10T01:00:00Z', [going(ME)], { poster_url: poster('march') }),
    show(2, '2026-01-10T01:00:00Z', [going(ME), going(OTHER)], { poster_url: poster('january') }),
    show(3, '2026-02-10T01:00:00Z', [going(OTHER)], { poster_url: poster('not-mine') }),
    show(4, '2026-02-11T01:00:00Z', [{ user_id: ME, name: null, status: 'maybe' }], { poster_url: poster('maybe') }),
    show(5, '2026-07-10T01:00:00Z', [going(ME)], { poster_url: poster('upcoming') }),
    show(6, '2026-04-10T01:00:00Z', [going(ME)], { poster_url: 'https://example.com/untrusted.jpg' }),
    show(7, '2026-05-10T01:00:00Z', [going(ME)]),
  ])
  assert.deepEqual(data.personal.flyers, [poster('january'), poster('march')])
  // The one poster in the community view is the biggest turnout's (Group highlights); no list of anyone's shows is there.
  const { mostPeopleInOneShow: turnout, ...community } = data.community
  assert.deepEqual([turnout.show.title, turnout.count, turnout.show.poster], ['Show 2', 2, poster('january')])
  assert.doesNotMatch(JSON.stringify(community), /posters/)
})

test('attended shows: one entry for each show counted, in order, with what its poster and the highlights need', async () => {
  const { blobHostForStore, TRUSTED_BLOB_STORE_IDS } = await import('../../lib/blob-store.ts')
  const poster = `https://${blobHostForStore(TRUSTED_BLOB_STORE_IDS[0])}/posters/one.jpg`
  const shows = [
    show(3, '2026-03-11T01:00:00Z', [going(ME), going(OTHER)], { festival: true, venue: 'TBA' }),
    show(1, '2026-01-10T01:00:00Z', [going(ME)], { poster_url: poster, venue_id: vid(1) }),
    show(2, '2026-01-10T20:00:00Z', [going(ME), going(OTHER)], { poster_url: 'https://example.com/untrusted.jpg' }),
    show(4, '2026-04-11T01:00:00Z', [going(OTHER)]),
  ]
  const lineup = [
    line(1, 0, 'Main Act', aid(1)), line(1, 1, 'Opener', null, 'Support'), line(1, 2, 'Missed', null, 'Local'),
    line(2, 0, 'First Billed', null, null), line(2, 1, 'Second Billed', null, null),
    line(3, 0, 'Day Headliner'), line(3, 1, 'Early Set', null, 'Support'),
  ].map((row, id) => ({ ...row, id: `line-${id}` }))
  const data = buildRecap({
    year: 2026, viewerId: ME, now: NOW, shows, lineup, members,
    artists: new Map([[aid(1), { id: aid(1), artist_name: 'Main Act', disambiguation: null, image_url: null }]]),
    venues: new Map([[vid(1), { id: vid(1), name: 'The Named Hall', city: 'Boston', image_url: null }]]),
    overrides: new Map([[sid(1), new Map([[ME, new Set(['line-0', 'line-1'])]])]]),
  })
  const mine = data.personal.shows
  assert.equal(mine.length, data.personal.totalShows, 'two shows on one day are two entries')
  assert.deepEqual(mine.map((entry) => [entry.id, entry.venue, entry.poster, entry.festival, entry.solo, entry.acts]), [
    [sid(1), 'The Named Hall', poster, false, true, ['Opener']],
    [sid(2), 'Fixture Hall', null, false, false, ['Second Billed']],
    [sid(3), '', null, true, false, ['Day Headliner', 'Early Set']],
  ])
  assert.equal(mine.filter((entry) => entry.solo).length, data.personal.solos)
  const { showMonth } = await import('../../lib/show-calendar.ts')
  const byMonth = new Array(12).fill(0)
  for (const entry of mine) byMonth[showMonth(entry.dateTime)]++
  assert.deepEqual(byMonth, data.personal.monthlyCounts, 'the poster months hold exactly the counted shows')
  for (const venue of data.personal.venues.ranking) assert.equal(mine.filter((entry) => entry.venueKey === venue.key).length, venue.count)
})

// ---- Story ---------------------------------------------------------------------------------------------------------

const storyFixture = (overrides = {}) => {
  const data = recap([
    show(1, '2026-01-10T01:00:00Z', [going(ME), going(OTHER)], { venue_id: vid(1) }),
    show(2, '2026-02-10T01:00:00Z', [going(ME)], { venue: 'Old Barn', city: 'Salem' }),
    show(3, '2026-03-10T01:00:00Z', [going(OTHER)]),
  ], {
    lineup: [line(1, 0, 'Nova', aid(1)), line(2, 0, 'Nova', aid(1))],
    artists: [{ id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: SPOTIFY_IMAGE }],
    venues: [{ id: vid(1), name: 'The Hall', city: 'Boston', image_url: null }],
  })
  return toStoryRecap(data, { id: ME, displayName: 'Blake' }, overrides.badges ?? [
    { key: 'first_show', name: 'First Show', description: 'Attend a show' },
    { key: 'merch_big_spender', name: 'Big Spender', description: 'Spend a lot' },
    { key: 'merch_whale', name: 'Whale', description: 'Spend even more' },
  ])
}

test('story: the comparison marks the member by account, even when another member has the same display name', () => {
  const story = storyFixture()
  assert.deepEqual(story.leaderboard.map((e) => [e.displayName, e.isCurrentUser]), [['Avery', true], ['Blake', false]],
    'the viewer is shown as "Blake" here, but only the account decides who is "you"')
  const slide = buildRecapSlides(story).find((s) => s.id === 'comparison')
  assert.equal(slide.entries.filter((e) => e.isCurrentUser).length, 1)
})

test('story: spend badges never reach a slide; other badges do', () => {
  const story = storyFixture()
  assert.deepEqual(story.badges.map((b) => b.key), ['first_show'])
  const badges = buildRecapSlides(story).find((s) => s.id === 'badges')
  assert.deepEqual(badges.items.map((i) => i.name), ['First Show'])
  const secret = toStoryRecap(recap([]), { id: ME, displayName: 'Avery' }, [{ key: 'night_owl', name: 'Night Owl', description: 'x', secret: true }])
  assert.deepEqual(secret.badges, [{ key: 'night_owl', name: 'Night Owl', description: 'x', secret: true, artworkKey: 'night_owl' }], 'the owner\'s own secret badge is marked, not hidden')
})

test('earned secret medals keep the gold frame with a configured image or artist photo', async () => {
  const { AchievementMedal } = await import('../../components/achievements/AchievementMedal.tsx')
  const secretArtwork = {
    kind: 'merch',
    customUrl: 'https://i.scdn.co/image/fixture-configured',
    photoUrl: 'https://i.scdn.co/image/fixture-artist',
  }
  const medal = (secret, artwork) => renderToStaticMarkup(createElement(AchievementMedal, {
    size: 96, secret, secretArtwork: artwork,
  }))
  const configured = medal('earned', secretArtwork)
  assert.match(configured, /class="achievement-medal-art"[^>]+secret-earned\.webp/)
  assert.match(configured, /class="achievement-medal-face"[^>]+fixture-configured/)
  assert.match(configured, /class="achievement-medal-merch"/)
  assert.doesNotMatch(configured, /fixture-artist/)
  assert.match(medal('earned', { ...secretArtwork, customUrl: null }), /class="achievement-medal-face"[^>]+fixture-artist/)
  assert.doesNotMatch(medal('earned', { kind: 'artist' }), /achievement-medal-face/)
  assert.doesNotMatch(medal('locked', secretArtwork), /fixture-configured|fixture-artist|achievement-medal-merch/)
})

test('story: nine representative medals, highest tier per track and total before preview selection', () => {
  const regular = ['shows_5', 'shows_50', 'night_owl', 'festival_debut', 'artist_devotee', 'home_turf', 'social_butterfly', 'merch_limited', 'new_years_eve']
    .map((key) => ({ key, name: key, description: '' }))
  const photoUrl = 'https://i.scdn.co/image/synthetic-photo'
  const secrets = Array.from({ length: 12 }, (_, i) => ({
    key: `secret_fixture_${i}`, name: `Secret ${i}`, description: '', secret: true,
    secretArtwork: { kind: i === 1 ? 'merch' : 'artist', photoUrl },
  }))
  const story = (badges) => buildRecapSlides(toStoryRecap(recap([]), { id: ME, displayName: 'Avery' }, badges))
    .find((slide) => slide.kind === 'badges')
  const mixed = story([...secrets, ...regular])
  assert.equal(mixed.items.length, 9)
  assert.match(mixed.subtext, /^21 badges this year, 12 more/)
  assert.ok(mixed.items.some((item) => item.key === 'shows_50'))
  assert.ok(!mixed.items.some((item) => item.key === 'shows_5'))
  assert.ok(mixed.items.some((item) => item.key === 'festival_debut'))
  assert.ok(mixed.items.some((item) => item.key === 'night_owl'))
  assert.deepEqual(mixed.items.filter((item) => item.secret).map((item) => item.secretArtwork),
    [{ kind: 'artist', photoUrl }, { kind: 'merch', photoUrl }])
  assert.equal(story(secrets).items.length, 9)
  assert.equal(story(regular.slice(0, 2)).items.length, 1)
})

test('story: slide order, artwork with a fallback, and optional slides only with data behind them', () => {
  const story = storyFixture({ badges: [] })
  const slides = buildRecapSlides(story)
  assert.deepEqual(slides.map((s) => s.id), ['intro', 'total-shows', 'avg-per-month', 'busiest-month', 'monthly-trend', 'top-artist', 'top-venue', 'top-venues', 'comparison', 'outro'])
  assert.deepEqual(slides.map((s) => s.kind), ['intro', 'stat', 'stat', 'stat', 'chart', 'spotlight', 'spotlight', 'list', 'comparison', 'outro'],
    'each part of the year has its own composition')
  const artist = slides.find((s) => s.id === 'top-artist')
  assert.equal(artist.imageUrl, SPOTIFY_IMAGE)
  assert.equal(artist.round, true)
  assert.deepEqual(slides.find((s) => s.id === 'total-shows').art, [SPOTIFY_IMAGE], 'the total carries the year\'s artwork')
  assert.equal(slides.find((s) => s.id === 'top-venue').imageUrl, null, 'a venue without artwork falls back to its icon')
  assert.ok(slides.every((s) => s.srText && s.title), 'every slide has a screen-reader description')
  assert.ok(new Set(slides.map((s) => s.tone)).size === 5, 'slides step through the five tones')

  const sparse = buildRecapSlides({ ...story, topArtists: [], topVenue: null, topVenues: [], busiestMonth: null, monthlyCounts: new Array(12).fill(0), leaderboard: [], rank: null })
  assert.deepEqual(sparse.map((s) => s.id), ['intro', 'total-shows', 'avg-per-month', 'outro'], 'insufficient data plays a short, complete story')
})

test('story: sets are part of the wrap-up and the top artists page, and absent when unknown', () => {
  const base = storyFixture({ badges: [] })
  const story = { ...base, topArtists: ['A', 'B', 'C'].map((name, i) => ({ key: name, name, count: 3 - i, tied: false, imageUrl: null })) }
  const none = buildRecapSlides({ ...story, sets: 0 })
  assert.equal(none.find((s) => s.id === 'outro').facts.some((f) => f.label === 'Sets'), false)
  assert.doesNotMatch(none.find((s) => s.id === 'top-artists').subtext, /sets from/)
  const withSets = buildRecapSlides({ ...story, sets: 24 })
  const facts = withSets.find((s) => s.id === 'outro').facts
  assert.deepEqual(facts.slice(0, 3).map((f) => f.label), [facts[0].label, 'Sets', 'Artists'])
  assert.equal(facts.find((f) => f.label === 'Sets').value, '24')
  assert.match(withSets.find((s) => s.id === 'top-artists').subtext, new RegExp(`^24 sets from ${story.uniqueArtists} artists?$`))
})

test('story: a year in progress says so, and months not yet reached are future, not zero', () => {
  const story = storyFixture({ badges: [] })
  assert.deepEqual([story.complete, story.monthsCovered], [false, 6])
  const slides = buildRecapSlides(story)
  const chart = slides.find((s) => s.id === 'monthly-trend')
  assert.deepEqual(chart.data.map((d) => Boolean(d.future)), [false, false, false, false, false, false, true, true, true, true, true, true])
  assert.equal(chart.data[3].value, 0, 'April is a real zero')
  assert.doesNotMatch(chart.srText, /July/, 'months not yet reached are not read out as zeros')
  const average = slides.find((s) => s.id === 'avg-per-month')
  assert.match(average.subtext, /^Over 6 months so far/)
  assert.deepEqual(average.months.map((m) => m.future), chart.data.map((d) => Boolean(d.future)))
  assert.equal(slides.find((s) => s.id === 'outro').facts[0].label, 'Shows so far')
  const finished = buildRecapSlides({ ...story, complete: true, monthsCovered: 12 })
  assert.ok(finished.find((s) => s.id === 'monthly-trend').data.every((d) => !d.future))
  assert.equal(finished.find((s) => s.id === 'outro').facts[0].label, 'Shows')
})

test('story: ties are named as ties on the spotlight, the lists, the comparison and the wrap-up card', () => {
  const story = storyFixture({ badges: [] })
  const slides = buildRecapSlides(story)
  // Avery and Blake both went to two shows; The Hall and Old Barn one visit each.
  assert.deepEqual(story.rank, { position: 1, total: 2, tiedWith: 1 })
  assert.equal(slides.find((s) => s.id === 'comparison').headline, 'Tied 1st')
  assert.equal(slides.find((s) => s.id === 'top-venue').title, 'Tied for top venue')
  assert.ok(slides.find((s) => s.id === 'top-venues').items.every((i) => !('rank' in i)), 'a member\'s own list carries no rank')
  const outro = slides.find((s) => s.id === 'outro')
  assert.ok(!outro.facts.some((f) => f.label === 'Rank') && !/rank/i.test(outro.srText), 'the wrap-up card leaves the rank to the comparison')
  assert.equal(slides.find((s) => s.id === 'top-artist').title, 'Your most seen artist', 'Nova alone leads')
  const tiedArtists = buildRecapSlides({ ...story, topArtists: [
    { key: 'a', name: 'Ash', count: 2, tied: true, imageUrl: null },
    { key: 'b', name: 'Beck', count: 2, tied: true, imageUrl: null },
    { key: 'c', name: 'Cole', count: 1, tied: false, imageUrl: null },
  ] })
  assert.equal(tiedArtists.find((s) => s.id === 'top-artist').title, 'Tied for most seen')
  assert.deepEqual(tiedArtists.find((s) => s.id === 'top-artists').items.map((i) => [i.label, i.value, i.rank]),
    [['Beck', '2 shows', undefined], ['Cole', '1 show', undefined]])
  assert.match(formatRecapSummary(story), /Top venue: .+ \(1 visit, tied\)/)
})

test('QA-008 (FC-048): tied busiest months are shown as ties on the story, chart, wrap-up and summary; the earliest is named first', () => {
  // January and May (non-consecutive) both have three shows; the May show at 10 PM EDT on May 31 is still May.
  const at = (n, iso) => show(n, iso, [going(ME)])
  const shows = [
    at(1, '2026-01-03T01:00:00Z'), at(2, '2026-01-10T01:00:00Z'), at(3, '2026-01-17T01:00:00Z'),
    at(4, '2026-03-10T01:00:00Z'),
    at(5, '2026-05-02T01:00:00Z'), at(6, '2026-05-09T01:00:00Z'), at(7, '2026-06-01T02:00:00Z'),
  ]
  const data = recap(shows)
  assert.deepEqual(data.personal.monthlyCounts.slice(0, 6), [3, 0, 1, 0, 3, 0], 'Eastern months: the 10 PM May 31 show is May')
  assert.deepEqual([data.personal.busiestMonth.month, data.personal.busiestMonth.tiedWith], ['January', 1])
  const story = toStoryRecap(data, { id: ME, displayName: 'Avery' }, [])
  assert.deepEqual(story.busiestMonth.tiedMonths, ['May'])
  const slides = buildRecapSlides(story)
  const busiest = slides.find((s) => s.id === 'busiest-month')
  assert.equal(busiest.headline, 'January')
  assert.match(busiest.subtext, /^3 shows · tied with May\./)
  assert.match(busiest.srText, /tied with May/)
  // "January carried the year" would credit a tie to one month.
  assert.doesNotMatch(slides.find((s) => s.id === 'monthly-trend').subtext, /^January carried/)
  assert.equal(getMonthlyChartCopy([5, 1, 1, 1, 5, 1], 'January', ['May']).subtext, 'January and May carried the year')
  assert.equal(getMonthlyChartCopy([5, 1, 1, 1, 2, 1], 'January').subtext, 'January carried the year', 'a single peak is unchanged')
  assert.doesNotMatch(getMonthlyChartCopy([7, 1, 7, 1, 7, 1, 1, 1, 1, 1], 'January', ['March', 'May']).subtext, /carried the year/)
  assert.deepEqual(slides.find((s) => s.id === 'outro').facts.find((f) => f.label === 'Busiest month'), { label: 'Busiest month', value: 'January (tied)' })
  assert.match(formatRecapSummary(story), /Busiest month: January \(tied\)/)

  // Three or more months on the same count: counted, never credited to one month.
  const three = recap([...shows, at(8, '2026-03-11T01:00:00Z'), at(9, '2026-03-12T01:00:00Z')])
  const threeStory = toStoryRecap(three, { id: ME, displayName: 'Avery' }, [])
  assert.deepEqual(threeStory.busiestMonth.tiedMonths, ['March', 'May'])
  const threeSlides = buildRecapSlides(threeStory)
  assert.match(threeSlides.find((s) => s.id === 'busiest-month').subtext, /tied with March and May\./)
  assert.doesNotMatch(threeSlides.find((s) => s.id === 'monthly-trend').subtext, /carried the year/)

  // No tie: unchanged wording.
  const single = toStoryRecap(recap(shows.slice(0, 4)), { id: ME, displayName: 'Avery' }, [])
  assert.deepEqual([single.busiestMonth.tiedWith, single.busiestMonth.tiedMonths], [0, []])
  assert.doesNotMatch(buildRecapSlides(single).find((s) => s.id === 'busiest-month').subtext, /tied/)
  assert.doesNotMatch(formatRecapSummary(single), /Busiest month: January \(tied\)/)
})

test('story: the shareable summary carries attendance only, never an amount', () => {
  const story = storyFixture()
  const summary = formatRecapSummary(story)
  assert.equal(summary, generateCopySummary(story))
  assert.match(summary, /^My 2026 concert recap so far:/)
  assert.match(summary, /I went to 2 shows \(avg 0\.3\/month over 6 months\)/)
  assert.match(summary, /Venues: 2/)
  assert.match(summary, /Most seen artist: Nova \(\d+ shows?\)/)
  assert.match(summary, /Ranked 1st \(tied\) out of 2 attendees/)
  assert.match(formatRecapSummary({ ...story, complete: true, rank: { position: 1, total: 2, tiedWith: 0 } }), /^My 2026 concert recap:[\s\S]*Ranked 1st out of 2/)
  assert.doesNotMatch(summary, /\$|spend|merch|badge/i)
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd'])
})

// ---- Story player --------------------------------------------------------------------------------------------------

async function withPlayer(t, { reducedMotion = false, recap = storyFixture() } = {}, run) {
  const matchMedia = (query) => ({ matches: reducedMotion && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  const { window, restore } = installDom()
  window.matchMedia = matchMedia
  // Radix dispatches CustomEvent and FocusEvent: they must be jsdom's, not Node's.
  const extra = {
    matchMedia, DocumentFragment: window.DocumentFragment, CustomEvent: window.CustomEvent, FocusEvent: window.FocusEvent,
    MouseEvent: window.MouseEvent, requestAnimationFrame: (cb) => setTimeout(cb, 0), cancelAnimationFrame: (id) => clearTimeout(id),
  }
  const saved = Object.keys(extra).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)])
  for (const [key, value] of Object.entries(extra)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true })
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: new Date('2026-06-15T16:00:00Z') })
  const { createRoot } = await import('react-dom/client')
  const { RecapStoryPlayer } = await import('../../components/recap/stories/RecapStoryPlayer.tsx')
  const closed = []
  const container = window.document.getElementById('root')
  const reactRoot = createRoot(container)
  const { ToastProvider } = await import('../../components/ui/toast.tsx')
  const show = (story) => act(async () => { reactRoot.render(createElement(ToastProvider, null, createElement(RecapStoryPlayer, { recap: story, onClose: () => closed.push(true) }))) })
  try {
    await show(recap)
    const doc = window.document
    const counter = () => doc.querySelector('.story-counter').textContent.replace(/\s+/g, '')
    const button = (name) => [...doc.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent.trim() === name)
    const press = async (name) => { await act(async () => { button(name).dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }) }
    const key = async (k) => { await act(async () => { doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true })) }) }
    const tick = async (ms) => { await act(async () => { mock.timers.tick(ms) }) }
    await run({ doc, counter, button, press, key, tick, closed, show })
  } finally {
    await act(async () => reactRoot.unmount())
    mock.timers.reset()
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
    restore()
  }
}

test('player: Previous, Next, keyboard and Done navigate; Previous is disabled on the first slide; focus starts on Next', async (t) => {
  await withPlayer(t, {}, async ({ doc, counter, button, press, key, closed }) => {
    assert.ok(doc.querySelector('[role="dialog"]'), 'a modal dialog')
    assert.equal(counter(), '1/11')
    assert.equal(button('Previous').disabled, true)
    assert.equal(doc.activeElement, button('Next'))
    await press('Next')
    assert.equal(counter(), '2/11')
    await key('ArrowRight')
    assert.equal(counter(), '3/11')
    await key('ArrowLeft')
    await press('Previous')
    assert.equal(counter(), '1/11')
    assert.match(doc.querySelector('[role="dialog"] [aria-live="polite"]').textContent, /Slide 1 of 11/)
    for (let i = 0; i < 10; i++) await press('Next')
    assert.equal(counter(), '11/11')
    assert.ok(button('Copy summary'), 'the outro keeps Copy summary')
    assert.deepEqual(closed, [])
    await press('Done')
    assert.deepEqual(closed, [true], 'Done on the last slide closes')
  })
})

test('player: it auto-advances, pauses with the button or K, stops on the last slide and closes with Close', async (t) => {
  await withPlayer(t, {}, async ({ counter, button, press, key, tick, closed }) => {
    assert.ok(button('Pause story'))
    await tick(6100)
    assert.equal(counter(), '2/11', 'advanced after the slide duration')
    await press('Pause story')
    await tick(20000)
    assert.equal(counter(), '2/11', 'paused')
    await key('k')
    assert.ok(button('Pause story'), 'K resumes')
    for (let i = 0; i < 12; i++) await tick(10100)
    assert.equal(counter(), '11/11')
    assert.ok(button('Replay story'), 'playback stopped on the last slide instead of closing')
    assert.deepEqual(closed, [])
    await press('Close story')
    assert.deepEqual(closed, [true])
  })
})

test('player: reduced motion opens paused and never advances on its own', async (t) => {
  await withPlayer(t, { reducedMotion: true }, async ({ doc, counter, button, tick }) => {
    assert.ok(button('Play story'), 'opens paused')
    await tick(30000)
    assert.equal(counter(), '1/11')
    assert.ok(doc.querySelector('[data-reduced-motion]'))
  })
})

test('player: a story wears the colours of the year it tells, whatever the theme, and All time wears the theme\'s', async (t) => {
  const { recapColorsFor } = await import('../../lib/artwork/recap/colors.ts')
  const story = storyFixture()
  t.after(() => { delete globalThis.recapStoryTheme })
  await withPlayer(t, { recap: story }, async ({ doc, press, show }) => {
    const worn = () => ['--story-ink', '--story-hue', '--story-light', '--story-accent'].map((name) => doc.querySelector('.story-frame').style.getPropertyValue(name))
    const year = (value) => { const { wall, lineup } = recapColorsFor(value, 'monochrome'); return [wall.ground, wall.accent, lineup.ground, lineup.alt].sort() }
    const first = worn()
    assert.equal(story.year, 2026)
    assert.deepEqual([...first].sort(), year(2026))
    await press('Next')
    assert.deepEqual(worn(), first, 'every slide of a story has the same palette')
    for (const theme of ['prism', 'crimson']) {
      globalThis.recapStoryTheme = theme
      await show({ ...story })
      assert.deepEqual(worn(), first, `2026 does not follow ${theme}`)
      await show({ ...story, year: 2024 })
      assert.deepEqual([...worn()].sort(), year(2024), 'another year brings its own colours')
      await show({ ...story, year: 'all' })
      const { wall, lineup } = recapColorsFor('all', theme)
      assert.deepEqual(worn().slice(0, 3), [wall.ground, wall.accent, lineup.ground], `All time follows ${theme}`)
    }
  })
})

test('source: the story CSS removes entrance and progress animation under reduced motion, and has no emoji', () => {
  const css = readFileSync(new URL('components/recap/stories/story.css', root), 'utf8')
  const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'))
  assert.match(reduced, /\.story-anim,\s*\.story-bar-fill\s*\{\s*animation: none;/)
  assert.match(reduced, /\.story-progress-fill,\s*\.story-frame\s*\{\s*transition: none;/)
  for (const file of ['buildRecapSlides.ts', 'StorySlideView.tsx', 'RecapStoryPlayer.tsx']) {
    const source = readFileSync(new URL(`components/recap/stories/${file}`, root), 'utf8')
    assert.doesNotMatch(source, /\p{Extended_Pictographic}/u, `${file} has no emoji`)
  }
})

test('source: the Recap route reads no expense, ticket or badge table and keeps explicit projections', () => {
  const source = readFileSync(new URL('app/api/recap/route.ts', root), 'utf8')
  assert.doesNotMatch(source, /show_costs|show_ticket|user_badges|merch_items|select\(\s*['"`]\*/)
  assert.match(source, /Cache-Control', 'private, no-store'/)
  assert.match(source, /getActiveMember/)
  assert.doesNotMatch(source, /createSupabaseAdminClient|lib\/db/)
})

// ---- MAINT-14: All-Time Recap -------------------------------------------------------------------------------------

const lifetime = (shows, { lineup = [], artists = [], venues = [], overrides = undefined, viewerId = ME, now = NOW } = {}) => buildLifetimeRecap({
  viewerId, now, shows, lineup, overrides,
  artists: new Map(artists.map((a) => [a.id, a])),
  venues: new Map(venues.map((v) => [v.id, v])),
  members,
})

test('availableYears: Eastern years with started shows plus current year, newest first', () => {
  const years = availableYears([
    show(1, '2020-01-01T02:00:00Z', []), // Dec 31, 2019 9 PM EST -> 2019
    show(2, '2024-05-01T01:00:00Z', []),
    show(3, '2027-01-01T01:00:00Z', []), // future at NOW -> excluded
  ], NOW)
  assert.deepEqual(years, [2026, 2024, 2019])
})

test('lifetime: cross-year streaks, breaks, back-to-back, zero years, milestones and ties', () => {
  const shows = [
    // 2023-12-31 9 PM EST -> 2023; 2024-01-01 9 PM EST -> 2024 (back-to-back across New Year!)
    show(1, '2024-01-01T02:00:00Z', [going(ME)]), // Dec 31, 2023
    show(2, '2024-01-02T02:00:00Z', [going(ME)]), // Jan 1, 2024
    show(3, '2024-02-10T01:00:00Z', [going(ME)]), // Feb 2024 -> 3-month streak (Dec 2023 - Feb 2024)
    // 2025 has zero shows for ME, but OTHER attends one
    show(4, '2025-06-10T01:00:00Z', [going(OTHER)]),
    // Second 3-month streak in 2025-11 to 2026-01 (tied with Dec 2023 - Feb 2024!)
    show(5, '2025-11-10T01:00:00Z', [going(ME)]),
    show(6, '2025-12-10T01:00:00Z', [going(ME)]),
    show(7, '2026-01-10T01:00:00Z', [going(ME)]),
    show(8, '2026-01-12T01:00:00Z', [going(ME)]), // Jan 2026 has 2 shows -> busiest month
  ]
  const data = lifetime(shows, {
    now: new Date('2026-06-15T16:00:00Z'),
    lineup: [line(1, 0, 'Nova', aid(1)), line(5, 0, 'Nova', aid(1)), line(7, 0, 'Nova', aid(1))],
    artists: [{ id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: SPOTIFY_IMAGE }],
  })
  assert.equal(data.year, 'all')
  assert.equal(data.currentYear, 2026)
  assert.deepEqual(data.personal.years, [
    { year: 2023, count: 1 },
    { year: 2024, count: 2 },
    { year: 2025, count: 2 },
    { year: 2026, count: 2 },
  ])
  assert.equal(data.personal.activeYears, 4)
  // 2024, 2025, 2026 each have 2 shows -> earliest (2024) named, 2025 and 2026 in ties
  assert.deepEqual(data.personal.busiestYear, { year: 2024, count: 2, ties: [2025, 2026] })
  // Jan 2026 has 2 shows (never combined with Jan 2024)
  assert.deepEqual(data.personal.busiestMonth, { year: 2026, monthIndex: 0, count: 2, ties: [] })
  assert.deepEqual(data.personal.streak, {
    months: 3, from: { year: 2023, monthIndex: 11 }, to: { year: 2024, monthIndex: 1 }, tiedWith: 1,
  })
  assert.equal(data.personal.backToBack.count, 1)
  assert.deepEqual(data.personal.backToBack.runs, [['2023-12-31', '2024-01-01']])
  assert.ok(data.personal.longestGap.days > 600, 'break crosses 2024 -> 2025')
  assert.deepEqual(data.personal.milestones.map((m) => [m.n, m.show.id]), [[1, sid(1)], [5, sid(6)]])
  assert.equal(data.personal.artists.unique.total, 1, 'cross-year artist deduplicated')
  assert.equal(data.personal.artists.ranking[0].count, 3)
  assert.ok(!('avgPerMonth' in data.personal))
  assert.ok(!('monthsCovered' in data))
  // Community includes 2025 zero-show for ME, and yearlyData spans 2023..2026
  assert.deepEqual(data.community.years.map((y) => y.year), [2023, 2024, 2025, 2026])
  assert.equal(data.community.biggestStreak.streak, 3)
})

test('lifetime: zero years included, selections, same-name artists and leaderboard tie-break', () => {
  const shows = [
    show(1, '2022-05-01T23:00:00Z', [going(ME), going(OTHER)]),
    show(2, '2022-05-02T23:00:00Z', [going(OTHER)]),
    show(3, '2024-03-01T01:00:00Z', [going(ME)]),
    show(4, '2024-04-01T01:00:00Z', [going(OTHER)]),
  ]
  const overrides = new Map([[sid(3), new Map([[ME, []]])]]) // ME explicitly saw nobody at show 3
  const data = lifetime(shows, {
    lineup: [
      line(1, 0, 'Echo', aid(1)),
      line(3, 0, 'Echo', aid(2)),
    ],
    artists: [
      { id: aid(1), artist_name: 'Echo', disambiguation: 'Band', image_url: null },
      { id: aid(2), artist_name: 'Echo', disambiguation: 'DJ', image_url: null },
    ],
    overrides,
  })
  assert.deepEqual(data.personal.years, [
    { year: 2022, count: 1 }, { year: 2023, count: 0 }, { year: 2024, count: 1 }, { year: 2025, count: 0 }, { year: 2026, count: 0 },
  ])
  assert.equal(data.personal.activeYears, 2)
  assert.equal(data.personal.artists.unique.total, 1, 'explicit empty selection on show 3 excludes Echo DJ')
  assert.equal(data.personal.artists.ranking[0].disambiguation, 'Band')
  // Leaderboard: OTHER has 3 shows (1st), ME has 2 shows (2nd)
  assert.deepEqual(data.community.leaderboard.map((e) => [e.displayName, e.totalShows, e.mostActiveMonthCount, e.rank]), [
    ['Blake', 3, 2, 1],
    ['Avery', 2, 1, 2],
  ])
  // Privacy: no financial or badge keys in LifetimeRecap
  const keys = new Set()
  const walk = (v) => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') for (const [k, inner] of Object.entries(v)) { keys.add(k); walk(inner) } }
  walk(data)
  for (const key of keys) assert.doesNotMatch(key, /cost|spend|amount|price|ticket|badge|email|auth|role|admin/i, key)
})

test('lifetime story & summary: slides, milestones, yearly badges xN, and no financial data', async () => {
  const { toAwards } = await import('../../lib/achievements/present.ts')
  const { blobHostForStore, TRUSTED_BLOB_STORE_IDS } = await import('../../lib/blob-store.ts')
  const host = blobHostForStore(TRUSTED_BLOB_STORE_IDS[0])
  const shows = Array.from({ length: 6 }, (_, i) =>
    show(i + 1, `${2023 + Math.floor(i / 2)}-${i % 2 === 0 ? '03' : '04'}-10T01:00:00Z`, [going(ME), going(OTHER)], {
      venue_id: vid(1),
      poster_url: `https://${host}/posters/m${i}.jpg`,
    }),
  )
  const data = lifetime(shows, {
    lineup: [line(1, 0, 'Nova', aid(1)), line(2, 0, 'Nova', aid(1)), line(3, 0, 'Ash', aid(2))],
    artists: [
      { id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: SPOTIFY_IMAGE },
      { id: aid(2), artist_name: 'Ash', disambiguation: null, image_url: null },
    ],
    venues: [{ id: vid(1), name: 'The Hall', city: 'Boston', image_url: null }],
  })
  const awards = toAwards([
    { badge_key: 'first_show', scope_year: null, unlocked_at: '2023-03-10T01:00:00Z' },
    { badge_key: 'shows_5', scope_year: null, unlocked_at: '2025-03-10T01:00:00Z' },
    { badge_key: 'yearly_warrior', scope_year: 2023, unlocked_at: '2023-12-31T01:00:00Z' },
    { badge_key: 'yearly_warrior', scope_year: 2024, unlocked_at: '2024-12-31T01:00:00Z' },
    { badge_key: 'merch_big_spender', scope_year: 2024, unlocked_at: '2024-06-01T01:00:00Z' },
  ])
  const story = toStoryRecap(data, { id: ME, displayName: 'Avery' }, awards)
  assert.equal(story.year, 'all')
  const slides = buildRecapSlides(story)
  assert.deepEqual(slides.map((s) => s.id), [
    'intro', 'total-shows', 'first-show', 'milestones', 'years', 'top-artist', 'top-artists', 'top-venue', 'badges', 'comparison', 'outro',
  ])
  assert.equal(slides[0].wordFigure, true)
  assert.equal(slides[0].year, 'All time')
  assert.equal(slides[2].frame, 'flyer')
  assert.equal(slides[3].items.length, 1, '5th show milestone beyond 1st')
  assert.equal(slides[4].byYear, true)
  const badgesSlide = slides.find((s) => s.id === 'badges')
  assert.ok(badgesSlide.items.some((i) => i.name === 'Year Warrior ×2'))
  assert.ok(!badgesSlide.items.some((i) => /spender/i.test(i.name)))
  const outro = slides.at(-1)
  assert.equal(outro.title, 'The story so far')
  assert.deepEqual(outro.facts.slice(-2), [{ label: 'Busiest year', value: '2023' }, { label: 'Since', value: '2023' }])

  const summary = formatRecapSummary(story)
  assert.match(summary, /^My all-time concert recap, so far \(since March 2023\):/)
  assert.match(summary, /I went to 6 shows\n/)
  assert.match(summary, /Busiest year: 2023 \(tied\)/)
  assert.doesNotMatch(summary, /avg|\/month|\$|spend|badge/i)
})

test('FC-048 QA-007: a venue without a picture gets its own street-plan mark in the story palette, not a plain pin', async () => {
  const { StorySlideView } = await import('../../components/recap/stories/StorySlideView.tsx')
  const { venuePlan } = await import('../../components/recap/stories/VenueMark.tsx')
  const venue = { id: 'top-venue', kind: 'spotlight', tone: 1, icon: 'map-pin', round: false, title: 'Top venue', name: 'Harbour Hall', detail: 'Port City', value: '4 visits', imageUrl: null }
  const markup = renderToStaticMarkup(createElement(StorySlideView, { slide: venue }))
  assert.match(markup, /class="story-venue-mark"/)
  assert.match(markup, /aria-hidden="true"/)
  assert.doesNotMatch(markup, /lucide-map-pin/, 'the plain pin icon is replaced')
  assert.doesNotMatch(markup, /https?:/, 'no map service or network image')
  // Stable per venue, distinct between venues, case and spacing ignored.
  assert.deepEqual(venuePlan('Harbour Hall'), venuePlan(' harbour hall '))
  assert.notDeepEqual(venuePlan('Harbour Hall'), venuePlan('Riverside Arena'))
  for (const name of ['Harbour Hall', 'Riverside Arena', 'A', '']) {
    const plan = venuePlan(name)
    assert.equal(plan.avenues.length, 2)
    assert.equal(plan.streets.length, 6)
    for (const line of [...plan.avenues, ...plan.streets]) assert.ok(Object.values(line).every(Number.isFinite), name)
  }
  // A picture still wins; an artist keeps its own icon fallback.
  assert.doesNotMatch(renderToStaticMarkup(createElement(StorySlideView, { slide: { ...venue, imageUrl: '/venue.webp' } })), /story-venue-mark/)
  assert.doesNotMatch(renderToStaticMarkup(createElement(StorySlideView, { slide: { ...venue, id: 'top-artist', icon: 'mic', round: true } })), /story-venue-mark/)
  // Palette variables only: the annual palettes and the all-time theme recolour it.
  const css = readFileSync(new URL('components/recap/stories/story.css', root), 'utf8')
  const rules = css.slice(css.indexOf('.story-spot-art .story-venue-mark'), css.indexOf('.story-venue-pin circle'))
  assert.doesNotMatch(rules, /#[0-9a-f]{3,8}\b|rgb\(/i, 'no fixed colours')
})
