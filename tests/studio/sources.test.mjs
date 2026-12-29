// Studio: the shows, wanted artists and search answers it is made from, out of what the application already reads. Synthetic data only.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/entity-page-stubs.mjs'

const { stubShows, wantedArtists } = await import('../../lib/studio/facts.ts')
const { cardFacts } = await import('../../lib/journal/server/facts.server.ts')
const { foundIn, searchArtists } = await import('../../lib/studio/artists.ts')

const fact = (id, day, venue, names, more = {}) => ({
  id, day, venue, city: 'example city', festival: null, artists: names.map((name) => name.toLowerCase()), artistIds: [], startsAt: `${day}T23:00:00Z`,
  place: venue ? { venueName: `The ${venue}`, city: 'Example City', region: null, country: 'US', stampDesign: 3 } : undefined,
  show: { title: names.join(' and '), slug: null, venue: 'Somewhere', city: 'Example City', poster_url: null },
  people: names.map((name) => ({ key: name.toLowerCase(), name, artistId: null })), ...more,
})

test('a stub says what the card of the same night says, and which visit it was', () => {
  const attended = [fact('a', '2024-03-01', 'hall', ['Fen']), fact('b', '2025-03-01', 'hall', ['Fen', 'Umber'], { show: { title: 'Fen', slug: null, poster_url: 'https://example.com/p.jpg' } }), fact('c', '2025-03-02', null, ['Umber'])]
  const shows = stubShows(attended, cardFacts)
  assert.deepEqual(shows.map(({ showId }) => showId), ['c', 'b', 'a'])
  for (const { showId, facts } of shows) { const { no, visit, again, ...rest } = facts; assert.deepEqual(rest, cardFacts(attended.find(({ id }) => id === showId))); assert.ok(no > 0 && visit >= 0 && again !== undefined) }
  assert.deepEqual([shows[1].facts.visit, shows[1].facts.again, shows[1].posterUrl], [2, { artist: 'Fen', times: 2 }, 'https://example.com/p.jpg'])
  assert.deepEqual([shows[0].facts.visit, shows[0].facts.stamp, shows[0].facts.venue], [0, null, 'Somewhere'])
  assert.deepEqual(stubShows([], cardFacts), [])
})

test('two shows of one day come in the order they began', () => {
  const day = '2025-06-01', shows = stubShows([fact('late', day, 'hall', ['Fen'], { startsAt: `${day}T23:00:00Z` }), fact('early', day, 'hall', ['Umber'], { startsAt: `${day}T18:00:00Z` })], cardFacts)
  assert.deepEqual(shows.map(({ showId, facts }) => [showId, facts.no, facts.visit]), [['late', 2, 2], ['early', 1, 1]])
})

test('only artists the member still wants to see are offered as wanted', () => {
  assert.deepEqual(wantedArtists({ entries: [{ artist_id: '1', artist_name: 'Fen', completed_at: null }, { artist_id: '2', artist_name: 'Umber', completed_at: '2025-01-01' }] }), [{ name: 'Fen', artist: '1' }])
})

test('the search answers with the artists Show Tracker knows first, under their name there', () => {
  assert.deepEqual(foundIn({ artists: [{ id: 's1', name: 'Fenn', show_tracker: null }, { id: 's2', name: 'FEN', show_tracker: { id: 'a2', artist_name: 'Fen' } }, { id: 's3', name: ' ' }, null] }), [{ name: 'Fen', artist: 'a2', spotify: 's2' }, { name: 'Fenn', spotify: 's1' }])
  for (const odd of [null, {}, { artists: 'x' }]) assert.deepEqual(foundIn(odd), [])
})

test('the search uses the route members already have, and names what went wrong', async (t) => {
  let asked = ''
  const answer = (status, body) => t.mock.method(globalThis, 'fetch', async (url) => { asked = String(url); return new Response(JSON.stringify(body), { status }) })
  answer(200, { artists: [{ id: 's1', name: 'Fen' }] })
  assert.deepEqual(await searchArtists('Fen & Umber', new AbortController().signal), [{ name: 'Fen', spotify: 's1' }])
  assert.equal(asked, '/api/artists/search?q=Fen+%26+Umber&limit=8')
  for (const [status, body, code] of [[401, {}, 'signed_out'], [503, { offline: true }, 'offline'], [503, {}, 'failed'], [429, { retry_after: 3 }, 'failed'], [500, null, 'failed']]) {
    answer(status, body)
    await assert.rejects(searchArtists('Fen', new AbortController().signal), { code })
  }
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('gone') })
  await assert.rejects(searchArtists('Fen', new AbortController().signal), { code: 'offline' })
})
