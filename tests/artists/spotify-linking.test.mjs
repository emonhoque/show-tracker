// Spotify on existing artists: linking, artwork refresh, the search additions and the read-time lineup overlay. Nothing here
// reaches Spotify, Supabase or Blob storage: all are stubbed. Database behaviour is in the canonical database suite.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { SPOTIFY_IMG, SPOTIFY_IMG_2, BLOB_IMG, reset, rows, artistRow, A1, SP1, spotifyArtist, A2, SP2, status, post, params } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const artistSpotify = await import('../../lib/artist-spotify.ts')
const lineupOverlay = await import('../../lib/lineup-overlay.ts')
const linkRoute = await import('../../app/api/artists/[id]/spotify/route.ts')
const searchRoute = await import('../../app/api/artists/search/route.ts')

// ---- Artwork rule ---------------------------------------------------------------------------------------------------

test('artwork: an uploaded image is never replaced without approval; an empty or Spotify-hosted one takes the current image; no Spotify image clears nothing', () => {
  const { decideArtwork } = artistSpotify
  assert.deepEqual(decideArtwork(null, SPOTIFY_IMG, false), { image_url: SPOTIFY_IMG, outcome: 'set' })
  assert.deepEqual(decideArtwork(SPOTIFY_IMG_2, SPOTIFY_IMG, false), { image_url: SPOTIFY_IMG, outcome: 'set' }, 'a Spotify-hosted image refreshes')
  assert.deepEqual(decideArtwork(SPOTIFY_IMG, SPOTIFY_IMG, false), { outcome: 'unchanged' })
  assert.deepEqual(decideArtwork(BLOB_IMG, SPOTIFY_IMG, false), { outcome: 'kept-upload' })
  assert.deepEqual(decideArtwork(BLOB_IMG, SPOTIFY_IMG, true), { image_url: SPOTIFY_IMG, outcome: 'set' }, 'explicit approval replaces an upload')
  assert.deepEqual(decideArtwork(BLOB_IMG, null, true), { outcome: 'kept-no-image' }, 'Spotify has no image: keep what is stored')
  assert.deepEqual(decideArtwork(SPOTIFY_IMG, null, false), { outcome: 'kept-no-image' })
  assert.deepEqual(decideArtwork(null, null, false), { outcome: 'kept-no-image' })
})

// ---- Linking and refreshing ----------------------------------------------------------------------------------------

const link = (over = {}, id = A1) => artistSpotify.linkArtistToSpotify(globalThis.m18Client(), id,
  { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null, ...over },
  { fetchArtist: async (spotifyId) => { const t = globalThis.m18.spotify; if (t.error) throw t.error; return t.artist ?? spotifyArtist(spotifyId) }, configured: globalThis.m18.spotify.configured })

test('link: an unlinked artist keeps its id, name, note and tracking state; only the Spotify identity and artwork are written, in one conditional update', async () => {
  reset()
  rows().artists.push(artistRow({ artist_name: 'Two/Percent', disambiguation: 'Boston' }))
  const result = await link()
  assert.equal(result.ok, true)
  assert.equal(result.artist.id, A1)
  assert.equal(result.artist.artist_name, 'Two/Percent', 'the canonical name is never changed by linking')
  assert.equal(result.artist.disambiguation, 'Boston')
  assert.equal(result.artist.is_active, false, 'linking does not start release tracking')
  assert.equal(result.artist.spotify_id, SP1)
  assert.equal(result.artist.spotify_url, `https://open.spotify.com/artist/${SP1}`)
  assert.equal(result.artist.image_url, SPOTIFY_IMG)
  assert.equal(result.artwork, 'set')
  const updates = globalThis.m18.calls.filter(([, op]) => op === 'update')
  assert.equal(updates.length, 1)
  assert.deepEqual(Object.keys(updates[0][2]).sort(), ['image_url', 'spotify_id', 'spotify_url'], 'only these columns are written')
  assert.equal(updates[0][3], 3, 'the update is conditional on id, spotify_id and image_url')
  assert.equal(result.spotify_name, 'Sully')
})

