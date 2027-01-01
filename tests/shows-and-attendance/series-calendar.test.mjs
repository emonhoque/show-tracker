// Phase 5: calendar helpers, series rules, and the route handlers behind the show page, the calendar and series.
// Real handlers and PostgREST client against a local HTTP double (same approach as member-routes.test.mjs).
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'
import { chainFile } from '../helpers/database/migration-source.mjs'

// The shared trusted Blob store (DEC-076): artwork is accepted only from the store this token belongs to.
process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_DOROSDSTV5IFOEVU_fixturesecret123'
const me = '20000000-0000-4000-8000-000000000002'
const SHOW = '10000000-0000-4000-8000-000000000001'
const SERIES = '30000000-0000-4000-8000-000000000003'
const OTHER = '10000000-0000-4000-8000-000000000009'
const STORE_URL = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/series/a.png'

let handleRequest
const client = createClient('http://localhost:54321', 'fixture-key', { global: { fetch: (url, init) => new URL(url).pathname.endsWith('/rpc/my_admin_access')
  ? Response.json({ administrator: globalThis.seriesTestAdmin, permissions: globalThis.seriesTestPermissions ?? [] }) : handleRequest(new URL(url), init) } })
globalThis.seriesTestSession = { supabase: client, user: { id: me } }
// Whether the person is an administrator: my_admin_access on the own session, and the secret-key client, which is asked nothing else here.
globalThis.seriesTestAdmin = true
const stubs = {
  // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.seriesTestSession',
  '@/lib/supabase/admin': "export const createSupabaseAdminClient = () => ({ from(table) { if (table !== 'app_admins') throw Error('Unexpected admin read'); const one = { select: () => one, eq: () => one, maybeSingle: async () => ({ data: globalThis.seriesTestAdmin ? { user_id: 'x' } : null, error: null }) }; return one } })",
  'server-only': '',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const calendar = await import('../../lib/show-calendar.ts')
const { displayPerformances, performanceText } = await import('../../lib/lineup-display.ts')
const series = { ...await import('../../lib/series.ts'), ...await import('../../lib/series-schemas.ts') }
const grouping = await import('../../lib/hooks/use-show-grouping.ts')
const share = await import('../../lib/show-share.ts')
const showRoute = await import('../../app/api/shows/[id]/route.ts')
const duplicateRoute = await import('../../app/api/shows/[id]/duplicate/route.ts')
const showsRoute = await import('../../app/api/shows/route.ts')
const monthRoute = await import('../../app/api/shows/month/route.ts')
const pastRoute = await import('../../app/api/shows/past/route.ts')
const seriesList = await import('../../app/api/series/route.ts')
const seriesOne = await import('../../app/api/series/[id]/route.ts')
const seriesShows = await import('../../app/api/series/[id]/shows/route.ts')
const seriesShow = await import('../../app/api/series/[id]/shows/[showId]/route.ts')
const candidates = await import('../../app/api/series/[id]/candidates/route.ts')

const json = (method, body) => new Request('http://localhost/x', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const ctx = (params) => ({ params: Promise.resolve(params) })
/** Runs as somebody who holds only these permissions. */
const holding = async (permissions, fn) => { globalThis.seriesTestPermissions = permissions; try { return await asMember(fn) } finally { delete globalThis.seriesTestPermissions } }
/** Runs as a member who is not an administrator. */
const asMember = async (fn) => { globalThis.seriesTestAdmin = false; try { return await fn() } finally { globalThis.seriesTestAdmin = true } }
const signedOut = async (fn) => {
  const saved = globalThis.seriesTestSession
  globalThis.seriesTestSession = { supabase: client, user: null }
  try { return await fn() } finally { globalThis.seriesTestSession = saved }
}
const read = (url) => url.searchParams

// ---- Calendar helpers -----------------------------------------------------------------------------------------
test('calendar: months are validated and the span read for one follows daylight saving', () => {
  assert.deepEqual(calendar.parseMonth('2026-12'), { year: 2026, month: 12 })
  for (const bad of ['2026-13', '2026-00', '26-12', '2026-1', '1999-12', '2101-01', '', null, undefined, '2026-12-01']) assert.equal(calendar.parseMonth(bad), null, String(bad))
  const span = (month) => Object.values(calendar.showMonthSpan(month)).map((instant) => instant.toISOString())
  assert.deepEqual(span('2026-12'), ['2026-11-30T05:00:00.000Z', '2027-01-02T05:00:00.000Z'], 'EST: midnight is 05:00 UTC, a day further at each end')
  assert.deepEqual(span('2026-03'), ['2026-02-28T05:00:00.000Z', '2026-04-02T04:00:00.000Z'], 'March ends in EDT')
  assert.deepEqual(span('2026-11'), ['2026-10-31T04:00:00.000Z', '2026-12-02T05:00:00.000Z'], 'November ends in EST')
  assert.equal(calendar.shiftMonth('2026-12', 1), '2027-01')
  assert.equal(calendar.shiftMonth('2026-01', -1), '2025-12')
})

test('calendar: a show belongs to its day at the venue, Eastern without a zone, never the UTC or browser day', () => {
  const lateNewYearsEve = '2027-01-01T04:30:00.000Z' // 11:30 PM Dec 31 Eastern
  assert.equal(calendar.showDay(lateNewYearsEve, null), '2026-12-31')
  assert.equal(calendar.showDay('2027-01-01T06:30:00.000Z', 'America/Los_Angeles'), '2026-12-31', '10:30 PM on the west coast')
  assert.equal(calendar.showDay('2026-12-31T12:00:00.000Z', 'Asia/Kuala_Lumpur'), '2026-12-31', '8 PM in Malaysia')
  assert.equal(calendar.showDay('2026-12-01T05:00:00.000Z', null), '2026-12-01')
  assert.equal(calendar.showDay('2026-12-01T04:59:59.000Z', null), '2026-11-30')
  const days = calendar.groupShowsByDay([
    { id: 'b', date_time: '2026-12-05T01:00:00.000Z' }, { id: 'a', date_time: '2026-12-05T01:00:00.000Z' },
    { id: 'c', date_time: '2026-12-05T23:00:00.000Z' }, { id: 'd', date_time: lateNewYearsEve },
    { id: 'e', date_time: '2026-12-06T06:00:00.000Z', venue_time_zone: 'America/Los_Angeles' },
  ])
  assert.deepEqual(days.get('2026-12-04')?.map((s) => s.id), ['a', 'b'], '8 PM Dec 4 Eastern; same time sorts by id; each performance stays independent')
  assert.deepEqual(days.get('2026-12-05')?.map((s) => s.id), ['c', 'e'], '10 PM on the west coast is the same evening')
  assert.deepEqual(days.get('2026-12-31')?.map((s) => s.id), ['d'])
})

test('calendar: the month grid is Sunday-first, padded to whole weeks, and every day appears once', () => {
  const grid = calendar.monthGrid('2026-12') // Dec 1 2026 is a Tuesday
  assert.deepEqual(grid[0].slice(0, 3), [null, null, '2026-12-01'])
  assert.ok(grid.every((week) => week.length === 7))
  assert.equal(grid.flat().filter(Boolean).length, 31)
  assert.equal(new Set(grid.flat().filter(Boolean)).size, 31)
  assert.equal(calendar.monthGrid('2027-02').flat().filter(Boolean).length, 28)
  assert.equal(calendar.monthGrid('2028-02').flat().filter(Boolean).length, 29)
  assert.equal(calendar.isCalendarDay('2026-12-05'), true)
  assert.equal(calendar.isCalendarDay('2026-02-30'), false)
  assert.equal(calendar.isCalendarDay('12/05/2026'), false)
})

// ---- Series rules ---------------------------------------------------------------------------------------------
const mk = (id, date_time, extra = {}) => ({ id, title: id, date_time, city: 'Boston', venue: 'V', time_local: '20:00', ...extra })
const tour = { id: SERIES, name: 'Tour', description: null, artwork_url: null }
const other = { id: '30000000-0000-4000-8000-0000000000aa', name: 'Other', description: null, artwork_url: null }

test('grouping: only shows a member assigned are grouped, a single match stays a normal card, and the first date sets the position', () => {
  const a = mk('a', '2027-01-01T01:00:00Z', { series_id: SERIES, series: tour })
  const solo = mk('solo', '2027-01-02T01:00:00Z')
  const b = mk('b', '2027-01-03T01:00:00Z', { series_id: SERIES, series: tour })
  const lone = mk('lone', '2027-01-04T01:00:00Z', { series_id: other.id, series: other })
  const items = series.groupForList([a, solo, b, lone], true)
  assert.deepEqual(items.map((i) => i.kind === 'series' ? `series:${i.shows.map((s) => s.id)}` : i.show.id), ['series:a,b', 'solo', 'lone'])
  assert.equal(items[2].kind, 'show', 'a series with one matching date is an ordinary card')
  assert.deepEqual(series.groupForList([a, solo, b], false).map((i) => i.kind), ['show', 'show', 'show'], 'grouping off lists every show')
  assert.deepEqual(series.groupForList([mk('x', '2027-01-01T01:00:00Z'), mk('y', '2027-01-01T01:00:00Z')], true).map((i) => i.kind), ['show', 'show'], 'nothing is inferred from matching titles or venues')
})

test('series: summaries count individual shows and Eastern spans; artwork falls back to a date poster', () => {
  const now = new Date('2027-01-05T12:00:00Z')
  const shows = [
    mk('p', '2027-01-02T01:00:00Z', { myStatus: 'going', poster_url: 'https://x/p.png' }),
    mk('u1', '2027-01-10T01:00:00Z', { myStatus: 'going', myTicket: { status: 'secured' }, poster_url: 'https://x/u1.png' }),
    mk('u2', '2027-01-11T01:00:00Z', { city: 'Chicago' }),
  ]
  const s = series.summarizeSeries(shows, now)
  assert.deepEqual([s.count, s.upcoming, s.past, s.goingUpcoming, s.attended, s.places], [3, 2, 1, 1, 1, '2 cities'])
  assert.match(s.span, /Jan 1 – Jan 10/, 'the first show starts 8 PM Jan 1 Eastern')
  assert.equal(series.seriesArtwork({ artwork_url: STORE_URL }, shows, now), STORE_URL)
  assert.equal(series.seriesArtwork({ artwork_url: null }, shows, now), 'https://x/u1.png', 'next upcoming poster first')
  assert.equal(series.seriesArtwork({ artwork_url: null }, [shows[0]], now), 'https://x/p.png', 'then the latest past one')
  assert.equal(series.seriesArtwork({ artwork_url: null }, [shows[2]], now), null)
})

test('festival lineup: one entry per canonical artist across days, best billing kept, unresolved entries never merged by name', () => {
  const act = (artist, position, extra = {}) => ({ artist, position, spotify_id: '', spotify_url: '', ...extra })
  const A = '40000000-0000-4000-8000-00000000000a'
  const B = '40000000-0000-4000-8000-00000000000b'
  const shows = [
    // Out of order on purpose: days and first appearance follow the dates, not the array.
    mk('sat', '2027-07-11T02:00:00Z', { show_artists: [act('Renamed Act', 'Headliner', { artist_id: A }), act('Ghost', 'Local')] }),
    mk('fri', '2027-07-10T02:00:00Z', { show_artists: [act('Act A', 'Support', { artist_id: A, artist_slug: 'act-a' }), act('Act B', 'Headliner', { artist_id: B }), act('Ghost', 'Local')] }),
    mk('empty', '2027-07-12T02:00:00Z'),
  ]
  const lineup = series.festivalLineup(shows)
  assert.deepEqual(lineup.map((e) => [e.artist, e.position, e.days]), [
    ['Act A', 'Headliner', ['2027-07-09', '2027-07-10']],
    ['Act B', 'Headliner', ['2027-07-09']],
    ['Ghost', 'Local', ['2027-07-09']],
    ['Ghost', 'Local', ['2027-07-10']],
  ], 'the same linked act is one entry with both Eastern days and its best billing; a same-named unresolved entry is not matched')
  assert.equal(lineup[0].artist_slug, 'act-a')
  assert.deepEqual(series.festivalLineup([]), [])
  assert.equal(shows[0].show_artists[0].position, 'Headliner', 'the shows own lineups are left as saved')
})

test('festival lineup: one artist with several kinds of set stays several sets; back-to-back numbers from different days never merge', () => {
  const id = (n) => `40000000-0000-4000-8000-0000000000${n}`
  const [EXC, SLA, CRA, WOO, ILL, DAB, KTN, BRO] = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'].map(id)
  const act = (artist, artist_id, position, extra = {}) => ({ artist, artist_id, position, spotify_id: '', spotify_url: '', ...extra })
  // Bass Canyon as stored: b2b numbers are only unique inside one show (Saturday's Crankdat b2b Wooli and Sunday's Excision b2b SLANDER are both 1).
  const shows = [
    mk('sun', '2027-08-16T03:00:00Z', { show_artists: [
      act('Excision', EXC, 'Headliner', { b2b_group: 1 }), act('SLANDER', SLA, 'Headliner', { b2b_group: 1 }),
      act('Excision', EXC, 'Support', { set_tag: 'Detox' }),
    ] }),
    mk('sat', '2027-08-15T03:00:00Z', { show_artists: [
      act('Illenium', ILL, 'Headliner', { b2b_group: 3 }), act('Dabin', DAB, 'Headliner', { b2b_group: 3 }),
      act('Crankdat', CRA, 'Support', { b2b_group: 1 }), act('Wooli', WOO, 'Support', { b2b_group: 1 }),
      act('Kill The Noise', KTN, 'Support', { b2b_group: 2 }), act('Bro Safari', BRO, 'Support', { b2b_group: 2 }),
    ] }),
    mk('fri', '2027-08-14T03:00:00Z', { show_artists: [act('Excision', EXC, 'Headliner')] }),
  ]
  const lineup = series.festivalLineup(shows)
  const sets = []
  for (const e of lineup) {
    const home = e.b2b_group === null ? undefined : sets.find((set) => set[0].b2b_group === e.b2b_group)
    if (home) home.push(e)
    else sets.push([e])
  }
  assert.deepEqual(sets.map((set) => [set.map((e) => e.artist).join(' b2b '), set[0].set_tag ?? null, set[0].days]), [
    ['Excision', null, ['2027-08-13']],
    ['Illenium b2b Dabin', null, ['2027-08-14']],
    ['Crankdat b2b Wooli', null, ['2027-08-14']],
    ['Kill The Noise b2b Bro Safari', null, ['2027-08-14']],
    ['Excision b2b SLANDER', null, ['2027-08-15']],
    ['Excision', 'Detox', ['2027-08-15']],
  ], 'Friday solo, Sunday joint set and Sunday Detox set are three entries; Crankdat b2b Wooli does not pick up SLANDER')
  assert.equal(new Set(lineup.filter((e) => e.b2b_group !== null).map((e) => e.b2b_group)).size, 4, 'each joint set has its own fresh number')
  assert.equal(series.distinctArtistCount(lineup), 8, 'Excision counts once however many sets he plays')
  const text = (set) => displayPerformances(set).map(performanceText)
  assert.deepEqual(text(lineup).sort(), ['Crankdat b2b Wooli', 'Excision', 'Excision (Detox)', 'Excision b2b SLANDER', 'Illenium b2b Dabin', 'Kill The Noise b2b Bro Safari'], 'the lineup component reads these as the same sets the day cards show')
  // The same joint set on two days is one entry with both days; the same pair under another set label is not the same set.
  const again = series.festivalLineup([
    mk('d1', '2027-08-14T03:00:00Z', { show_artists: [act('A', EXC, 'Support', { b2b_group: 7 }), act('B', SLA, 'Headliner', { b2b_group: 7 })] }),
    mk('d2', '2027-08-15T03:00:00Z', { show_artists: [act('B', SLA, 'Support', { b2b_group: 3 }), act('A', EXC, 'Support', { b2b_group: 3 })] }),
    mk('d3', '2027-08-16T03:00:00Z', { show_artists: [act('A', EXC, 'Support', { b2b_group: 3, set_tag: 'Detox' }), act('B', SLA, 'Support', { b2b_group: 3 })] }),
  ])
  assert.deepEqual(again.map((e) => [e.artist, e.position, e.days.length]), [['A', 'Support', 2], ['B', 'Headliner', 2], ['A', 'Support', 1], ['B', 'Support', 1]])
  // A joint set with an unlinked partner is never matched by name: it stays on its own day.
  const unlinked = series.festivalLineup([
    mk('u1', '2027-08-14T03:00:00Z', { show_artists: [act('A', EXC, 'Support', { b2b_group: 1 }), act('Ghost', null, 'Support', { b2b_group: 1 })] }),
    mk('u2', '2027-08-15T03:00:00Z', { show_artists: [act('A', EXC, 'Support', { b2b_group: 1 }), act('Ghost', null, 'Support', { b2b_group: 1 })] }),
  ])
  assert.equal(unlinked.length, 4)
  assert.equal(shows[0].show_artists[0].b2b_group, 1, 'the shows own lineups are left as saved')
})

test('series: archived means every show has started, by the show-start boundary, derived from dates only', () => {
  const now = new Date('2027-01-05T12:00:00Z')
  const entry = (count, last) => ({ show_count: count, last_date: last })
  assert.equal(series.isSeriesArchived(entry(0, null), now), false, 'no shows: active')
  assert.equal(series.isSeriesArchived(entry(1, '2027-01-02T01:00:00Z'), now), true, 'the only show has started: archived')
  assert.equal(series.isSeriesArchived(entry(3, '2027-01-10T01:00:00Z'), now), false, 'any upcoming show: active')
  assert.equal(series.isSeriesArchived(entry(2, '2027-01-05T11:59:59Z'), now), true)
  assert.equal(series.isSeriesArchived(entry(2, '2027-01-05T12:00:00Z'), now), false, 'a show starting exactly now has not started (hasShowStarted is strict)')
  // Adding an upcoming date reopens an archived series with no stored state: the same function over the new last date.
  assert.equal(series.isSeriesArchived(entry(3, '2027-02-01T01:00:00Z'), now), false)
  // No stored flag anywhere: no column, migration or job for it.
  assert.ok(!/archiv/i.test(readFileSync(chainFile('20261205180000_show_series.sql'), 'utf8').replace(/--.*$/gm, '')))
  assert.ok(!/archiv/i.test(readFileSync(new URL('../../app/api/series/route.ts', import.meta.url), 'utf8')), 'the list route returns dates, not a stored status')
})

test('series validation: names, descriptions and artwork follow the database rules', () => {
  assert.equal(series.seriesCreateSchema.safeParse({ name: '  Tour  ', type: 'tour' }).data.name, 'Tour')
  assert.equal(series.seriesCreateSchema.safeParse({ name: 'T', type: 'tour', description: '', artwork_url: '' }).data.description, null)
  for (const bad of [{ name: '   ' }, { name: 'x'.repeat(121) }, { name: 'T', description: 'd'.repeat(2001) },
    { name: 'T', artwork_url: 'https://example.com/a.png' }, { name: 'T', artwork_url: 'https://otherstore.public.blob.vercel-storage.com/a.png' },
    { name: 'T', artwork_url: 'http://dorosdstv5ifoevu.public.blob.vercel-storage.com/a.png' }, { name: 'T', id: SERIES }, { name: 'T', created_at: 'now' }]) {
    assert.equal(series.seriesCreateSchema.safeParse({ type: 'tour', ...bad }).success, false, JSON.stringify(bad))
  }
  assert.equal(series.seriesCreateSchema.safeParse({ name: 'T', type: 'tour', artwork_url: STORE_URL }).success, true)
  assert.equal(series.seriesPatchSchema.safeParse({}).success, false, 'an edit must change something')
  assert.equal(series.seriesPatchSchema.safeParse({ description: null }).success, true)
  assert.deepEqual(series.seriesPatchSchema.safeParse({ name: 'Renamed' }).data, { name: 'Renamed' }, 'an edit that omits the description and artwork leaves them alone')
  assert.deepEqual(series.seriesPatchSchema.safeParse({ description: '', artwork_url: '' }).data, { description: null, artwork_url: null }, 'empty text clears them')
  assert.equal(series.showSeriesIdSchema.safeParse('not-a-uuid').success, false)
  assert.equal(series.showSeriesIdSchema.safeParse('').success, true)
})

test('event group labels distinguish tour records, Eastern festival days and legacy groups', () => {
  const shows = ['2027-06-12T23:00:00Z', '2027-06-13T02:00:00Z', '2027-06-13T23:00:00Z']
    .map((date_time) => ({ date_time }))
  assert.equal(series.seriesCountLabel('festival', shows), '2 days')
  assert.equal(series.seriesCountLabel('festival', shows.slice(0, 2), true), '1 day shown')
  assert.equal(series.seriesCountLabel('tour', shows), '3 stops')
  assert.equal(series.seriesCountLabel('tour', shows.slice(0, 1)), '1 stop')
  assert.equal(series.seriesCountLabel('other', shows, true), '3 shows shown')
  assert.equal(series.seriesCountLabel(null, shows), '3 shows')
  assert.equal(series.seriesTypeLabel(null), 'Group')
})

test('event group wording: festivals speak of days and of what a ticket covers, tours of shows', () => {
  const now = new Date('2027-06-01T12:00:00Z')
  const day = (date, extra = {}) => mk(date, `${date}T20:00:00Z`, extra)
  const going = { myStatus: 'going' }
  const ticketed = { myStatus: 'going', myTicket: { status: 'secured' } }
  const line = (type, shows, isPast = false, partial = false) => series.seriesAttendanceLine(type, shows, isPast, partial, now)
  const two = [day('2027-06-12', going), day('2027-06-13', going)]
  const three = [...two, day('2027-06-14', going)]
  assert.equal(line('festival', two), 'You’re going to both days')
  assert.equal(line('festival', three), 'You’re going to all 3 days')
  assert.equal(line('festival', [two[0], day('2027-06-13')]), 'You’re going to 1 of 2 days')
  assert.equal(line('festival', [day('2027-06-12'), day('2027-06-13')]), null)
  // Two sets on one day are one day, and one day is never "1 of 1".
  assert.equal(line('festival', [mk('a', '2027-06-12T18:00:00Z', going), mk('b', '2027-06-12T22:00:00Z', going)]), 'You’re going')
  assert.equal(line('festival', two, false, true), 'You’re going to 2 days', 'a partial set claims nothing about the whole festival')
  assert.equal(line('festival', [two[0], day('2027-06-13')], false, true), 'You’re going to 1 day')
  const past = [day('2027-05-12', going), day('2027-05-13', going)]
  assert.equal(line('festival', past, true), 'You attended both days')
  assert.equal(line('festival', [past[0], day('2027-05-13')], true), 'You attended 1 of 2 days')
  assert.equal(line('tour', two), 'You’re going to 2 shows')
  assert.equal(line('tour', [past[0]], true), 'You attended 1 show')

})

test('the group page sentence: the member’s own part, in the group’s own unit, with the dates still without a ticket', () => {
  const now = new Date('2027-06-01T12:00:00Z')
  const going = { myStatus: 'going' }, ticketed = { ...going, myTicket: { status: 'secured' } }
  const day = (date, extra) => mk(date, `${date}T20:00:00Z`, extra)
  const say = (type, ...shows) => series.groupSentence(type, shows, now)
  const past = ['2027-05-01', '2027-05-02', '2027-05-03', '2027-05-04'], ahead = ['2027-06-10', '2027-06-11', '2027-06-20', '2027-06-21', '2027-06-22']

  assert.equal(say('tour', ...past.map((d, i) => day(d, i ? going : {})), day(ahead[0], ticketed), day(ahead[1]), day(ahead[2], going), day(ahead[3])),
    'You went to 3 of the 4 stops so far, and you’re going to 2 of the 4 ahead. No ticket marked yet for Jun 20.')
  assert.equal(say('tour'), null)
  assert.equal(say('tour', day(past[0]), day(ahead[0], { myStatus: 'maybe' })), null, 'nothing attended or planned says nothing')
  assert.equal(say(null, day(past[0], going)), 'You went.')
  assert.equal(say('other', day(past[0], going), day(past[1], going)), 'You went to both shows.')
  assert.equal(say('tour', day(past[0], going), day(ahead[0])), 'You went to the first stop.')
  assert.equal(say('tour', day(past[0]), day(ahead[0], ticketed)), 'You’re going to the stop ahead. Ticket secured.')
  assert.equal(say('tour', day(ahead[0], ticketed), day(ahead[1], ticketed), day(ahead[2])), 'You’re going to 2 of the 3 stops. Tickets secured.')
  assert.equal(say('tour', day(past[0]), day(ahead[0], going), day(ahead[1], going)), 'You’re going to both stops ahead. No ticket marked yet for Jun 10 and Jun 11.')
  assert.equal(say('tour', ...ahead.map((d) => day(d, going))), 'You’re going to all 5 stops. No tickets marked yet.')
  assert.equal(say('tour', ...ahead.map((d, i) => day(d, i ? going : ticketed))), 'You’re going to all 5 stops. No ticket marked yet for 4 of them.')
  // A festival counts days, and one ticket can cover several of them.
  assert.equal(say('festival', day(ahead[0], ticketed), day(ahead[1], ticketed)), 'You’re going to both days. Ticket secured for both days.')
  assert.equal(say('festival', mk('a', '2027-06-12T18:00:00Z', ticketed), mk('b', '2027-06-12T22:00:00Z', going)), 'You’re going. No ticket marked yet for Jun 12.', 'a day is covered when all its shows are')
  assert.equal(say('festival', mk('a', '2027-06-12T18:00:00Z', ticketed), mk('b', '2027-06-12T22:00:00Z', ticketed), day('2027-06-13')), 'You’re going to 1 of the 2 days. Ticket secured.')
})

test('a festival’s years: editions of one year are one, New Year’s Eve belongs to the year it began, and the page opens on the current one', () => {
  const on = (...dates) => dates.map((date) => mk(date, `${date}T20:00:00Z`))
  const years = series.festivalYears(on('2027-07-10', '2026-07-11', '2026-07-12', '2026-07-18', '2025-12-31', '2026-01-01'))
  assert.deepEqual(years.map(({ year, shows }) => [year, shows.map((show) => show.id)]), [
    [2025, ['2025-12-31', '2026-01-01']], [2026, ['2026-07-11', '2026-07-12', '2026-07-18']], [2027, ['2027-07-10']],
  ])
  const opens = (at) => series.currentFestivalYear(years, new Date(at))?.year
  assert.equal(opens('2026-07-01T12:00:00Z'), 2026)
  assert.equal(opens('2026-07-15T12:00:00Z'), 2026, 'between two weekends')
  assert.equal(opens('2026-09-01T12:00:00Z'), 2027, 'next year is announced')
  assert.equal(opens('2028-01-01T12:00:00Z'), 2027, 'all over: the latest')
  assert.equal(series.currentFestivalYear([], new Date()), null)
})

test('Who’s going: only dates ahead, only where a table helps, and people by name with no ranking', () => {
  const now = new Date('2027-06-01T12:00:00Z')
  const on = (date, rsvps = {}) => mk(date, `${date}T20:00:00Z`, { rsvps: { going: [], maybe: [], not_going: [], ...rsvps } })
  const dates = [on('2027-05-01'), on('2027-06-10'), on('2027-06-11')]
  assert.deepEqual(series.whosGoingDates('festival', dates, now).map((show) => show.id), ['2027-06-10', '2027-06-11'])
  assert.deepEqual(series.whosGoingDates('tour', dates, now), [], 'a tour needs three dates ahead')
  assert.equal(series.whosGoingDates('other', [...dates, on('2027-06-12')], now).length, 3)
  const who = (userId, displayName) => ({ userId, displayName, avatarUrl: null })
  const rows = series.whosGoingRows([on('a', { going: [who('b', 'Bo'), who(null, 'Old Name')], not_going: [who('c', 'Cy')] }), on('b', { going: [who('b', 'Bo')], maybe: [who('me', 'Zed')], not_going: [who(null, 'Old Name')] })], 'me')
  assert.deepEqual(rows.map((row) => [row.member.displayName, row.you, row.answers]), [
    ['Zed', true, [null, 'maybe']], ['Bo', false, ['going', 'going']], ['Old Name', false, ['going', 'not_going']],
  ], 'someone who only said Not going has no row')
  const names = (list, viewer) => series.whoWent([{ rsvps: { going: list, maybe: [], not_going: [] } }], viewer)
  assert.equal(names([]), 'No attendance recorded')
  assert.equal(names([who('b', 'Bo Lee'), who('me', 'Zed'), who('c', 'Al Ray')], 'me'), 'You, Al and Bo went')
  assert.equal(names(Array.from({ length: 11 }, (_, i) => who(`m${i}`, `Name${i}`)), 'me').endsWith('and 3 others went'), true)
})

test('grouping preference: on unless the exact saved value is off; links are canonical UUID paths', () => {
  assert.equal(grouping.parseShowGrouping(null), true)
  assert.equal(grouping.parseShowGrouping('garbage'), true)
  assert.equal(grouping.parseShowGrouping('on'), true)
  assert.equal(grouping.parseShowGrouping('off'), false)
  assert.equal(share.showPath(SHOW), `/shows/${SHOW}`)
  assert.equal(share.seriesPath(SERIES), `/series/${SERIES}`)
})

// ---- Routes ---------------------------------------------------------------------------------------------------
test('show page route: signed-out, malformed and missing ids, and the member data it selects', async () => {
  assert.equal((await signedOut(() => showRoute.GET(new Request('http://x'), ctx({ id: SHOW })))).status, 401)
  handleRequest = () => assert.fail('a malformed id must not reach the database')
  assert.equal((await showRoute.GET(new Request('http://x'), ctx({ id: 'nope' }))).status, 400)
  handleRequest = () => Response.json([])
  assert.equal((await showRoute.GET(new Request('http://x'), ctx({ id: SHOW }))).status, 404)
  let select
  handleRequest = (url) => {
    // The RSVP read, its duplicate check (run alongside it since P9-27) and the guest counts (FT-0315) are not show queries.
    if (url.pathname.endsWith('/rsvps') || url.pathname.endsWith('/rsvp_guests') || url.pathname.endsWith('/rpc/claimed_duplicate_rsvps') || url.pathname.endsWith('/rpc/my_show_self_delete_windows')) return Response.json([], { headers: { 'Content-Range': '*/0' } })
    select = read(url).get('select')
    assert.equal(read(url).get('id'), 'eq.' + SHOW)
    assert.equal(read(url).get('show_ticket_private.user_id'), 'eq.' + me, 'the private ticket embed is limited to the caller')
    return Response.json({ id: SHOW, title: 'T', date_time: '2030-01-01T00:00:00Z', rsvps: [], show_ticket_status: [], show_ticket_private: [], series: null })
  }
  const response = await showRoute.GET(new Request('http://x'), ctx({ id: SHOW }))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.match(select, /series:show_series\(id,slug,name,description,artwork_url,type\)/)
  assert.match(select, /show_ticket_private/)
})

test('calendar month route: validates the month and answers exactly the shows dated in it at their venue', async () => {
  handleRequest = () => assert.fail('an invalid month must not reach the database')
  for (const month of ['', '2026-13', 'x', null]) {
    assert.equal((await monthRoute.GET(new Request('http://x/api/shows/month' + (month === null ? '' : `?month=${month}`)))).status, 400, String(month))
  }
  const urls = []
  handleRequest = (url) => { urls.push(url); return Response.json([
    { id: SHOW, date_time: '2026-12-31T04:30:00Z' },
    { id: 'west', date_time: '2027-01-01T06:30:00Z', zone: { time_zone: 'America/Los_Angeles' } }, // December 31, 10:30 PM there
    { id: 'east', date_time: '2027-01-01T06:30:00Z', zone: { time_zone: 'America/New_York' } }, // already January
    { id: 'plain', date_time: '2026-12-01T04:30:00Z', zone: null }, // still November
    { id: 'far', date_time: '2026-11-30T20:00:00Z', zone: { time_zone: 'Asia/Kuala_Lumpur' } }, // December 1, 4 AM there
  ]) }
  const response = await monthRoute.GET(new Request('http://x/api/shows/month?month=2026-12'))
  assert.equal(response.status, 200)
  assert.deepEqual(read(urls[0]).getAll('date_time').sort(), ['gte.2026-11-30T05:00:00.000Z', 'lt.2027-01-02T05:00:00.000Z'], 'a day further at each end')
  assert.deepEqual((await response.json()).shows.map((show) => show.id), [SHOW, 'west', 'far'])
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal((await signedOut(() => monthRoute.GET(new Request('http://x/api/shows/month?month=2026-12')))).status, 401)
})

test('calendar month route: marks only the caller\'s own RSVP and still serves the month when that read fails', async () => {
  const other = '10000000-0000-4000-8000-000000000008'
  const urls = []
  handleRequest = (url) => {
    urls.push(url)
    return Response.json([{ id: SHOW, date_time: '2026-12-31T04:30:00Z', mine: [{ status: 'going' }] }, { id: other, date_time: '2026-12-20T04:30:00Z', mine: [] }])
  }
  let body = await (await monthRoute.GET(new Request('http://x/api/shows/month?month=2026-12'))).json()
  assert.equal(urls.length, 1, 'the answers come with the shows')
  assert.equal(read(urls[0]).get('mine.user_id'), 'eq.' + me, 'identity comes from the session, never the request')
  assert.match(read(urls[0]).get('select'), /,\s*mine:rsvps\(status\)$/, 'no other member, name or ticket data is read')
  assert.equal(body.shows.some((show) => 'mine' in show), false)
  assert.deepEqual(body.shows.map((show) => show.myStatus), ['going', null])

  handleRequest = (url) => /rsvps/.test(read(url).get('select')) ? Response.json({ message: 'boom' }, { status: 500 }) : Response.json([{ id: SHOW, date_time: '2026-12-31T04:30:00Z' }])
  const originalError = console.error
  console.error = () => {}
  try {
    const response = await monthRoute.GET(new Request('http://x/api/shows/month?month=2026-12'))
    assert.equal(response.status, 200)
    body = await response.json()
  } finally { console.error = originalError }
  assert.deepEqual(body.shows.map((show) => show.myStatus), [null])

  // An empty month answers with no shows and asks nothing more.
  const reads = []
  handleRequest = (url) => { reads.push(url.pathname); return Response.json([]) }
  body = await (await monthRoute.GET(new Request('http://x/api/shows/month?month=2026-12'))).json()
  assert.deepEqual(body.shows, [])
  assert.deepEqual(reads.map((path) => path.split('/').pop()), ['shows'])
})

test('Add Show and Edit Show: series_id is validated, optional on edit, cleared only when named, and a missing series is a clean 400', async () => {
  const body = { title: 'Tour Night', date_local: '2027-06-01', time_local: '20:00', city: 'Boston', venue: 'Venue Hall', ticket_provider: '', show_artists: [] }
  // Since B-54 the show and its lineup are written by one call, public.save_show; its p_show holds the show fields.
  const writes = []
  const stored = (url) => /\/rest\/v1\/shows\?select=date_time/.test(String(url)) // an edit first reads the stored start and venue
  handleRequest = (url, init) => {
    if (stored(url)) return Response.json({ date_time: '2027-06-02T00:00:00Z', time_local: '20:00:00', venue_id: null, place: null, id: SHOW, title: 'Tour Night', series_id: null, group: null })
    assert.match(String(url), /\/rpc\/save_show(_checked)?$/, 'show writes go through save_show (or its checked edit form) only')
    const sent = init.body ? JSON.parse(init.body) : null
    writes.push({ method: init.method, body: sent?.p_show, showId: sent?.p_show_id })
    return Response.json({ id: SHOW, title: 'T', date_time: '2030-01-01T01:00:00Z', venue: 'V', city: 'Boston' })
  }
  for (const refused of [await showRoute.PUT(json('PUT', { ...body, series_id: 'not-a-uuid' }), ctx({ id: SHOW })), await showsRoute.POST(json('POST', { ...body, series_id: 'not-a-uuid' }))]) {
    assert.equal(refused.status, 400)
    assert.deepEqual(await refused.json(), { error: 'Invalid group' })
  }
  assert.equal(writes.length, 0, 'an invalid series never reaches the database')

  const first = await showRoute.PUT(json('PUT', body), ctx({ id: SHOW }))
  assert.equal(first.status, 200, JSON.stringify(await first.clone().json()))
  assert.equal(Object.hasOwn(writes.at(-1).body, 'series_id'), false, 'an edit that does not name the series leaves it alone')
  assert.equal((await showRoute.PUT(json('PUT', { ...body, series_id: SERIES }), ctx({ id: SHOW }))).status, 200)
  assert.equal(writes.at(-1).body.series_id, SERIES)
  assert.equal((await showRoute.PUT(json('PUT', { ...body, series_id: '' }), ctx({ id: SHOW }))).status, 200)
  assert.equal(writes.at(-1).body.series_id, null, 'an empty series_id means no group')
  assert.equal((await showsRoute.POST(json('POST', { ...body, series_id: SERIES }))).status, 200)
  assert.equal(writes.at(-1).body.series_id, SERIES)
  assert.equal(writes.at(-1).showId, null, 'a new show has no id yet')
  assert.equal((await showsRoute.POST(json('POST', body))).status, 200)
  assert.equal(writes.at(-1).body.series_id, null)

  handleRequest = (url) => stored(url) ? Response.json({ date_time: '2027-06-02T00:00:00Z', time_local: '20:00:00', venue_id: null, place: null, series_id: null }) : Response.json({ code: '23503', message: 'violates foreign key constraint "shows_series_id_fkey"' }, { status: 409 })
  const missing = await showRoute.PUT(json('PUT', { ...body, series_id: SERIES }), ctx({ id: SHOW }))
  assert.equal(missing.status, 400)
  assert.deepEqual(await missing.json(), { error: 'That group no longer exists' })
  assert.equal((await showsRoute.POST(json('POST', { ...body, series_id: SERIES }))).status, 400)
})

test('Edit Show changes a show’s group only for an administrator, and leaving a group is asked about first, naming what stays', async () => {
  const FEST = { id: '30000000-0000-4000-8000-0000000000bb', name: 'Old Festival', type: 'festival' }, TOUR = { id: SERIES, name: 'Winter Tour', type: 'tour' }
  // Next year, within the two years a form accepts.
  const next = new Date().getUTCFullYear() + 1
  const body = { title: 'Day One', date_local: `${next}-06-01`, time_local: '20:00', city: 'Boston', venue: 'Venue Hall', ticket_provider: '' }
  const day = (id, title, at) => ({ id, title, date_time: at, series_id: FEST.id })
  const days = [day(SHOW, 'Day One', `${next}-06-02T00:00:00Z`), day(OTHER, 'Day Two', `${next}-06-03T00:00:00Z`)]
  let current = { ...days[0], group: FEST }, listed = days, saved, asked
  handleRequest = (url, init) => {
    if (/shows\?select=date_time/.test(String(url))) return Response.json({ ...current, time_local: '20:00:00', venue_id: null, place: null })
    if (url.pathname.endsWith('/show_series')) return Response.json([TOUR, FEST].filter((group) => url.searchParams.get('id') === `eq.${group.id}`))
    if (url.pathname.endsWith('/shows')) { asked = read(url).get('series_id'); return Response.json(listed) }
    saved = JSON.parse(init.body).p_show
    return Response.json({ id: SHOW, title: 'T', date_time: `${next}-06-02T00:00:00Z`, venue: 'V', city: 'Boston' })
  }
  const put = async (more) => { saved = undefined; const response = await showRoute.PUT(json('PUT', { ...body, ...more }), ctx({ id: SHOW })); return [response.status, await response.json()] }

  for (const series_id of [SERIES, '']) {
    const [status, answer] = await asMember(() => put({ series_id, series_from: FEST.id }))
    assert.deepEqual([status, answer, saved], [403, { error: 'You don’t have permission to change the group of an existing show.' }, undefined], 'also with the confirmation')
  }
  assert.equal((await asMember(() => put({ series_id: FEST.id })))[0], 200, 'a member still saves a show in a group: naming the group it has changes nothing')
  assert.equal((await asMember(() => put({})))[0], 200)
  assert.equal((await holding(['shows.manage', 'groups.delete'], () => put({ series_id: '', series_from: FEST.id })))[0], 403, 'no other permission does')
  assert.deepEqual([(await holding(['groups.manage'], () => put({ series_id: '', series_from: FEST.id })))[0], saved.series_id], [200, null], 'whoever manages groups does')

  let [status, answer] = await put({ series_id: SERIES })
  assert.deepEqual([status, answer.reason, answer.moving, answer.to, saved], [409, 'group', [{ id: SHOW, title: 'Day One', group: FEST }], TOUR, undefined])
  assert.deepEqual(answer.notes, ['Whole-festival expenses, the festival guide and the festival color stay with “Old Festival”.',
    'Members’ checklists for “Old Festival” are kept on its first day and go with it. The next day starts a new one.'])
  assert.equal(asked, `in.(${FEST.id})`)
  assert.equal((await put({ series_id: SERIES, series_from: SERIES }))[0], 409, 'confirmed for another group than the one it is in')
  assert.equal((await put({ series_id: SERIES, series_from: FEST.id }))[0], 200)
  assert.equal(saved.series_id, SERIES)

  listed = days.slice(0, 1)
  ;[status, answer] = await put({ series_id: '' })
  assert.deepEqual([status, answer.to], [409, null])
  assert.match(answer.notes[1], /“Old Festival” has no days left. Its whole-festival expenses are kept/)
  assert.equal((await put({ series_id: '', series_from: FEST.id }))[0], 200)
  assert.equal(saved.series_id, null)
  ;[status, answer] = await put({ series_id: OTHER })
  assert.deepEqual([status, answer], [400, { error: 'That group no longer exists' }])

  current = { ...current, series_id: SERIES, group: TOUR }
  listed = [day(OTHER, 'Day Two', `${next}-06-03T00:00:00Z`)]
  ;[status, answer] = await put({ series_id: FEST.id })
  assert.deepEqual([status, answer.notes.length], [409, 1])
  assert.match(answer.notes[0], /“Day One” becomes the first day of “Old Festival”.*members start a new one/, 'a tour keeps nothing back; the festival’s first day changes')
  current = { ...current, series_id: null, group: null }
  assert.equal((await put({ series_id: SERIES }))[0], 200, 'joining a group from none needs no question')
})

test('B-54: Add, Edit and Duplicate Show send the show and its lineup in one save_show call and map every refusal', async () => {
  const body = { title: 'Lineup Night', date_local: '2027-06-01', time_local: '20:00', city: 'Boston', venue: 'Venue Hall', ticket_provider: '',
    show_artists: [{ name: 'Billed Act', position: 'Headliner', artist_id: SERIES }, { artist: 'Legacy Shape', position: 'Support' }] }
  const calls = []
  handleRequest = (url, init) => {
    calls.push({ url: String(url), method: init.method, sent: init.body ? JSON.parse(init.body) : null })
    if (String(url).includes('/rest/v1/shows')) return Response.json({ id: SHOW, title: 'Source', date_time: '2030-01-01T01:00:00Z', venue: 'V', city: 'Boston', venue_id: null, series_id: SERIES, show_artists: [{ artist: 'Kept', position: 'Headliner', artist_id: SERIES }, { artist: ' ', position: 'Support' }] })
    return Response.json({ id: SHOW, title: 'T', date_time: '2030-01-01T01:00:00Z', venue: 'V', city: 'Boston' })
  }
  assert.equal((await showsRoute.POST(json('POST', body))).status, 200)
  assert.equal((await showRoute.PUT(json('PUT', body), ctx({ id: SHOW }))).status, 200)
  const saves = calls.filter((c) => /\/rpc\/save_show(_checked)?$/.test(c.url))
  assert.equal(saves.length, 2)
  assert.deepEqual(saves.map((c) => c.url.endsWith('_checked')), [false, true], 'Add uses save_show; Edit uses the checked form so a stale tab cannot replace ticket or poster details (MAINT-17B)')
  assert.deepEqual(saves[1].sent.p_expected, {}, 'an edit that sends no ticket or poster keys expects nothing')
  // FT-0321, DR-519: an edit also reads the stored start and its venue's zone, to keep an untouched start; that read changes nothing.
  assert.equal(calls.filter((c) => !/shows\?select=date_time/.test(c.url)).length, 2, 'no separate show insert, update or lineup call')
  for (const save of saves) {
    assert.deepEqual(save.sent.p_lineup.map((e) => [e.name, e.position, e.artist_id]), [['Billed Act', 'Headliner', SERIES], ['Legacy Shape', 'Support', null]], 'billing, order and identity links travel with the show')
    assert.equal(Object.hasOwn(save.sent.p_show, 'show_artists'), false, 'the lineup never travels as a show field')
  }
  assert.equal(saves[1].sent.p_show_id, SHOW)

  calls.length = 0
  const withoutLineup = { ...body }
  delete withoutLineup.show_artists
  assert.equal((await showRoute.PUT(json('PUT', withoutLineup), ctx({ id: SHOW }))).status, 200)
  assert.equal(calls.at(-1).sent.p_lineup, null, 'an edit without a lineup leaves the lineup as it is')

  calls.length = 0
  assert.equal((await duplicateRoute.POST(new Request('http://x', { method: 'POST' }), ctx({ id: SHOW }))).status, 200)
  const dup = calls.find((c) => /\/rpc\/save_show(_checked)?$/.test(c.url))
  assert.equal(dup.sent.p_show_id, null)
  assert.deepEqual(dup.sent.p_lineup.map((e) => [e.name, e.position, e.artist_id]), [['Kept', 'Headliner', SERIES]], 'the copy keeps the linked lineup; unsaveable entries are left out')
  assert.equal(Object.hasOwn(dup.sent.p_show, 'series_id'), false, 'the copy never joins the series')

  handleRequest = () => assert.fail('an invalid lineup must not reach the database')
  const invalid = await showsRoute.POST(json('POST', { ...body, show_artists: [{ name: 'X', position: 'Opener' }] }))
  assert.equal(invalid.status, 400)

  const refusals = [
    [{ code: '23503', message: 'An artist in this lineup no longer exists.' }, 400, 'An artist in this lineup no longer exists.'],
    [{ code: '23503', message: 'insert or update on table "show_lineup" violates foreign key constraint "show_lineup_artist_id_fkey"' }, 400, 'An artist in this lineup no longer exists.'],
    [{ code: '23503', message: 'violates foreign key constraint "shows_venue_id_fkey"' }, 400, 'That venue no longer exists'],
    [{ code: 'P0002', message: 'Show not found.' }, 404, 'Show not found'],
    [{ code: '42501', message: 'Only members can save a show.' }, 403, 'Only members can save a show.'],
    [{ code: '22023', message: 'A lineup entry needs a billing position.' }, 400, 'A lineup entry needs a billing position.'],
    [{ code: 'XX000', message: 'internal detail that must not leak' }, 500, 'Could not update show'],
  ]
  for (const [error, status, message] of refusals) {
    handleRequest = (url) => /shows\?select=date_time/.test(String(url)) ? Response.json({ date_time: '2027-06-02T00:00:00Z', time_local: '20:00:00', venue_id: null, place: null }) : Response.json(error, { status: 400 })
    const response = await showRoute.PUT(json('PUT', body), ctx({ id: SHOW }))
    assert.equal(response.status, status, error.message)
    assert.deepEqual(await response.json(), { error: message })
  }
})

test('An edit writes only what differs from the show that was opened, and names what it had loaded', async () => {
  const opened = { title: 'Night', notes: null, google_photos_url: null, series_id: SERIES, date_time: '2027-06-02T00:00:00+00:00', time_local: '20:00:00', venue_id: null, venue: 'Venue Hall', city: 'Boston' }
  const body = { title: 'Night', date_local: '2027-06-01', time_local: '20:00', city: 'Boston', venue: 'Venue Hall', venue_id: null, series_id: SERIES, notes: '', google_photos_url: '', opened_show: opened }
  let save, refusal = null
  handleRequest = (url, init) => {
    // Meanwhile somebody else moved the show by a day.
    if (/shows\?select=date_time/.test(String(url))) return Response.json({ date_time: '2027-06-03T00:00:00Z', time_local: '20:00:00', venue_id: null, place: null })
    save = JSON.parse(init.body)
    return refusal ? Response.json(refusal, { status: 409 }) : Response.json({ id: SHOW })
  }
  const put = async (extra) => { const response = await showRoute.PUT(json('PUT', { ...body, ...extra }), ctx({ id: SHOW })); return [response.status, await response.json()] }
  assert.equal((await put({ notes: 'Doors moved' }))[0], 200)
  assert.deepEqual(save.p_show, { notes: 'Doors moved' }, 'the title, the start, the place and the group are not written back')
  assert.deepEqual(save.p_expected, opened)
  await put({})
  assert.deepEqual(save.p_show, {})
  await put({ series_id: '' })
  assert.deepEqual(save.p_show, { series_id: null })
  await put({ time_local: '21:00' })
  assert.deepEqual(save.p_show, { date_time: '2027-06-02T01:00:00.000Z', time_local: '21:00', city: 'Boston', venue: 'Venue Hall', venue_id: null }, 'a start goes with its place')
  // Set times are counted from the start of the form, so that start has to be the one that is stored.
  await put({ set_times: [{ slot: 0, entry_id: SERIES, item_id: null, was: null, start: '21:00', end: '' }] })
  assert.equal(save.p_show.date_time, '2027-06-02T00:00:00.000Z')
  await put({ opened_show: undefined })
  assert.equal(save.p_show.title, 'Night', 'a page of the previous version is saved as before')
  refusal = { code: 'PT409', message: 'Somebody else changed this show since you opened it. Nothing was saved.', details: 'show_fields_changed' }
  assert.deepEqual(await put({ title: 'Mine' }), [409, { error: refusal.message, reason: 'fields' }])
  assert.equal((await put({ opened_show: { date_time: 'yesterday' } }))[0], 400)
})

test('V2.2.5: set times and a presale travel with the show in one save_show_details call, read on the venue\'s clock; without them nothing changes', async () => {
  const VENUE = '40000000-0000-4000-8000-000000000009'
  const body = { title: 'Night', date_local: '2027-03-13', time_local: '21:00', venue_id: VENUE, ticket_provider: '', show_artists: [{ name: 'Act', position: 'Headliner', artist_id: SERIES }] }
  const set = { slot: 0, entry_id: null, item_id: null, was: null, start: '23:30', end: '00:45' }
  const calls = []
  handleRequest = (url, init) => {
    if (String(url).includes('/rest/v1/venues')) return Response.json({ id: VENUE, name: 'Lakeside', city: 'Chicago', time_zone: 'America/Chicago' })
    if (String(url).includes('/rest/v1/shows')) return Response.json({ date_time: '2027-03-14T04:00:00Z', time_local: '21:00:00', venue_id: VENUE, place: { time_zone: 'America/Chicago' } })
    calls.push({ name: String(url).split('/rpc/')[1], sent: JSON.parse(init.body) })
    return Response.json({ id: SHOW, title: 'T', date_time: '2030-01-01T01:00:00Z', venue: 'V', city: 'Chicago' })
  }
  assert.equal((await showsRoute.POST(json('POST', { ...body, set_times: [set] }))).status, 200)
  assert.equal(calls[0].name, 'save_show_details')
  assert.equal(calls[0].sent.p_show.date_time, '2027-03-14T03:00:00.000Z')
  assert.deepEqual(calls[0].sent.p_set_times, [{ slot: 0, entry_id: null, item_id: null, was: null, starts_at: '2027-03-14T05:30:00.000Z', ends_at: '2027-03-14T06:45:00.000Z' }])
  assert.equal(calls[0].sent.p_presale, null)

  const presale = { type: 'fan_club', startsLocal: '2099-02-01T10:00', timeZone: 'America/Chicago', provider: 'AXS', link: null, code: null }
  assert.equal((await showRoute.PUT(json('PUT', { ...body, presale }), ctx({ id: SHOW }))).status, 200)
  assert.deepEqual([calls[1].name, calls[1].sent.p_presale.starts_at, calls[1].sent.p_set_times], ['save_show_details', '2099-02-01T16:00:00.000Z', []])
  // The stored start is an hour late: kept while untouched, computed anew once the member says the clock is right.
  assert.equal(calls[1].sent.p_show.date_time, '2027-03-14T04:00:00.000Z')
  assert.equal((await showRoute.PUT(json('PUT', { ...body, correct_start: true }), ctx({ id: SHOW }))).status, 200)
  assert.deepEqual([calls[2].name, calls[2].sent.p_show.date_time], ['save_show_checked', '2027-03-14T03:00:00.000Z'])

  calls.length = 0
  for (const [wrong, status] of [[{ set_times: [{ ...set, start: '25:00' }] }, 400], [{ set_times: [{ ...set, start: '' }] }, 400], [{ set_times: [{ ...set, stage: 'x' }] }, 400], [{ presale: { ...presale, startsLocal: '2020-01-01T10:00' } }, 422], [{ presale: { ...presale, provider: '' } }, 400]]) {
    assert.equal((await showsRoute.POST(json('POST', { ...body, ...wrong }))).status, status, JSON.stringify(wrong))
  }
  assert.equal(calls.length, 0, 'nothing wrong reaches the database')
})

test('duplicating a show never copies its series', () => {
  const source = readFileSync(new URL('../../app/api/shows/[id]/duplicate/route.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /series/i)
})

test('series routes: signed-out callers get 401 and nothing is read or written', async () => {
  handleRequest = () => assert.fail('a signed-out request reached the database')
  const calls = [
    () => seriesList.GET(), () => seriesList.POST(json('POST', { name: 'T' })),
    () => seriesOne.GET(new Request('http://x'), ctx({ id: SERIES })), () => seriesOne.PATCH(json('PATCH', { name: 'T' }), ctx({ id: SERIES })),
    () => seriesOne.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: SERIES })),
    () => seriesShows.POST(json('POST', { show_ids: [SHOW] }), ctx({ id: SERIES })),
    () => seriesShow.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: SERIES, showId: SHOW })),
    () => candidates.GET(new Request('http://x'), ctx({ id: SERIES })),
  ]
  for (const call of calls) assert.equal((await signedOut(call)).status, 401)
})

