// Requests to Spotify: each one ends, each failure says what happened, and a refused access token never reads as an
// unknown artist. Spotify is a local double; nothing leaves the machine.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

process.env.SPOTIFY_CLIENT_ID = 'fixture-client'
process.env.SPOTIFY_CLIENT_SECRET = 'fixture-secret'
registerHooks({
  resolve(specifier, context, nextResolve) {
    return stubResolution({ 'server-only': 'export {}' }, specifier) ?? nextResolve(specifier, context)
  },
})

const { requestProvider } = await import('../../lib/integrations/request.server.ts')
const { spotifyReadFailure } = await import('../../lib/artist-spotify.ts')

const ARTIST = 'A'.repeat(22)
const realFetch = globalThis.fetch
const realError = console.error
let logged = []
let copy = 0
// An unanswered request keeps nothing alive by itself, so the test process would end before the limit does.
let alive

beforeEach(() => { logged = []; console.error = (...line) => { logged.push(JSON.stringify(line)) }; alive = setInterval(() => {}, 1000) })
afterEach(() => { globalThis.fetch = realFetch; console.error = realError; clearInterval(alive) })

/** The client with no token yet: it keeps the token for the life of the module. */
const freshClient = () => import(`../../lib/spotify.ts?copy=${copy += 1}`)
const answer = (status, headers) => () => new Response('private detail', { status, headers })
const token = () => Response.json({ access_token: 'fixture-token', expires_in: 3600 })
/** Never answers, and like the real fetch ends when its signal does. */
const silent = (url, init) => new Promise((_, reject) => {
  if (init.signal.aborted) reject(init.signal.reason)
  init.signal.addEventListener('abort', () => reject(init.signal.reason))
})
const spotify = ({ onToken = token, onRequest }) => {
  const seen = { token: 0, requests: [] }
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://accounts.spotify.com/')) { seen.token += 1; return onToken(url, init) }
    seen.requests.push(String(url))
    return onRequest(url, init)
  }
  return seen
}
const failure = (promise) => promise.then(() => assert.fail('it must fail'), (error) => error)

test('each answer of Spotify has its own kind, and its own text for a person', async () => {
  const cases = [
    [404, 'not_found', 400, 'Spotify has no artist with that ID.'],
    [400, 'rejected', 400, 'Spotify has no artist with that ID.'],
    [429, 'rate_limited', 429, 'Spotify is busy. Try again in a moment.'],
    [401, 'rejected', 502, 'Spotify could not be reached. Try again.'],
    [403, 'rejected', 502, 'Spotify could not be reached. Try again.'],
    [500, 'unavailable', 502, 'Spotify could not be reached. Try again.'],
    [503, 'unavailable', 502, 'Spotify could not be reached. Try again.'],
  ]
  for (const [status, kind, answered, text] of cases) {
    spotify({ onRequest: answer(status) })
    const error = await failure((await freshClient()).getArtist(ARTIST))
    assert.equal(error.kind, kind, String(status))
    assert.equal(error.status, status)
    assert.deepEqual(spotifyReadFailure(error), { status: answered, error: text }, String(status))
  }
})

test('a rate limit carries its pause in whole seconds', async () => {
  spotify({ onRequest: answer(429, { 'retry-after': '6.2' }) })
  const { getArtist, searchArtists } = await freshClient()
  assert.equal((await failure(getArtist(ARTIST))).retryAfter, 7)
  assert.equal((await failure(searchArtists('anyone'))).retryAfter, 7)
})

test('a refused, rate-limited or empty access token never reads as an unknown artist', async () => {
  for (const onToken of [answer(400), answer(401), answer(429), answer(503), () => Response.json({}), () => new Response('<html>')]) {
    const seen = spotify({ onToken, onRequest: () => assert.fail('nothing is asked without a token') })
    const error = await failure((await freshClient()).getArtist(ARTIST))
    assert.equal(error.status, undefined)
    assert.equal(spotifyReadFailure(error).error, 'Spotify could not be reached. Try again.')
    assert.equal(seen.token, 1)
  }
})