test('link: a differing Spotify spelling is reported but never becomes the canonical name', async () => {
  reset()
  rows().artists.push(artistRow({ artist_name: 'Two/Percent' }))
  globalThis.m18.spotify.artist = spotifyArtist(SP1, { name: 'Twopercent' })
  const result = await link()
  assert.equal(result.spotify_name, 'Twopercent')
  assert.equal(result.artist.artist_name, 'Two/Percent')
})

test('link: an uploaded image is kept unless replacement is explicit; Spotify with no image leaves the stored one alone', async () => {
  reset()
  rows().artists.push(artistRow({ image_url: BLOB_IMG }))
  let result = await link({ expected_image_url: BLOB_IMG })
  assert.equal(result.ok, true)
  assert.equal(result.artist.image_url, BLOB_IMG)
  assert.equal(result.artwork, 'kept-upload')
  assert.equal(result.artist.spotify_id, SP1, 'the profile is still linked')

  reset()
  rows().artists.push(artistRow({ image_url: BLOB_IMG }))
  result = await link({ expected_image_url: BLOB_IMG, replace_artwork: true })
  assert.equal(result.artist.image_url, SPOTIFY_IMG)
  assert.equal(result.artwork, 'set')

  reset()
  rows().artists.push(artistRow({ image_url: BLOB_IMG }))
  globalThis.m18.spotify.artist = spotifyArtist(SP1, { images: [] })
  result = await link({ expected_image_url: BLOB_IMG, replace_artwork: true })
  assert.equal(result.artist.image_url, BLOB_IMG, 'no Spotify image: nothing is cleared, even with replacement approved')
  assert.equal(result.artwork, 'kept-no-image')
})

test('link: a Spotify profile held by another artist is refused with that artist named; nothing is written, merged or duplicated', async () => {
  reset()
  rows().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'COSTA', spotify_id: SP1, slug: 'costa' }))
  const result = await link()
  assert.equal(result.ok, false)
  assert.equal(result.status, 409)
  assert.deepEqual(result.holder, { id: A2, artist_name: 'COSTA' })
  assert.match(result.error, /COSTA/)
  assert.equal(globalThis.m18.calls.some(([, op]) => op === 'update'), false)
  assert.equal(rows().artists[0].spotify_id, null)
  assert.equal(globalThis.m18.spotify.calls, 0, 'Spotify is not even asked')
})

test('link: a stale request is refused (artist changed since opened, or between the read and the write); the database constraint is the final word', async () => {
  reset()
  rows().artists.push(artistRow({ spotify_id: SP2, spotify_url: `https://open.spotify.com/artist/${SP2}` }))
  let result = await link({ expected_spotify_id: null })
  assert.equal(result.ok, false); assert.equal(result.status, 409); assert.match(result.error, /changed since/)

  reset()
  rows().artists.push(artistRow({ image_url: BLOB_IMG }))
  result = await link({ expected_image_url: null })
  assert.equal(result.status, 409, 'a newer artwork choice is not overwritten by a stale link')
  assert.equal(rows().artists[0].image_url, BLOB_IMG)

  reset()
  rows().artists.push(artistRow())
  globalThis.m18.beforeUpdate = () => { rows().artists[0].image_url = BLOB_IMG } // another session uploads artwork mid-request
  result = await link()
  assert.equal(result.ok, false); assert.equal(result.status, 409)
  assert.equal(rows().artists[0].image_url, BLOB_IMG, 'the concurrent upload survives')
  assert.equal(rows().artists[0].spotify_id, null, 'and nothing was half-applied')

  reset()
  rows().artists.push(artistRow())
  globalThis.m18.updateError = { code: '23505' }
  result = await link()
  assert.equal(result.status, 409)
})