test('the question before a move says nothing about badges: an earned one stays with its date, whatever the group and the day', async () => {
  const { leavingNotes, arrivingNotes } = await import('../../lib/group-membership.ts')
  const now = new Date('2026-08-01T00:00:00Z')
  const fest = { id: 'f', name: 'Fest', type: 'festival' }, tour = { id: 't', name: 'Tour', type: 'tour' }, other = { id: 'o', name: 'Series', type: 'other' }
  const day = (id, date) => ({ id, title: id, date_time: `${date}T20:00:00Z` })
  const held = [day('a', '2026-07-10'), day('b', '2026-07-11')], ahead = [day('c', '2026-09-10'), day('d', '2026-09-11')]
  const stays = ['Whole-festival expenses, the festival guide and the festival color stay with “Fest”.']
  assert.deepEqual([leavingNotes(fest, held, [held[1]], now), leavingNotes(fest, ahead, [ahead[1]], now)], [stays, stays])
  assert.deepEqual([leavingNotes(tour, [], [held[0]], now), leavingNotes(other, [], [held[0]], now)], [[], []])
  assert.deepEqual([arrivingNotes(fest, held, [day('e', '2026-07-12')], now), arrivingNotes(fest, ahead, [day('e', '2026-09-12')], now)], [[], []])
})

