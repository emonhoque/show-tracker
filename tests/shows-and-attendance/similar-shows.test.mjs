// FT-0056: the duplicate notice in Add Show. The rule is Bulk Import's (lib/show-import/review.ts); the read is one
// Eastern day of shows through the member's own session, narrowed to what the notice shows.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { createClient } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'

const me = '20000000-0000-4000-8000-000000000002'
const ARTIST = '60000000-0000-4000-8000-000000000001'
const VENUE = '70000000-0000-4000-8000-000000000001'

let handleRequest
const client = createClient('http://localhost:54321', 'fixture-key', { global: { fetch: (url, init) => handleRequest(new URL(url), init) } })
globalThis.similarTestSession = { supabase: client, user: { id: me } }
const stubs = {
  '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.similarTestSession',
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => { throw Error("Unexpected admin client") }',
  'server-only': '',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const route = await import('../../app/api/shows/similar/route.ts')
const { findSimilarShows } = await import('../../lib/show-similar.ts')

const read = (url) => url.searchParams

test('the similar-shows read validates the date, requires a session and reads that day and one on each side', async () => {
  handleRequest = () => assert.fail('an invalid date must not reach the database')
  for (const date of ['', '2026-13-01', '2026-02-30', 'x', '2026-12', null]) {
    assert.equal((await route.GET(new Request('http://x/api/shows/similar' + (date === null ? '' : `?date=${date}`)))).status, 400, String(date))
  }
  const saved = globalThis.similarTestSession
  globalThis.similarTestSession = { supabase: client, user: null }
  try { assert.equal((await route.GET(new Request('http://x/api/shows/similar?date=2026-12-12'))).status, 401) } finally { globalThis.similarTestSession = saved }

  const urls = []
  handleRequest = (url) => { urls.push(url); return Response.json([]) }
  for (const [date, start, end] of [
    ['2026-12-12', '2026-12-11T00:00:00Z', '2026-12-14T00:00:00Z'],
    ['2026-03-01', '2026-02-28T00:00:00Z', '2026-03-03T00:00:00Z'],
    ['2026-12-31', '2026-12-30T00:00:00Z', '2027-01-02T00:00:00Z'],
  ]) {
    const response = await route.GET(new Request(`http://x/api/shows/similar?date=${date}`))
    assert.equal(response.status, 200, date)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const query = read(urls.at(-1))
    assert.deepEqual(query.getAll('date_time').sort(), [`gte.${start}`, `lt.${end}`], date)
  }
})

test('only the shows whose day at their own venue is the one asked for are returned (DR-519)', async () => {
  const at = (id, date_time, time_zone) => ({ id, slug: id, title: id, date_time, time_local: '20:00', venue: 'Hall', city: 'X', venue_id: VENUE, show_artists: [],
    venue_place: time_zone === undefined ? null : { region: null, country: null, time_zone } })
  handleRequest = () => Response.json([
    at('eastern', '2026-12-13T01:00:00Z', null), at('no-venue', '2026-12-13T01:00:00Z', undefined), at('next-day-eastern', '2026-12-13T06:00:00Z', null),
    at('late-in-la', '2026-12-13T07:30:00Z', 'America/Los_Angeles'), at('tokyo-next-day', '2026-12-12T16:00:00Z', 'Asia/Tokyo'), at('tokyo', '2026-12-12T10:00:00Z', 'Asia/Tokyo'),
  ])
  const { shows } = await (await route.GET(new Request('http://x/api/shows/similar?date=2026-12-12'))).json()
  assert.deepEqual(shows.map((show) => show.id), ['eastern', 'no-venue', 'late-in-la', 'tokyo'])
  assert.deepEqual(shows.map((show) => show.venue_place), [{ region: null, country: null }, null, { region: null, country: null }, { region: null, country: null }])
})

test('the similar-shows read exposes only what the notice shows: no notes, tickets, posters, RSVPs or the lineup\'s links', async () => {
  let select = ''
  handleRequest = (url) => {
    select = read(url).get('select')
    return Response.json([{
      id: 's1', slug: 'tour-night', title: 'Tour Night', date_time: '2026-12-12T20:00:00Z', time_local: '20:00', venue: 'Hall', city: 'Boston', venue_id: VENUE,
      show_artists: [{ artist: 'Headliner', artist_id: ARTIST, spotify_url: 'https://open.spotify.com/artist/x', image_url: 'https://img.example/x.png', position: 'Headliner' }, { artist: 'Opener' }],
    }])
  }
  const response = await route.GET(new Request('http://x/api/shows/similar?date=2026-12-12'))
  assert.equal(select, 'id,slug,title,date_time,time_local,venue,city,venue_id,show_artists,venue_place:venues(region,country,time_zone)')
  const { shows } = await response.json()
  assert.deepEqual(shows[0].show_artists, [{ artist: 'Headliner', artist_id: ARTIST }, { artist: 'Opener', artist_id: null }])
  for (const column of ['notes', 'ticket_url', 'poster_url', 'google_photos_url', 'created_by']) assert.ok(!(column in shows[0]), column)
})

test('a database failure is a plain 500 with no detail', async () => {
  const quiet = console.error
  console.error = () => {}
  try {
    handleRequest = () => Response.json({ code: 'XX000', message: 'secret detail' }, { status: 500 })
    const response = await route.GET(new Request('http://x/api/shows/similar?date=2026-12-12'))
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Could not load shows' })
  } finally { console.error = quiet }
})

const row = (id, over = {}) => ({
  id, slug: null, title: 'Tour Night', date_time: '2026-12-12T01:00:00Z', time_local: '20:00', venue: 'Hall', city: 'Boston', venue_id: VENUE,
  show_artists: [{ artist: 'Headliner', artist_id: ARTIST }], ...over,
})
const draft = (over = {}) => ({ date: '2026-12-11', title: 'Tour Night', time: '20:00', venue: 'Hall', city: 'Boston', venue_id: VENUE, artists: [{ name: 'Headliner', artist_id: ARTIST }], ...over })

test('similar shows follow the Bulk Import duplicate rule: the same Eastern date, then the same venue, title or a shared artist', () => {
  // 2026-12-12T01:00Z is 8:00 PM on December 11 in Boston.
  const same = findSimilarShows(draft(), [row('a')])
  assert.deepEqual(same.map((match) => [match.id, match.kind]), [['a', 'confirmed']], 'same venue, title and time')
  assert.equal(findSimilarShows(draft({ date: '2026-12-12' }), [row('a')]).length, 0, 'a different Eastern day never matches')
  assert.equal(findSimilarShows(draft(), [row('a', { date_time: '2026-12-11T01:00:00Z' })]).length, 0, 'the UTC date is not the show date')

  const kinds = (over, theirs) => findSimilarShows(draft(over), [row('a', theirs)]).map((match) => match.kind)
  assert.deepEqual(kinds({ time: '22:00' }), ['possible'], 'a later show the same night at the same venue is only a possible match')
  assert.deepEqual(kinds({ venue: 'Other Room', venue_id: null, artists: [] }, { show_artists: [] }), ['possible'], 'the same title alone')
  assert.deepEqual(kinds({ title: 'Another Name', venue: 'Other Room', venue_id: null }), ['possible'], 'a shared artist alone')
  assert.deepEqual(kinds({ title: 'Another Name', venue: 'Other Room', venue_id: null, artists: [{ name: 'Someone Else', artist_id: null }] }), [], 'nothing in common')
  assert.deepEqual(kinds({ title: 'tour  NIGHT' }), ['confirmed'], 'case and spacing are ignored')
  assert.deepEqual(kinds({ venue_id: null, venue: 'hall', city: 'boston' }, { venue_id: null }), ['confirmed'], 'the same venue text and city count as the same venue')
  assert.deepEqual(kinds({ title: 'Another Name', artists: [{ name: 'headliner', artist_id: null }] }, { show_artists: [{ artist: 'Headliner' }] }), ['possible'], 'a billed name matches without an identity')
})

test('similar shows list the likeliest repeat first, and link to the show page by its address', () => {
  const found = findSimilarShows(draft(), [
    row('later', { title: 'Late Show', time_local: '23:00', date_time: '2026-12-12T04:00:00Z', slug: 'late-show-2026-12-11' }),
    row('same', { slug: 'tour-night-2026-12-11' }),
  ])
  assert.deepEqual(found.map((match) => [match.id, match.kind]), [['same', 'confirmed'], ['later', 'possible']])
  assert.equal(found[0].path, '/shows/tour-night-2026-12-11')
  assert.equal(found[1].path, '/shows/late-show-2026-12-11')
  assert.deepEqual(found[0].lineup, ['Headliner'])
})

test('names are compared as Bulk Import compares them: Unicode form, spacing and ASCII case only; accents and punctuation are not folded', () => {
  // Only the title can match here: another venue, no shared artist.
  const apart = { venue: 'Elsewhere', venue_id: null, artists: [] }
  const titles = (mine, theirs) => findSimilarShows(draft({ ...apart, title: mine }), [row('a', { title: theirs, venue_id: null, venue: 'Hall', show_artists: [] })]).length
  assert.equal(titles('Café Night', 'Café Night'), 1, 'a decomposed accent equals the composed one')
  assert.equal(titles('Tiesto Live', 'Tiësto Live'), 0, 'an accent is not folded away')
  assert.equal(titles('ÉCLAIR', 'éclair'), 0, 'case folding is ASCII only, as in the database rule')
  assert.equal(titles('Tour: Night', 'Tour Night'), 0, 'punctuation is not dropped')
  assert.equal(titles('  Tour   Night ', 'tour night'), 1, 'edge and repeated spaces are ignored')
  // The same venue still makes either of those a possible match, so a spelling difference is not missed outright.
  assert.deepEqual(findSimilarShows(draft({ title: 'Tiesto Live' }), [row('a', { title: 'Tiësto Live' })]).map((match) => match.kind), ['possible'])
})

test('blank names never match: a blank title, venue or lineup row is not "the same" as another blank one', () => {
  const blank = row('a', { title: '', venue: '', city: '', venue_id: null, show_artists: [{ artist: '' }, { artist: '   ' }] })
  assert.deepEqual(findSimilarShows(draft({ title: '', venue: '', city: '', venue_id: null, artists: [{ name: '', artist_id: null }, { name: ' ', artist_id: null }] }), [blank]), [])
  assert.deepEqual(findSimilarShows(draft({ title: '', venue: '', venue_id: null, artists: [{ name: '', artist_id: null }] }), [row('b', { title: 'Tour Night', venue_id: null, venue: 'Other', show_artists: [{ artist: '' }] })]), [])
})

test('a past show on the chosen day counts like an upcoming one, and a different venue in another city is not the same venue', () => {
  const old = row('old', { date_time: '2019-05-05T01:00:00Z' })
  assert.deepEqual(findSimilarShows(draft({ date: '2019-05-04' }), [old]).map((match) => [match.id, match.kind]), [['old', 'confirmed']])
  assert.equal(findSimilarShows(draft({ venue_id: null, title: 'Other', artists: [] }), [row('far', { venue_id: null, city: 'Chicago', show_artists: [] })]).length, 0, 'same venue name, another city')
})

test('the similar-shows read has no "now" bound, so a past day is read too, and it is capped', async () => {
  const urls = []
  handleRequest = (url) => { urls.push(url); return Response.json([]) }
  const response = await route.GET(new Request('http://x/api/shows/similar?date=2019-05-04'))
  assert.equal(response.status, 200)
  assert.deepEqual(read(urls[0]).getAll('date_time').sort(), ['gte.2019-05-03T00:00:00Z', 'lt.2019-05-06T00:00:00Z'])
  assert.equal(read(urls[0]).get('limit'), '300')
})