test('link: Spotify problems are reported without writing; rate limits carry Retry-After; unconfigured is explained', async () => {
  for (const [error, expected] of [[status(404), 400], [status(400), 400], [status(429, { retryAfter: 12 }), 429], [status(500), 502], [Object.assign(new Error('x'), { name: 'TimeoutError' }), 502]]) {
    reset()
    rows().artists.push(artistRow())
    globalThis.m18.spotify.error = error
    const result = await link()
    assert.equal(result.status, expected, String(error.status ?? error.name))
    if (error.status === 429) assert.equal(result.retry_after, 12)
    assert.equal(rows().artists[0].spotify_id, null)
    assert.equal(globalThis.m18.calls.some(([, op]) => op === 'update'), false)
  }
  reset()
  rows().artists.push(artistRow())
  const result = await artistSpotify.linkArtistToSpotify(globalThis.m18Client(), A1, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }, { configured: false })
  assert.equal(result.status, 503)
  assert.equal((await artistSpotify.linkArtistToSpotify(globalThis.m18Client(), A2, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }, { configured: true, fetchArtist: async () => spotifyArtist(SP1) })).status, 404, 'a missing artist')
})

test('refresh: a linked artist refreshes its Spotify-hosted artwork only; an unlinked artist cannot be refreshed; tracking is untouched', async () => {
  reset()
  rows().artists.push(artistRow({ spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, image_url: SPOTIFY_IMG_2, is_active: true }))
  const result = await link({ spotify_id: undefined, refresh: true, expected_spotify_id: SP1, expected_image_url: SPOTIFY_IMG_2 })
  assert.equal(result.ok, true)
  assert.equal(result.artist.image_url, SPOTIFY_IMG)
  assert.equal(result.artist.is_active, true, 'refresh never changes release tracking')
  assert.equal(result.artist.artist_name, 'Sully')
  assert.equal(globalThis.m18.calls.filter(([, op]) => op === 'update').length, 1)

  reset()
  rows().artists.push(artistRow())
  const unlinked = await link({ spotify_id: undefined, refresh: true, expected_spotify_id: null })
  assert.equal(unlinked.status, 400)
  assert.equal(globalThis.m18.spotify.calls, 0)
})

test('link: the library never names is_active, the name or the id in a write, and never uses the service role', () => {
  const source = readFileSync(new URL('../../lib/artist-spotify.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /is_active|createSupabaseAdminClient|SUPABASE_SECRET_KEY|SERVICE_ROLE/i, 'no tracking column and no elevated client')
  assert.match(source, /Record<string, string> = \{ spotify_id: targetId, spotify_url: spotifyArtistUrl\(targetId\)/)
})

// ---- The route (any signed-in member since MIG-081) --------------------------------------------------------------------

test('route: only a signed-in member reaches the link route, on the server; every refusal is private and reads nothing', async () => {
  for (const [who, code] of [['anonymous', 401]]) {
    reset(who)
    rows().artists.push(artistRow())
    const response = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }), params(A1))
    assert.equal(response.status, code, who)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(globalThis.m18.calls, [], `${who} touches no data`)
    assert.equal(globalThis.m18.spotify.calls, 0, `${who} spends no Spotify quota`)
  }
  assert.deepEqual(Object.keys(linkRoute).filter((name) => /^(PUT|PATCH|DELETE)$/.test(name)), [], 'GET and POST only')
})

test('route: a member links an artist, and a profile another artist holds is refused by name', async () => {
  reset('member')
  rows().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'COSTA', spotify_id: SP2 }))
  globalThis.m18.spotify.artist = spotifyArtist(SP1)
  let response = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }), params(A1))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).artist.spotify_id, SP1)
  response = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP2, expected_spotify_id: SP1, expected_image_url: SPOTIFY_IMG }), params(A1))
  assert.equal(response.status, 409)
  assert.deepEqual((await response.json()).holder, { id: A2, artist_name: 'COSTA' })
  assert.equal(rows().artists.find((row) => row.id === A1).spotify_id, SP1, 'nothing changed')
})