test('series membership routes are for administrators: a member is told so and nothing is read or written', async () => {
  handleRequest = () => assert.fail('a member’s request reached the database')
  for (const call of [
    () => seriesShows.POST(json('POST', { show_ids: [SHOW] }), ctx({ id: SERIES })),
    () => seriesShow.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: SERIES, showId: SHOW })),
    () => candidates.GET(new Request('http://x'), ctx({ id: SERIES })),
  ]) {
    const response = await asMember(call)
    assert.deepEqual([response.status, await response.json()], [403, { error: 'You don’t have permission to change the group of an existing show.' }])
  }
  // Where the database refuses all the same, the answer says why instead of failing.
  handleRequest = (url, init) => init.method === 'PATCH' ? Response.json({ code: '42501', message: 'x' }, { status: 403 }) : Response.json([{ id: SHOW, title: 'One', date_time: '2027-01-01T00:00:00Z', series_id: null, group: null }])
  assert.equal((await seriesShows.POST(json('POST', { show_ids: [SHOW] }), ctx({ id: SERIES }))).status, 403)
  assert.equal((await seriesShow.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: SERIES, showId: SHOW }))).status, 403)
})

test('series routes: malformed ids and invalid bodies are refused before the database is touched', async () => {
  handleRequest = () => assert.fail('an invalid request reached the database')
  assert.equal((await seriesOne.GET(new Request('http://x'), ctx({ id: 'nope' }))).status, 400)
  assert.equal((await seriesOne.PATCH(json('PATCH', { name: 'T' }), ctx({ id: 'nope' }))).status, 400)
  assert.equal((await seriesOne.DELETE(new Request('http://x'), ctx({ id: 'nope' }))).status, 400)
  assert.equal((await seriesShows.POST(json('POST', { show_ids: [SHOW] }), ctx({ id: 'nope' }))).status, 400)
  assert.equal((await seriesShow.DELETE(new Request('http://x'), ctx({ id: SERIES, showId: 'nope' }))).status, 400)
  assert.equal((await candidates.GET(new Request('http://x'), ctx({ id: 'nope' }))).status, 400)
  for (const body of [{ name: 'T' }, { name: 'T', type: null }, { name: 'T', type: 'residency' },
    { name: '', type: 'tour' }, { name: 'T', type: 'tour', artwork_url: 'https://example.com/a.png' },
    { name: 'T', type: 'tour', id: SERIES }, { name: 'x'.repeat(121), type: 'tour' }]) {
    assert.equal((await seriesList.POST(json('POST', body))).status, 400, JSON.stringify(body))
  }
  assert.equal((await seriesOne.PATCH(json('PATCH', {}), ctx({ id: SERIES }))).status, 400)
  assert.equal((await seriesOne.PATCH(json('PATCH', { type: null }), ctx({ id: SERIES }))).status, 400)
  assert.equal((await seriesOne.PATCH(json('PATCH', { type: 'residency' }), ctx({ id: SERIES }))).status, 400)
  assert.equal((await seriesShows.POST(json('POST', { show_ids: [] }), ctx({ id: SERIES }))).status, 400)
  assert.equal((await seriesShows.POST(json('POST', { show_ids: ['nope'] }), ctx({ id: SERIES }))).status, 400)
  assert.equal((await seriesList.POST(new Request('http://x', { method: 'POST', body: '{' }))).status, 400)
})

