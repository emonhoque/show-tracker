// Linking an artist to Spotify by pasting a link, a Spotify URI or an ID: the preview of the matched artist and the checks that
// stand between a pasted string and a saved link. Spotify, Supabase and Blob storage are stubbed; nothing is reached.
import assert from 'node:assert/strict'
import test from 'node:test'
import { SPOTIFY_IMG, reset, rows, artistRow, A1, A2, SP1, SP2, spotifyArtist, status, post, params } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const previewRoute = await import('../../app/api/artists/[id]/spotify/preview/route.ts')
const linkRoute = await import('../../app/api/artists/[id]/spotify/route.ts')

const preview = (input, id = A1) => previewRoute.POST(post(`/api/artists/${id}/spotify/preview`, { input }), params(id))
const spotifyCalls = () => globalThis.m18.spotify.calls

test('preview: a pasted profile link shows the matched artist (name, picture, genres, followers) and saves nothing', async () => {
  reset()
  rows().artists.push(artistRow())
  globalThis.m18.spotify.artist = spotifyArtist(SP1, { name: 'Sully', genres: ['dubstep', 'riddim'], followers: { total: 12345 } })
  const response = await preview(`https://open.spotify.com/intl-de/artist/${SP1}?si=abc123`)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const { preview: found } = await response.json()
  assert.deepEqual(found, { id: SP1, name: 'Sully', genres: ['dubstep', 'riddim'], image_url: SPOTIFY_IMG, profile_url: `https://open.spotify.com/artist/${SP1}`, followers: 12345, show_tracker: null })
  assert.equal(spotifyCalls(), 1)
  assert.equal(globalThis.m18.calls.filter(([, op]) => op !== 'select').length, 0, 'a preview never writes')
  assert.equal(rows().artists[0].spotify_id, null)
})

test('preview: a Spotify URI and a bare ID name the same artist; followers and genres Spotify does not report are simply absent', async () => {
  reset()
  rows().artists.push(artistRow())
  globalThis.m18.spotify.artist = spotifyArtist(SP1, { genres: undefined })
  for (const input of [`spotify:artist:${SP1}`, SP1, `  ${SP1}  `]) {
    const { preview: found } = await (await preview(input)).json()
    assert.equal(found.id, SP1)
    assert.deepEqual(found.genres, [])
    assert.equal(found.followers, null)
  }
})

test('preview: only a Spotify-hosted picture is passed on; any other image address is dropped', async () => {
  reset()
  rows().artists.push(artistRow())
  globalThis.m18.spotify.artist = spotifyArtist(SP1, { images: [{ url: 'https://evil.example/x.png', height: 1, width: 1 }] })
  assert.equal((await (await preview(SP1)).json()).preview.image_url, null)
})

test('preview: the artist that already holds the profile is named, so the dialog can refuse a duplicate', async () => {
  reset()
  rows().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'COSTA', spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, is_active: true, slug: 'costa' }))
  const { preview: found } = await (await preview(SP1)).json()
  assert.deepEqual(found.show_tracker, { id: A2, artist_name: 'COSTA', is_active: true })
  // The artist that is being linked reads the same answer for its own profile, which the dialog reports as "already linked".
  const own = await (await preview(SP1, A2)).json()
  assert.equal(own.preview.show_tracker.id, A2)
})

test('preview: hostile and malformed input is refused with 400 before Spotify or the database is asked anything', async () => {
  reset()
  rows().artists.push(artistRow())
  for (const input of [`https://evil.example/artist/${SP1}`, `https://open.spotify.com.evil.example/artist/${SP1}`, `https://open.spotify.com@evil.example/artist/${SP1}`,
    `http://169.254.169.254/latest/meta-data/`, 'file:///etc/passwd', `https://open.spotify.com/album/${SP1}`, 'not a link', '', 'x'.repeat(2000)]) {
    const response = await preview(input)
    assert.equal(response.status, 400, input.slice(0, 60))
    assert.ok((await response.json()).error.length > 10)
  }
  for (const payload of [null, {}, { input: 5 }, { input: SP1, extra: true }, { url: SP1 }, []]) {
    assert.equal((await previewRoute.POST(post(`/api/artists/${A1}/spotify/preview`, payload), params(A1))).status, 400, JSON.stringify(payload))
  }
  assert.equal((await preview(SP1, 'not-a-uuid')).status, 400)
  assert.equal(spotifyCalls(), 0, 'Spotify was never asked')
  assert.equal(globalThis.m18.calls.length, 0, 'the database was never asked')
})

