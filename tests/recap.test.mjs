// Recap 2.0 (Phase 8): the shared calculation module, the story model and the story player. Synthetic fixtures only.
// The route itself (Eastern year window, attendance shared with Home and My Shows, spending privacy) is exercised
// against the PostgREST double in tests/attendance-finance.test.mjs; the page's states and owner-only panels in
// tests/route-states.test.mjs.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test, { mock } from 'node:test'
import { act, createElement } from 'react'
import { transpileTsx, stubResolution } from './helpers/tsx-loader.mjs'
import { installDom } from './helpers/jsdom-env.mjs'

const root = new URL('../', import.meta.url)
const reactUrl = JSON.stringify(import.meta.resolve('react'))
const stubs = {
  'next/image': `import { createElement } from ${reactUrl}
    export default function Image({ src, alt, onError }) { return createElement('img', { src: String(src), alt, onError }) }`,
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

const { buildRecap, showAttendees } = await import('../lib/recap-stats.ts')
const { memberPath } = await import('../lib/entities.ts')
const { toStoryRecap, buildRecapSlides, formatRecapSummary } = await import('../components/recap/stories/buildRecapSlides.ts')
const { generateCopySummary, ordinal } = await import('../components/recap/stories/recapCopy.ts')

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
  assert.equal(data.personal.artists.top.length, 1)
  assert.equal(data.personal.artists.top[0].count, 1)
  assert.equal(data.personal.artists.byPosition.Headliner[0].count, 1)
  assert.equal(data.personal.artists.byPosition.Support.length, 0)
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
  const top = data.personal.artists.top
  assert.equal(top.length, 2)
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
  const [first, second] = data.personal.artists.top
  assert.equal(first.confirmed, false, 'the two unresolved entries rank first, as their own row')
  assert.equal(first.count, 2)
  assert.equal(first.artistId, null, 'no link to a guessed identity')
  assert.equal(second.artistId, aid(1))
  assert.equal(second.count, 1)
  assert.deepEqual(data.personal.artists.unique, { confirmed: 1, unresolvedNames: 1, total: 2 })
  assert.equal(data.personal.artists.unresolvedEntries, 2)
  assert.equal(data.personal.artistDiversity, 2 / 3)
})

test('artists: a show without normalized lineup rows falls back to its lineup JSON, unresolved', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(ME)], {
    show_artists: [{ artist: 'Legacy Act', position: 'Headliner', image_url: SPOTIFY_IMAGE }, { artist: '  ', position: 'Local' }],
  })])
  assert.equal(data.personal.artists.top.length, 1)
  assert.equal(data.personal.artists.top[0].name, 'Legacy Act')
  assert.equal(data.personal.artists.top[0].artistId, null)
  assert.equal(data.personal.artists.top[0].imageUrl, SPOTIFY_IMAGE)
})

test('artists: identity artwork wins; untrusted lineup artwork is never used', () => {
  const data = recap([show(1, '2026-02-01T01:00:00Z', [going(ME)], {
    show_artists: [{ artist: 'Nova', image_url: SPOTIFY_IMAGE }, { artist: 'Rogue', image_url: 'http://attacker.example/x.png' }],
  })], {
    lineup: [line(1, 0, 'Nova', aid(1)), line(1, 1, 'Rogue')],
    artists: [{ id: aid(1), artist_name: 'Nova', disambiguation: null, image_url: 'https://i.scdn.co/image/identity' }],
  })
  const byName = Object.fromEntries(data.personal.artists.top.map((a) => [a.name, a]))
  assert.equal(byName.Nova.imageUrl, 'https://i.scdn.co/image/identity')
  assert.equal(byName.Rogue.imageUrl, null)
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
  assert.deepEqual(v.top.map((x) => [x.name, x.city, x.venueId]), [
    ['The Hall', 'Boston', vid(1)], ['The Hall', 'Austin', vid(2)], ['Old Barn', 'Salem', null],
  ])
  assert.deepEqual(v.unique, { confirmed: 2, unresolvedNames: 1, total: 3 })
  assert.equal(v.showsWithoutVenue, 3, 'one unresolved text and two placeholders')
  assert.ok(!v.top.some((x) => /tba|secret/i.test(x.name)))
})

test('venues: a tie goes to the venue attended first in the year and reports the tie', () => {
  const data = recap([
    show(1, '2026-02-01T01:00:00Z', [going(ME)], { venue: 'Second', city: 'X' }),
    show(2, '2026-01-05T01:00:00Z', [going(ME)], { venue: 'First', city: 'X' }),
  ])
  assert.equal(data.personal.venues.topVenue.name, 'First')
  assert.equal(data.personal.venues.topVenue.tiedWith, 1)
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
  assert.deepEqual(data.personal.rank, { position: 1, total: 3 })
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
  assert.deepEqual(later.personal.rank, { position: 2, total: 3 })
})