test('series routes: create and list use the member session, count empty series and never take an id from the client', async () => {
  let inserted
  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/show_series')
    inserted = JSON.parse(init.body)
    return Response.json({ id: SERIES, name: 'Tour', description: null, artwork_url: STORE_URL, type: 'tour' })
  }
  const created = await seriesList.POST(json('POST', { name: ' Tour ', artwork_url: STORE_URL, type: 'tour' }))
  assert.equal(created.status, 201)
  assert.deepEqual(inserted, { name: 'Tour', artwork_url: STORE_URL, type: 'tour' })
  assert.equal((await created.json()).series.type, 'tour')
  handleRequest = () => Response.json([
    { id: SERIES, name: 'Tour', description: null, artwork_url: null, type: 'tour', shows: [{ date_time: '2027-01-03T01:00:00Z' }, { date_time: '2027-01-01T01:00:00Z' }] },
    { id: other.id, name: 'Empty', description: null, artwork_url: null, type: null, shows: [] },
  ])
  const list = await (await seriesList.GET()).json()
  assert.deepEqual(list.series.map((s) => [s.name, s.type, s.show_count, s.first_date, s.last_date]),
    [['Tour', 'tour', 2, '2027-01-01T01:00:00Z', '2027-01-03T01:00:00Z'], ['Empty', null, 0, null, null]], 'an empty legacy group stays discoverable')
})