test('a rate limit of the token address says so, with its pause, and is still no answer about the artist', async () => {
  spotify({ onToken: answer(429, { 'retry-after': '30' }), onRequest: () => assert.fail('nothing is asked without a token') })
  const limited = await failure((await freshClient()).getArtist(ARTIST))
  assert.deepEqual([limited.kind, limited.asked, limited.status, limited.retryAfter], ['rate_limited', 'token', undefined, 30])
  spotify({ onToken: () => Response.json({ error: { reason: 'QUOTA_EXCEEDED' } }, { status: 429 }), onRequest: () => assert.fail('nothing is asked without a token') })
  assert.equal((await failure((await freshClient()).getArtist(ARTIST))).quotaExceeded, true)
})

test('requests at the same moment share one access token, and a failed one is asked for again', async () => {
  let working = false
  const seen = spotify({ onToken: () => (working ? token() : answer(503)()), onRequest: () => Response.json({ id: ARTIST, name: 'Anyone' }) })
  const { getArtist } = await freshClient()
  const first = await Promise.allSettled([getArtist(ARTIST), getArtist(ARTIST), getArtist(ARTIST)])
  assert.deepEqual(first.map((result) => result.status), ['rejected', 'rejected', 'rejected'])
  assert.equal(seen.token, 1)
  working = true
  await Promise.all([getArtist(ARTIST), getArtist(ARTIST), getArtist(ARTIST)])
  await getArtist(ARTIST)
  assert.equal(seen.token, 2)
})

test('a caller that stops waiting for the token does not take it from the others', async () => {
  let give
  spotify({ onToken: () => new Promise((resolve) => { give = () => resolve(token()) }), onRequest: () => Response.json({ id: ARTIST, name: 'Anyone' }) })
  const { getArtist } = await freshClient()
  const patient = getArtist(ARTIST)
  const error = await failure(getArtist(ARTIST, AbortSignal.timeout(20)))
  assert.equal(error.kind, 'timeout')
  give()
  assert.equal((await patient).name, 'Anyone')
})

test('every request has a time limit of its own when Spotify never answers', async (t) => {
  // The limits in the code, shortened: what is measured is that each call brings one.
  const limits = []
  const realTimeout = AbortSignal.timeout.bind(AbortSignal)
  t.mock.method(AbortSignal, 'timeout', (ms) => { limits.push(ms); return realTimeout(10) })
  for (const call of ['getArtist', 'searchArtists', 'getArtistAlbums', 'getAlbumTracks']) {
    spotify({ onRequest: silent })
    assert.equal((await failure((await freshClient())[call](ARTIST))).kind, 'timeout', call)
    spotify({ onToken: silent, onRequest: silent })
    assert.equal((await failure((await freshClient())[call](ARTIST))).kind, 'timeout', `${call}, waiting for the token`)
  }
  assert.ok(limits.every((ms) => ms > 0 && ms <= 10_000), limits.join(', '))
})

test('a catalog read in pages ends when its caller runs out of time, between two pages too', async () => {
  const stop = new AbortController()
  const page = (n) => ({ items: Array.from({ length: 10 }, (_, i) => ({ id: `${n}-${i}`, album_type: 'album' })), next: 'more' })
  const seen = spotify({ onRequest: () => { if (seen.requests.length === 2) stop.abort(); return Response.json(page(seen.requests.length)) } })
  const error = await failure((await freshClient()).getArtistAlbums(ARTIST, stop.signal))
  assert.equal(error.kind, 'timeout')
  assert.equal(seen.requests.length, 2)
})

test('an answer that is not what the service documents is a failure, not a value', async () => {
  const ask = (response) => requestProvider({ provider: 'Fixture', url: 'https://fixture.invalid/', timeoutMs: 1000, parse: (body) => body.items.length, fetch: async () => response })
  assert.deepEqual(await ask(Response.json({ items: [1, 2] })), { ok: true, value: 2 })
  assert.equal((await ask(Response.json({}))).failure.kind, 'bad_response')
  assert.equal((await ask(new Response('<html>'))).failure.kind, 'bad_response')
  const lost = await requestProvider({ provider: 'Fixture', url: 'https://fixture.invalid/', timeoutMs: 1000, parse: String, fetch: async () => { throw new TypeError('fetch failed') } })
  assert.deepEqual(lost, { ok: false, failure: { kind: 'unavailable' } })
})