test('profile: the linked Spotify profile and its name are read for a member; an unlinked artist and an unreachable Spotify are told apart', async () => {
  reset('member')
  rows().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'COSTA', spotify_id: SP2, spotify_url: `https://open.spotify.com/artist/${SP2}` }))
  globalThis.m18.spotify.artist = spotifyArtist(SP2, { name: 'Costa Rica' })
  let response = await linkRoute.GET(new NextRequest(`http://localhost/api/artists/${A1}/spotify`), params(A1))
  assert.deepEqual(await response.json(), { linked: false })
  response = await linkRoute.GET(new NextRequest(`http://localhost/api/artists/${A2}/spotify`), params(A2))
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(await response.json(), { linked: true, spotify_id: SP2, spotify_url: `https://open.spotify.com/artist/${SP2}`, spotify_name: 'Costa Rica' })
  globalThis.m18.spotify.error = Object.assign(new Error('down'), { status: 502 })
  assert.equal((await (await linkRoute.GET(new NextRequest(`http://localhost/api/artists/${A2}/spotify`), params(A2))).json()).spotify_name, null)
  reset('anonymous')
  assert.equal((await linkRoute.GET(new NextRequest(`http://localhost/api/artists/${A2}/spotify`), params(A2))).status, 401)
  assert.equal((await linkRoute.GET(new NextRequest('http://localhost/api/artists/not-a-uuid/spotify'), params('not-a-uuid'))).status, 401)
})

test('route: a signed-in member links an artist; bad input is refused before any read', async () => {
  reset()
  rows().artists.push(artistRow())
  globalThis.m18.spotify.artist = spotifyArtist(SP1)
  let response = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }), params(A1))
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.artist.spotify_id, SP1)
  assert.equal(body.artwork, 'set')
  assert.equal('ok' in body, false)

  reset()
  for (const bad of [{}, { spotify_id: 'short', expected_spotify_id: null, expected_image_url: null }, { spotify_id: SP1 }, { spotify_id: SP1, refresh: true, expected_spotify_id: null, expected_image_url: null },
    { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null, is_active: true }, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null, artist_name: 'X' }]) {
    response = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, bad), params(A1))
    assert.equal(response.status, 400, JSON.stringify(bad))
  }
  response = await linkRoute.POST(post('/api/artists/not-a-uuid/spotify', { refresh: true, expected_spotify_id: SP1, expected_image_url: null }), params('not-a-uuid'))
  assert.equal(response.status, 400)
  assert.deepEqual(globalThis.m18.calls, [])

  reset()
  rows().artists.push(artistRow(), artistRow({ id: A2, artist_name: 'COSTA', spotify_id: SP1 }))
  response = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }), params(A1))
  assert.equal(response.status, 409)
  assert.deepEqual((await response.json()).holder, { id: A2, artist_name: 'COSTA' })
})

// ---- The search route additions ------------------------------------------------------------------------------------

const search = (query = 'q=Sully') => searchRoute.GET(new NextRequest(`http://localhost/api/artists/search?${query}`))

test('search: members keep the existing search; limit is optional and validated; each result names the artist that already holds its Spotify ID', async () => {
  reset('member')
  rows().artists.push(artistRow({ id: A2, artist_name: 'COSTA', spotify_id: SP1, is_active: true }))
  globalThis.m18.spotify.search = [spotifyArtist(SP1, { name: 'COSTA' }), spotifyArtist(SP2, { name: 'Other' })]
  let response = await search('q=Costa')
  assert.equal(response.status, 200, 'a member keeps the manual Add Show search')
  assert.deepEqual(globalThis.m18.spotify.searchArgs, ['Costa', 10], 'the default limit is unchanged')
  let body = await response.json()
  assert.deepEqual(body.artists[0].show_tracker, { id: A2, artist_name: 'COSTA', is_active: true })
  assert.equal(body.artists[1].show_tracker, null)
  assert.equal(body.artists[0].id, SP1, 'the Spotify result is otherwise unchanged')

  response = await search('q=Costa&limit=5')
  assert.deepEqual(globalThis.m18.spotify.searchArgs, ['Costa', 5])
  for (const bad of ['0', '11', 'x', '2.5']) assert.equal((await search(`q=Costa&limit=${bad}`)).status, 400, bad)
  assert.equal((await search('')).status, 400)
  reset('anonymous')
  assert.equal((await search()).status, 401)
})

test('search: a Spotify rate limit is a distinct 429 with Retry-After; other failures stay generic', async () => {
  reset('admin')
  globalThis.m18.spotify.searchError = status(429, { retryAfter: 17 })
  let response = await search()
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '17')
  assert.equal((await response.json()).retry_after, 17)
  globalThis.m18.spotify.searchError = status(500)
  response = await search()
  assert.equal(response.status, 500)
  assert.equal((await response.json()).error, 'Artist search failed')
})