test('preview: only the extracted ID is sent to Spotify, never the pasted text', async () => {
  reset()
  rows().artists.push(artistRow())
  const asked = []
  globalThis.m18.spotify.artist = null
  const { previewSpotifyArtist } = await import('../../lib/artist-link-preview.ts')
  const result = await previewSpotifyArtist(globalThis.m18Client(), A1, `https://open.spotify.com/artist/${SP1}?si=a&redirect=https://evil.example`, {
    fetchArtist: async (id) => { asked.push(id); return spotifyArtist(id) }, configured: true,
  })
  assert.equal(result.ok, true)
  assert.deepEqual(asked, [SP1])
})

test('preview: members may ask, signed-out callers may not, and an unknown artist is 404', async () => {
  reset('anonymous')
  assert.equal((await preview(SP1)).status, 401)
  assert.equal(spotifyCalls(), 0)
  reset('member')
  rows().artists.push(artistRow())
  assert.equal((await preview(SP1)).status, 200, 'the people who may link may preview')
  reset()
  assert.equal((await preview(SP1)).status, 404)
})

test('preview: Spotify answers are reported plainly, with no upstream detail', async () => {
  const cases = [[status(404), 400, /no artist/i], [status(400), 400, /no artist/i], [status(429, { retryAfter: 17 }), 429, /busy/i], [status(500), 502, /could not be reached/i], [new Error('connect ECONNREFUSED 10.0.0.1'), 502, /could not be reached/i]]
  for (const [error, code, message] of cases) {
    reset()
    rows().artists.push(artistRow())
    globalThis.m18.spotify.error = error
    const response = await preview(SP1)
    assert.equal(response.status, code)
    const body = await response.json()
    assert.match(body.error, message)
    assert.doesNotMatch(JSON.stringify(body), /ECONNREFUSED|10\.0\.0\.1|upstream/)
    if (code === 429) assert.equal(response.headers.get('retry-after'), '17')
  }
})

test('preview: when Spotify is not connected (the public demo, a missing key) it says so and sends nothing', async () => {
  reset()
  rows().artists.push(artistRow())
  const { previewSpotifyArtist } = await import('../../lib/artist-link-preview.ts')
  const result = await previewSpotifyArtist(globalThis.m18Client(), A1, SP1, { configured: false, fetchArtist: async () => assert.fail('Spotify must not be asked') })
  assert.deepEqual([result.ok, result.status], [false, 503])
})

test('saving after a preview: the ID from the preview is linked; the same duplicate and stale protections as a name search apply', async () => {
  reset()
  rows().artists.push(artistRow({ artist_name: 'Sully' }))
  const saved = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }), params(A1))
  assert.equal(saved.status, 200)
  assert.equal(rows().artists[0].spotify_id, SP1)
  assert.equal(rows().artists[0].artist_name, 'Sully')

  reset()
  rows().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'COSTA', spotify_id: SP1, slug: 'costa' }))
  const refused = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }), params(A1))
  assert.equal(refused.status, 409)
  assert.deepEqual((await refused.json()).holder, { id: A2, artist_name: 'COSTA' })
  assert.equal(rows().artists[0].spotify_id, null, 'nothing was written')

  reset()
  rows().artists.push(artistRow({ spotify_id: SP2, spotify_url: `https://open.spotify.com/artist/${SP2}` }))
  const stale = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }), params(A1))
  assert.equal(stale.status, 409, 'someone linked it since the dialog opened')
  assert.equal(rows().artists[0].spotify_id, SP2)
})

test('saving: a link, a URI or any text instead of an ID is refused by the save route itself, whatever the dialog sent', async () => {
  reset()
  rows().artists.push(artistRow())
  for (const spotify_id of [`https://open.spotify.com/artist/${SP1}`, `spotify:artist:${SP1}`, `${SP1}x`, SP1.slice(1), '../../etc/passwd', '', null, 5]) {
    const response = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id, expected_spotify_id: null, expected_image_url: null }), params(A1))
    assert.equal(response.status, 400, String(spotify_id))
  }
  assert.equal(spotifyCalls(), 0)
  assert.equal(globalThis.m18.calls.filter(([, op]) => op === 'update').length, 0)
})