test('group PATCH changes only submitted fields and preserves the legacy group ID', async () => {
  let stored = { id: SERIES, name: 'Legacy group', type: null }
  const patches = []
  handleRequest = (url, init) => {
    assert.equal(url.pathname, '/rest/v1/show_series')
    assert.equal(read(url).get('id'), `eq.${SERIES}`)
    const patch = JSON.parse(init.body)
    patches.push(patch)
    stored = { ...stored, ...patch }
    return Response.json([stored])
  }
  for (const [patch, type] of [[{ name: 'Renamed' }, null], [{ type: 'other' }, 'other'], [{ type: 'festival' }, 'festival'], [{ description: 'Edited' }, 'festival']]) {
    const response = await seriesOne.PATCH(json('PATCH', patch), ctx({ id: SERIES }))
    assert.equal(response.status, 200)
    const { series } = await response.json()
    assert.equal(series.id, SERIES)
    assert.equal(series.type, type)
    assert.deepEqual(patches.at(-1), patch)
  }
})

test('series page route: a missing series is 404; shows come back in date order with only the caller\'s own ticket data', async () => {
  handleRequest = (url) => url.pathname.endsWith('/show_series') ? Response.json([]) : assert.fail('shows read for a missing series')
  assert.equal((await seriesOne.GET(new Request('http://x'), ctx({ id: SERIES }))).status, 404)
  const seen = []
  handleRequest = (url) => {
    seen.push(url)
    if (url.pathname.endsWith('/show_series')) return Response.json([{ id: SERIES, name: 'Tour', description: null, artwork_url: null }])
    if (read(url).get('select')?.includes('schedule:show_schedule_items')) return Response.json([], { headers: { 'Content-Range': '*/0' } })
    // The RSVP read, its duplicate check (run alongside it since P9-27) and the guest counts (FT-0315) are not show queries.
    if (url.pathname.endsWith('/rsvps') || url.pathname.endsWith('/rsvp_guests') || url.pathname.endsWith('/rpc/claimed_duplicate_rsvps') || url.pathname.endsWith('/rpc/my_show_self_delete_windows')) return Response.json([], { headers: { 'Content-Range': '*/0' } })
    // MAINT-15 part B: every show of the group, in complete pages verified against the exact count.
    return Response.json([{ id: SHOW, title: 'T', date_time: '2030-01-01T00:00:00Z', rsvps: [], show_ticket_status: [], show_ticket_private: [], series: null }],
      { headers: { 'Content-Range': '0-0/1' } })
  }
  const response = await seriesOne.GET(new Request('http://x'), ctx({ id: SERIES }))
  assert.equal(response.status, 200)
  assert.equal((await response.clone().json()).shows.length, 1)
  const showsUrl = seen.find((url) => url.pathname.endsWith('/shows'))
  assert.equal(read(showsUrl).get('series_id'), 'eq.' + SERIES)
  assert.equal(read(showsUrl).get('order'), 'date_time.asc,id.asc')
  assert.equal(read(showsUrl).get('show_ticket_private.user_id'), 'eq.' + me)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')

  // A count the pages cannot reach is a visible error, never a silently shortened list.
  handleRequest = (url) => {
    if (url.pathname.endsWith('/show_series')) return Response.json([{ id: SERIES, name: 'Tour', description: null, artwork_url: null }])
    if (read(url).get('select')?.includes('schedule:show_schedule_items')) return Response.json([], { headers: { 'Content-Range': '*/0' } })
    return Response.json([{ id: SHOW, title: 'T', date_time: '2030-01-01T00:00:00Z', rsvps: [], show_ticket_status: [], show_ticket_private: [], series: null }],
      { headers: { 'Content-Range': '0-0/2' } })
  }
  const quiet = console.error
  console.error = () => {}
  try {
    assert.equal((await seriesOne.GET(new Request('http://x'), ctx({ id: SERIES }))).status, 500)
  } finally {
    console.error = quiet
  }
})