test('B-91 hint: a search result whose name resembles an unlinked artist carries an informational hint; a result already held by an artist does not, and nothing is blocked or written', async () => {
  reset('member')
  rows().artists.push(
    artistRow({ id: A1, artist_name: 'The Sully', disambiguation: 'Boston', slug: 'the-sully' }),
    artistRow({ id: A2, artist_name: 'Costa', spotify_id: SP2, slug: 'costa' }),
  )
  globalThis.m18.spotify.search = [spotifyArtist(SP1, { name: 'Sully' }), spotifyArtist(SP2, { name: 'Costa' }), spotifyArtist('CCCCCCCCCCCCCCCCCCCCC3', { name: 'Unrelated Act' })]
  const response = await search('q=Sully')
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.artists[0].possible_existing, [{ id: A1, slug: 'the-sully', artist_name: 'The Sully', disambiguation: 'Boston', tier: 'same_name' }])
  assert.deepEqual(body.artists[1].possible_existing, [], 'a profile an artist already holds needs no hint')
  assert.deepEqual(body.artists[2].possible_existing, [])
  assert.deepEqual(globalThis.m18.calls.filter(([, op]) => op !== 'select'), [], 'the hint never writes or merges')
  assert.equal(rows().artists.length, 2)
})

// ---- The read-time overlay ------------------------------------------------------------------------------------------

test('overlay: a linked entry shows its artist\'s current Spotify identity and artwork; names, positions, ids and unlinked entries are untouched', () => {
  const stored = [
    { artist: 'Billed As Sully', position: 'Headliner', artist_id: A1, spotify_id: '', spotify_url: '', image_url: BLOB_IMG },
    { artist: 'Local DJ', position: 'Local', spotify_id: '', spotify_url: '', },
    { artist: 'Other', position: 'Support', artist_id: A2, spotify_id: SP2, spotify_url: `https://open.spotify.com/artist/${SP2}`, image_url: SPOTIFY_IMG_2 },
  ]
  const artists = new Map([[A1, { slug: 'sully', spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, image_url: SPOTIFY_IMG }]])
  const shown = lineupOverlay.overlayLineup(stored, artists)
  assert.deepEqual(shown[0], { artist: 'Billed As Sully', position: 'Headliner', artist_id: A1, spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, image_url: SPOTIFY_IMG, artist_slug: 'sully' })
  assert.equal(shown[1], stored[1], 'an unlinked entry is the same object')
  assert.equal(shown[2], stored[2], 'an artist that could not be read keeps its stored copy')
  assert.equal(stored[0].image_url, BLOB_IMG, 'the stored data is never modified')
  assert.deepEqual(shown.map((entry) => entry.artist), ['Billed As Sully', 'Local DJ', 'Other'], 'billed names and order are preserved')
})

test('overlay: the linked artist\'s own name comes along only where the billing is written differently (FT-0371)', () => {
  const entry = { artist: 'Billed As Sully', position: 'Headliner', artist_id: A1 }
  const named = (artist_name) => lineupOverlay.overlayLineup([entry], new Map([[A1, { artist_name, slug: 'sully', spotify_id: null, spotify_url: null, image_url: null }]]))[0]
  assert.equal(named('Sully').artist_name, 'Sully')
  assert.equal(named('Sully').artist, 'Billed As Sully', 'the billing is never replaced')
  for (const same of ['Billed As Sully', null, undefined]) assert.ok(!('artist_name' in named(same)))
})

test('overlay: an artist with no artwork or an untrusted value is shown as the artist is, with the stored fields shaped like a saved copy', () => {
  const artists = new Map([[A1, { slug: null, spotify_id: null, spotify_url: 'javascript:alert(1)', image_url: 'https://evil.example/x.png' }]])
  const [shown] = lineupOverlay.overlayLineup([{ artist: 'X', position: 'Support', artist_id: A1, spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, image_url: SPOTIFY_IMG }], artists)
  assert.deepEqual(shown, { artist: 'X', position: 'Support', artist_id: A1, spotify_id: '', spotify_url: '' })
})