test('leaderboard: members link by account; unclaimed history and members without a profile are never linked', () => {
  const data = recap([show(1, '2026-01-10T01:00:00Z', [
    going(ME), going(OTHER), going(NO_PROFILE),
    { user_id: null, name: '  Legacy Lee ', status: 'going' },
    { user_id: null, name: 'Legacy Lee', status: 'going' },
  ])])
  const byName = Object.fromEntries(data.community.leaderboard.map((e) => [e.displayName, e]))
  assert.equal(memberPath(byName.Avery), '/members/avery')
  assert.equal(byName.Blake.userId, OTHER)
  assert.equal(memberPath(byName.Blake), `/members/id/${OTHER}`, 'no username yet: the stable UUID route')
  assert.equal(byName.Member.userId, null, 'an account without a profile is not linked')
  assert.equal(byName['Legacy Lee'].userId, null)
  assert.equal(byName['Legacy Lee'].historical, true)
  assert.equal(byName['Legacy Lee'].totalShows, 1, 'the same legacy name twice on one show is one attendance')
  assert.equal(data.community.attendees, 4)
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
  assert.deepEqual(badges.items.map((i) => i.label), ['First Show'])
})

test('story: slide order, artwork with a fallback, and optional slides only with data behind them', () => {
  const story = storyFixture({ badges: [] })
  const slides = buildRecapSlides(story)
  assert.deepEqual(slides.map((s) => s.id), ['intro', 'total-shows', 'avg-per-month', 'busiest-month', 'monthly-trend', 'top-artists', 'top-venue', 'top-venues', 'comparison', 'outro'])
  const artists = slides.find((s) => s.id === 'top-artists')
  assert.equal(artists.items[0].imageUrl, SPOTIFY_IMAGE)
  assert.equal(slides.find((s) => s.id === 'top-venue').imageUrl, null, 'a venue without artwork falls back to its icon')
  assert.ok(slides.every((s) => s.srText && s.title), 'every slide has a screen-reader description')
  assert.ok(new Set(slides.map((s) => s.tone)).size === 5, 'slides step through the five tones')

  const sparse = buildRecapSlides({ ...story, topArtists: [], topVenue: null, topVenues: [], busiestMonth: null, monthlyCounts: new Array(12).fill(0), leaderboard: [], rank: null })
  assert.deepEqual(sparse.map((s) => s.id), ['intro', 'total-shows', 'avg-per-month', 'outro'], 'insufficient data plays a short, complete story')
})

test('story: the shareable summary carries attendance only, never an amount', () => {
  const story = storyFixture()
  const summary = formatRecapSummary(story)
  assert.equal(summary, generateCopySummary(story))
  assert.match(summary, /I went to 2 shows/)
  assert.match(summary, /Most seen artist: Nova/)
  assert.match(summary, /Ranked 1st out of 2 attendees/)
  assert.doesNotMatch(summary, /\$|spend|merch|badge/i)
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 103].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '103rd'])
})

// ---- Story player --------------------------------------------------------------------------------------------------

async function withPlayer(t, { reducedMotion = false } = {}, run) {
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
  const { RecapStoryPlayer } = await import('../components/recap/stories/RecapStoryPlayer.tsx')
  const closed = []
  const container = window.document.getElementById('root')
  const reactRoot = createRoot(container)
  try {
    await act(async () => { reactRoot.render(createElement(RecapStoryPlayer, { recap: storyFixture(), onClose: () => closed.push(true) })) })
    const doc = window.document
    const counter = () => doc.querySelector('.story-counter').textContent.replace(/\s+/g, '')
    const button = (name) => [...doc.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === name || b.textContent.trim() === name)
    const press = async (name) => { await act(async () => { button(name).dispatchEvent(new window.MouseEvent('click', { bubbles: true })) }) }
    const key = async (k) => { await act(async () => { doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { key: k, bubbles: true })) }) }
    const tick = async (ms) => { await act(async () => { mock.timers.tick(ms) }) }
    await run({ doc, counter, button, press, key, tick, closed })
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
    assert.match(doc.querySelector('[aria-live="polite"]').textContent, /Slide 1 of 11/)
    for (let i = 0; i < 10; i++) await press('Next')
    assert.equal(counter(), '11/11')
    assert.ok(button('Copy Summary'), 'the outro keeps Copy Summary')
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
  assert.match(source, /getAuthenticatedUser/)
  assert.doesNotMatch(source, /createSupabaseAdminClient|lib\/db/)
})