test('series delete: only for whoever may delete groups, and the database says what stands in its way', async () => {
  const remove = () => seriesOne.DELETE(new Request('http://x', { method: 'DELETE' }), ctx({ id: SERIES }))
  handleRequest = () => assert.fail('a request without the permission reached the database')
  assert.equal((await asMember(remove)).status, 403)
  assert.equal((await holding(['groups.manage'], remove)).status, 403, 'managing groups is not enough')
  let status, asked
  handleRequest = (url, init) => { asked = [url.pathname, JSON.parse(init.body)]; return Response.json(status) }
  for (const [answer, code, text] of [['deleted', 200], ['not_found', 404, /not found/], ['recycled_show', 409, /recycling bin/], ['festival', 409, /Only a full administrator/], ['anything new', 500]]) {
    status = answer
    const response = await holding(['groups.manage', 'groups.delete'], remove)
    assert.equal(response.status, code, answer)
    if (text) assert.match((await response.json()).error, text)
  }
  assert.deepEqual(asked, ['/rest/v1/rpc/delete_group', { p_id: SERIES }])
  handleRequest = () => Response.json({ code: '42501', message: 'x' }, { status: 403 })
  assert.equal((await remove()).status, 403, 'the database asks again')
  const source = readFileSync(new URL('../../app/api/series/[id]/route.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /createSupabaseAdminClient|app_admins/, 'the route never uses the service role')
})

test('series membership routes: shows without a group are added, one in another group moves only when that was agreed to, detach is scoped to the series', async () => {
  const MOVED = '10000000-0000-4000-8000-0000000000aa', ELSE = '30000000-0000-4000-8000-0000000000bb', THIRD = '30000000-0000-4000-8000-0000000000cc'
  const group = { id: ELSE, name: 'Old Festival', type: 'festival' }
  let stored, writes, updated
  handleRequest = (url, init) => {
    if (url.pathname.endsWith('/show_series')) return Response.json([{ id: SERIES, name: 'Here', type: 'tour' }])
    if (url.searchParams.has('series_id')) return Response.json([{ ...elsewhere, group: undefined }])
    if (init.method !== 'PATCH') return Response.json(stored.filter((show) => read(url).get('id').includes(show.id)))
    writes.push({ url, body: JSON.parse(init.body) })
    return updated()
  }
  const at = (shows, write = () => Response.json(writes.at(-1).url.searchParams.get('id').slice(4, -1).split(',').map((id) => ({ id })))) => { stored = shows; writes = []; updated = write }
  const post = (body) => seriesShows.POST(json('POST', body), ctx({ id: SERIES }))
  const loose = (id) => ({ id, title: id === SHOW ? 'One' : 'Two', series_id: null, group: null })
  const elsewhere = { id: MOVED, title: 'Day two', date_time: '2099-06-02T00:00:00Z', series_id: ELSE, group }

  at([loose(SHOW), loose(OTHER)])
  const added = await post({ show_ids: [SHOW, OTHER, SHOW] })
  assert.equal(added.status, 200)
  assert.deepEqual(writes[0].body, { series_id: SERIES }, 'only series_id is written, so nothing recorded on a show changes')
  assert.equal(read(writes[0].url).get('id'), `in.(${SHOW},${OTHER})`, 'duplicates are collapsed')
  assert.equal(read(writes[0].url).get('or'), '(series_id.is.null)', 'and only where they still have no group')

  at([loose(SHOW), elsewhere])
  const asked = await post({ show_ids: [SHOW, MOVED] })
  assert.equal(asked.status, 409)
  const question = await asked.json()
  assert.deepEqual([question.moving, question.to], [[{ id: MOVED, title: 'Day two', group }], { id: SERIES, name: 'Here', type: 'tour' }], 'what would move, from where and to where')
  assert.match(question.notes.join(' '), /Whole-festival expenses, the festival guide and the festival color stay with “Old Festival”.*has no days left/, 'and what stays behind')
  assert.equal(writes.length, 0, 'nothing at all is written before the answer')
  assert.equal((await post({ show_ids: [SHOW, MOVED], moves: [{ show_id: MOVED, from: THIRD }] })).status, 409, 'it was moved meanwhile: asked again')
  assert.equal(writes.length, 0)
  const agreed = await post({ show_ids: [SHOW, MOVED], moves: [{ show_id: MOVED, from: ELSE }] })
  assert.deepEqual([agreed.status, (await agreed.json()).added], [200, 2])
  assert.equal(read(writes[0].url).get('or'), `(series_id.is.null,and(series_id.eq.${ELSE},id.in.(${MOVED})))`, 'only from the group it was agreed for')

  at([{ ...loose(SHOW), series_id: SERIES, group: { id: SERIES, name: 'Here', type: 'tour' } }, loose(OTHER)])
  assert.equal((await (await post({ show_ids: [SHOW, OTHER] })).json()).added, 1, 'a show that is here already is not added again')
  assert.equal(read(writes[0].url).get('id'), `in.(${OTHER})`)
  at([{ ...loose(SHOW), series_id: SERIES, group: null }])
  assert.deepEqual([(await (await post({ show_ids: [SHOW] })).json()).added, writes.length], [0, 0])
  at([loose(SHOW)])
  assert.equal((await post({ show_ids: [SHOW, OTHER] })).status, 409, 'a show that is gone is reported, not hidden')
  assert.equal(writes.length, 0)
  at([loose(SHOW), loose(OTHER)], () => Response.json([{ id: SHOW }]))
  const partial = await post({ show_ids: [SHOW, OTHER] })
  assert.deepEqual([partial.status, (await partial.json()).added], [409, 1])
  at([loose(SHOW)], () => Response.json({ code: '23503' }, { status: 409 }))
  assert.equal((await post({ show_ids: [SHOW] })).status, 404)
  assert.equal((await post({ show_ids: [SHOW], moves: [{ show_id: SHOW, from: 'nope' }] })).status, 400)

  let detach
  handleRequest = (url, init) => { detach = { url, body: JSON.parse(init.body) }; return Response.json([{ id: SHOW }]) }
  assert.equal((await seriesShow.DELETE(new Request('http://x'), ctx({ id: SERIES, showId: SHOW }))).status, 200)
  assert.deepEqual(detach.body, { series_id: null })
  assert.equal(read(detach.url).get('series_id'), 'eq.' + SERIES, 'only a show of this series can be detached through it')
  handleRequest = () => Response.json([])
  assert.equal((await seriesShow.DELETE(new Request('http://x'), ctx({ id: SERIES, showId: SHOW }))).status, 404)

})

test('series candidates: ungrouped by default, other groups on request, by date, act and group name; the text is sanitized and the list limited', async () => {
  const PLAYED = '10000000-0000-4000-8000-0000000000dd', NAMED = '30000000-0000-4000-8000-0000000000ee'
  let search, asked, rows = [{ id: OTHER, title: 'Loose' }]
  handleRequest = (url) => {
    asked.push(url.pathname.split('/').at(-1))
    if (url.pathname.endsWith('/show_lineup')) return Response.json([{ show_id: PLAYED }, { show_id: PLAYED }])
    if (url.pathname.endsWith('/show_series')) return Response.json([{ id: NAMED }])
    search = url
    return Response.json(rows)
  }
  const get = async (query) => { asked = []; const response = await candidates.GET(new Request('http://x/c?' + query), ctx({ id: SERIES })); assert.equal(response.status, 200); return response.json() }
  await get('q=' + encodeURIComponent('a),series_id.eq.x,(b%'))
  assert.equal(read(search).get('series_id'), 'is.null')
  assert.equal(read(search).get('limit'), '31', 'one more than is listed')
  assert.deepEqual(asked, ['show_lineup', 'shows'], 'group names are not searched for shows that have none')
  const conditions = read(search).get('or').replace(/^\(|\)$/g, '').split(',')
  assert.equal(conditions.length, 4, 'user text cannot add a filter condition')
  assert.ok(conditions.slice(0, 3).every((condition) => /^(title|venue|city)\.ilike\.%[^(),%]*%$/.test(condition)), conditions.join('|'))
  assert.equal(conditions[3], `id.in.(${PLAYED})`, 'an act of the lineup finds its shows')

  await get('q=winter&in=other&when=upcoming')
  assert.deepEqual(read(search).getAll('series_id'), ['not.is.null', `neq.${SERIES}`], 'never the shows that are in this group')
  assert.match(read(search).get('or'), new RegExp(`series_id\\.in\\.\\(${NAMED}\\)`))
  assert.match(read(search).get('date_time'), /^gte\./)
  assert.match(read(search).get('order'), /^date_time\.asc/, 'the next one first')
  await get('when=past')
  assert.match(read(search).get('date_time'), /^lt\./)
  assert.deepEqual(asked, ['shows'], 'without text nothing else is read')
  assert.equal((await get('')).more, false)
  rows = Array.from({ length: 31 }, (_, i) => ({ id: String(i) }))
  const full = await get('')
  assert.deepEqual([full.shows.length, full.more], [30, true])
})

test('past shows route: the grouped view adds series dates apart from the page, in one capped query, and the page itself never changes', async () => {
  const pageRow = (id, series_id) => ({ id, date_time: '2020-01-01T01:00:00Z', series_id, rsvps: [] })
  const queries = []
  handleRequest = (url) => {
    // The RSVP read, its duplicate check (run alongside it since P9-27) and the guest counts (FT-0315) are not show queries.
    if (url.pathname.endsWith('/rsvps') || url.pathname.endsWith('/rsvp_guests') || url.pathname.endsWith('/rpc/claimed_duplicate_rsvps') || url.pathname.endsWith('/rpc/my_show_self_delete_windows')) return Response.json([], { headers: { 'Content-Range': '*/0' } })
    queries.push(url)
    if (read(url).get('select')?.includes('schedule:show_schedule_items')) return Response.json([], { headers: { 'Content-Range': '*/0' } })
    if (read(url).get('series_id')?.startsWith('in.')) return Response.json([pageRow('extra1', SERIES), pageRow('extra2', SERIES)])
    return Response.json([pageRow('p1', SERIES), pageRow('p2', null)], { headers: { 'content-range': '0-1/45' } })
  }
  const plain = await (await pastRoute.GET(new Request('http://x/api/shows/past?page=1&limit=20&sort=latest'))).json()
  assert.equal(queries.length, 2, 'the ungrouped request reads ongoing timing and one page')
  assert.ok(read(queries[0]).getAll('date_time').some((value) => value.startsWith('gte.')), 'timing uses a bounded recent window')
  assert.equal('seriesShows' in plain, false)
  queries.length = 0
  const grouped = await (await pastRoute.GET(new Request('http://x/api/shows/past?page=1&limit=20&sort=latest&group=1'))).json()
  assert.deepEqual(grouped.shows.map((s) => s.id), plain.shows.map((s) => s.id), 'the page and its pagination are identical')
  assert.deepEqual(grouped.pagination, plain.pagination)
  assert.equal(queries.length, 3, 'the grouped view adds one query for all series on the page')
  assert.deepEqual(grouped.seriesShows.map((s) => s.id), ['extra1', 'extra2'])
  assert.equal(grouped.seriesShowsTruncated, false)
  const extraQuery = queries.find((url) => read(url).get('series_id')?.startsWith('in.'))
  assert.equal(read(extraQuery).get('series_id'), `in.(${SERIES})`)
  assert.equal(read(extraQuery).get('id'), 'not.in.(p1,p2)', 'rows already on the page are excluded')
  assert.ok(read(extraQuery).getAll('date_time').some((value) => value.startsWith('lt.')), 'only past dates')
  // Over the cap: no partial series card, the client is told to fall back.
  handleRequest = (url) => {
    // The RSVP read, its duplicate check (run alongside it since P9-27) and the guest counts (FT-0315) are not show queries.
    if (url.pathname.endsWith('/rsvps') || url.pathname.endsWith('/rsvp_guests') || url.pathname.endsWith('/rpc/claimed_duplicate_rsvps') || url.pathname.endsWith('/rpc/my_show_self_delete_windows')) return Response.json([], { headers: { 'Content-Range': '*/0' } })
    if (read(url).get('select')?.includes('schedule:show_schedule_items')) return Response.json([], { headers: { 'Content-Range': '*/0' } })
    return read(url).get('series_id')?.startsWith('in.')
      ? Response.json(Array.from({ length: 301 }, (_, i) => pageRow('e' + i, SERIES)))
      : Response.json([pageRow('p1', SERIES)], { headers: { 'content-range': '0-0/1' } })
  }
  const capped = await (await pastRoute.GET(new Request('http://x/api/shows/past?group=1'))).json()
  assert.equal(capped.seriesShowsTruncated, true)
  assert.deepEqual(capped.seriesShows, [])
})
