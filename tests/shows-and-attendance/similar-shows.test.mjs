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

test('the similar-shows read validates the date, requires a session and reads exactly the Eastern day', async () => {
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
    ['2026-12-12', '2026-12-12T05:00:00.000Z', '2026-12-13T05:00:00.000Z'],
    ['2026-07-04', '2026-07-04T04:00:00.000Z', '2026-07-05T04:00:00.000Z'],
    ['2026-11-01', '2026-11-01T04:00:00.000Z', '2026-11-02T05:00:00.000Z'],
    ['2026-12-31', '2026-12-31T05:00:00.000Z', '2027-01-01T05:00:00.000Z'],
  ]) {
    const response = await route.GET(new Request(`http://x/api/shows/similar?date=${date}`))
    assert.equal(response.status, 200, date)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const query = read(urls.at(-1))
    assert.deepEqual(query.getAll('date_time').sort(), [`gte.${start}`, `lt.${end}`], date)
  }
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
  assert.equal(select, 'id,slug,title,date_time,time_local,venue,city,venue_id,show_artists')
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