test('the log names the service, the kind and the time, never the address, the answer or a key', async () => {
  spotify({ onRequest: answer(503) })
  await failure((await freshClient()).searchArtists('a private search'))
  spotify({ onToken: answer(401), onRequest: silent })
  await failure((await freshClient()).getArtist(ARTIST))
  assert.equal(logged.length, 2)
  assert.match(logged[0], /Spotify request failed.*"kind":"unavailable","status":503,"ms":\d+/)
  assert.doesNotMatch(logged.join(), /private|https?:|fixture-|Bearer|Basic/)
})

test('a token Spotify stopped taking is replaced once; the request then succeeds', async () => {
  let issued = 0
  const seen = spotify({
    onToken: () => Response.json({ access_token: `token-${++issued}`, expires_in: 3600 }),
    onRequest: (_url, init) => (init.headers.Authorization === 'Bearer token-1' ? new Response('expired', { status: 401 }) : Response.json({ id: ARTIST, name: 'Fixture' })),
  })
  const { getArtist } = await freshClient()
  assert.equal((await getArtist(ARTIST)).name, 'Fixture')
  assert.deepEqual([seen.token, seen.requests.length], [2, 2])
  await getArtist(ARTIST)
  assert.deepEqual([seen.token, seen.requests.length], [2, 3], 'the new token is kept')
  const refused = spotify({ onRequest: answer(401) })
  assert.equal((await failure((await freshClient()).getArtist(ARTIST))).status, 401)
  assert.deepEqual([refused.token, refused.requests.length], [2, 2], 'and never more than once')
})

test('an answer without its list is a failure, never an empty catalog, track list or search', async () => {
  for (const body of [{}, { items: null }, null, { error: { status: 200 } }]) {
    spotify({ onRequest: () => Response.json(body) })
    const { getArtistAlbums, getAlbumTracks, searchArtists } = await freshClient()
    for (const call of [() => getArtistAlbums(ARTIST), () => getAlbumTracks(ARTIST), () => searchArtists('anyone')]) {
      assert.equal((await failure(call())).kind, 'bad_response', JSON.stringify(body))
    }
  }
  // The second page breaks off: what the first one held is no whole catalog either.
  let page = 0
  const secondPage = { items: [{ id: 'one', album_type: 'album' }], next: 'more', total: 20 }
  spotify({ onRequest: () => Response.json(page++ === 0 ? secondPage : { next: null }) })
  assert.equal((await failure((await freshClient()).getArtistAlbums(ARTIST))).kind, 'bad_response')
})

test('getAlbum fetches full release metadata and distinguishes 429 QUOTA_EXCEEDED from rate limits', async () => {
  const ALBUM = 'B'.repeat(22)
  spotify({
    onRequest: () => Response.json({
      id: ALBUM, name: 'Test EP', album_type: 'ep', release_date: '2026-05-01', total_tracks: 5,
      external_urls: { spotify: `https://open.spotify.com/album/${ALBUM}` },
      images: [{ url: 'https://i.scdn.co/image/ep' }],
      artists: [{ id: ARTIST, name: 'Anyone' }],
    }),
  })
  const album = await (await freshClient()).getAlbum(ALBUM)
  assert.equal(album.name, 'Test EP')
  assert.equal(album.release_date, '2026-05-01')

  spotify({ onRequest: () => Response.json({ error: { status: 429, message: 'Quota exceeded', reason: 'QUOTA_EXCEEDED' } }, { status: 429 }) })
  const quotaErr = await failure((await freshClient()).getArtist(ARTIST))
  assert.deepEqual([quotaErr.status, quotaErr.kind, quotaErr.quotaExceeded], [429, 'rate_limited', true])

  spotify({ onRequest: () => Response.json({ error: { status: 429, message: 'Too many requests' } }, { status: 429, headers: { 'retry-after': '42' } }) })
  const rateErr = await failure((await freshClient()).getArtist(ARTIST))
  assert.deepEqual([rateErr.status, rateErr.kind, rateErr.quotaExceeded, rateErr.retryAfter], [429, 'rate_limited', false, 42])
})
