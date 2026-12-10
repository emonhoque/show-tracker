// MAINT-18: Bulk Import integration corrections and administrative data management. Component by component:
// 18C Spotify linking, artwork refresh, search additions and the read-time lineup overlay; 18B the importer's Spotify
// resolution; 18A grouping; 18D Artist Management; 18E Group Management. Nothing here reaches Spotify, Supabase or Blob
// storage: all are stubbed. Database behaviour (RLS, audit, group removal) is in the canonical database suite.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const ADMIN = '0c000000-0000-4000-8000-000000000001'
const A1 = '0c000000-0000-4000-8000-000000000a01'
const A2 = '0c000000-0000-4000-8000-000000000a02'
const SP1 = 'AAAAAAAAAAAAAAAAAAAAA1'
const SP2 = 'BBBBBBBBBBBBBBBBBBBBB2'
const SPOTIFY_IMG = 'https://i.scdn.co/image/ab6761610000e5eb11111111'
const SPOTIFY_IMG_2 = 'https://i.scdn.co/image/ab6761610000e5eb22222222'
const BLOB_IMG = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/artists/uploaded.png'

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m18 = {
  who: 'admin', // 'admin' | 'member' | 'anonymous'
  tables: { artists: [] },
  calls: [],
  beforeUpdate: null,
  updateError: null,
  spotify: { configured: true, artist: null, error: null, search: null, searchError: null },
}
const rows = () => globalThis.m18.tables
const stubs = {
  'server-only': '',
  '@/lib/admin': `export async function requireAdmin() {
    const t = globalThis.m18
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}' }
  }`,
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m18
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m18Client() }
  }`,
  '@/lib/spotify': `export const isSpotifyConfigured = true
    export async function getArtist(id) { const t = globalThis.m18.spotify; t.calls = (t.calls ?? 0) + 1; if (t.error) throw t.error; return t.artist ?? { id, name: 'Spotify Name', images: [], genres: [] } }
    export async function searchArtists(query, limit) { const t = globalThis.m18.spotify; t.searchArgs = [query, limit]; if (t.searchError) throw t.searchError; return t.search ?? [] }`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

/** A small in-memory stand-in for the parts of the PostgREST builder the routes use. */
globalThis.m18Client = () => ({
  from(table) {
    const t = globalThis.m18
    const state = { op: 'select', filters: [], patch: null, limit: null, order: null }
    const matches = () => (t.tables[table] ?? []).filter((row) => state.filters.every((f) => f(row)))
    const project = (row) => state.columns?.length ? Object.fromEntries(state.columns.filter((c) => c in row).map((c) => [c, row[c]])) : { ...row }
    const builder = {
      select(columns) { if (typeof columns === 'string' && columns !== '*' && !columns.includes('(')) state.columns = columns.split(',').map((c) => c.trim()); return builder },
      update(patch) { state.op = 'update'; state.patch = patch; return builder },
      delete() { state.op = 'delete'; return builder },
      insert(patch) { state.op = 'insert'; state.patch = patch; return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      neq(column, value) { state.filters.push((row) => row[column] !== value); return builder },
      is(column, value) { state.filters.push((row) => (row[column] ?? null) === value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      ilike() { return builder },
      order() { return builder },
      limit() { return builder },
      range(from, to) { state.range = [from, to]; return builder },
      async maybeSingle() { const row = matches()[0]; return { data: row ? project(row) : null, error: null } },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject) },
    }
    const run = () => {
      t.calls.push([table, state.op, state.patch, state.filters.length])
      if (state.op === 'update') {
        if (t.beforeUpdate) t.beforeUpdate()
        if (t.updateError) return { data: null, error: t.updateError }
        const targets = matches()
        const patch = state.patch
        if (patch.spotify_id && (t.tables[table] ?? []).some((row) => row.spotify_id === patch.spotify_id && !targets.includes(row))) return { data: null, error: { code: '23505' } }
        for (const row of targets) Object.assign(row, patch)
        return { data: targets.map(project), error: null }
      }
      if (state.op === 'delete') {
        const targets = matches()
        t.tables[table] = (t.tables[table] ?? []).filter((row) => !targets.includes(row))
        return { data: targets, error: null }
      }
      return { data: matches().map(project), error: null }
    }
    return builder
  },
})

const artistRow = (over = {}) => ({
  id: A1, artist_name: 'Sully', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null, is_active: false, slug: 'sully', ...over,
})
const reset = (who = 'admin') => {
  Object.assign(globalThis.m18, { who, tables: { artists: [] }, calls: [], beforeUpdate: null, updateError: null,
    spotify: { configured: true, artist: null, error: null, search: null, searchError: null, calls: 0 } })
}
const post = (path, body) => new NextRequest(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const params = (id) => ({ params: Promise.resolve({ id }) })
const spotifyArtist = (id, over = {}) => ({ id, name: 'Sully', genres: ['dubstep', 'riddim', 'bass'], images: [{ url: SPOTIFY_IMG, height: 640, width: 640 }], external_urls: { spotify: `https://open.spotify.com/artist/${id}` }, ...over })
const status = (code, extra = {}) => Object.assign(new Error('upstream'), { status: code, ...extra })

const artistSpotify = await import('../../lib/artist-spotify.ts')
const lineupOverlay = await import('../../lib/lineup-overlay.ts')
const suggestions = await import('../../lib/spotify-suggestions.ts')
const linkRoute = await import('../../app/api/artists/[id]/spotify/route.ts')
const searchRoute = await import('../../app/api/artists/search/route.ts')

// ---- 18C: artwork rule ---------------------------------------------------------------------------------------------------

test('18C artwork: an uploaded image is never replaced without approval; an empty or Spotify-hosted one takes the current image; no Spotify image clears nothing', () => {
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

// ---- 18C: linking and refreshing ----------------------------------------------------------------------------------------

const link = (over = {}, id = A1) => artistSpotify.linkArtistToSpotify(globalThis.m18Client(), id,
  { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null, ...over },
  { fetchArtist: async (spotifyId) => { const t = globalThis.m18.spotify; if (t.error) throw t.error; return t.artist ?? spotifyArtist(spotifyId) }, configured: globalThis.m18.spotify.configured })

test('18C link: an unlinked artist keeps its id, name, note and tracking state; only the Spotify identity and artwork are written, in one conditional update', async () => {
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

test('18C link: a differing Spotify spelling is reported but never becomes the canonical name', async () => {
  reset()
  rows().artists.push(artistRow({ artist_name: 'Two/Percent' }))
  globalThis.m18.spotify.artist = spotifyArtist(SP1, { name: 'Twopercent' })
  const result = await link()
  assert.equal(result.spotify_name, 'Twopercent')
  assert.equal(result.artist.artist_name, 'Two/Percent')
})

test('18C link: an uploaded image is kept unless replacement is explicit; Spotify with no image leaves the stored one alone', async () => {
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

test('18C link: a Spotify profile held by another artist is refused with that artist named; nothing is written, merged or duplicated', async () => {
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

test('18C link: a stale request is refused (artist changed since opened, or between the read and the write); the database constraint is the final word', async () => {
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

test('18C link: Spotify problems are reported without writing; rate limits carry Retry-After; unconfigured is explained', async () => {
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

test('18C refresh: a linked artist refreshes its Spotify-hosted artwork only; an unlinked artist cannot be refreshed; tracking is untouched', async () => {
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

test('18C link: the library never names is_active, the name or the id in a write, and never uses the service role', () => {
  const source = readFileSync(new URL('../../lib/artist-spotify.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /is_active|createSupabaseAdminClient|SUPABASE_SECRET_KEY|SERVICE_ROLE/i, 'no tracking column and no elevated client')
  assert.match(source, /Record<string, string> = \{ spotify_id: targetId, spotify_url: spotifyArtistUrl\(targetId\)/)
})

// ---- 18C: the route (administrators only) -------------------------------------------------------------------------------

test('18C route: only an administrator reaches the link route, on the server; every refusal is private and reads nothing', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    rows().artists.push(artistRow())
    const response = await linkRoute.POST(post(`/api/artists/${A1}/spotify`, { spotify_id: SP1, expected_spotify_id: null, expected_image_url: null }), params(A1))
    assert.equal(response.status, code, who)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual(globalThis.m18.calls, [], `${who} touches no data`)
    assert.equal(globalThis.m18.spotify.calls, 0, `${who} spends no Spotify quota`)
  }
  assert.deepEqual(Object.keys(linkRoute).filter((name) => /^(GET|PUT|PATCH|DELETE)$/.test(name)), [], 'POST only')
})

test('18C route: an administrator links an artist; bad input is refused before any read', async () => {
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

// ---- 18C: the search route additions ------------------------------------------------------------------------------------

const search = (query = 'q=Sully') => searchRoute.GET(new NextRequest(`http://localhost/api/artists/search?${query}`))

test('18C search: members keep the existing search; limit is optional and validated; each result names the artist that already holds its Spotify ID', async () => {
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

test('18C search: a Spotify rate limit is a distinct 429 with Retry-After; other failures stay generic', async () => {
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

// ---- 18C: the read-time overlay ------------------------------------------------------------------------------------------

test('18C overlay: a linked entry shows its artist\'s current Spotify identity and artwork; names, positions, ids and unlinked entries are untouched', () => {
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

test('18C overlay: an artist with no artwork or an untrusted value is shown as the artist is, with the stored fields shaped like a saved copy', () => {
  const artists = new Map([[A1, { slug: null, spotify_id: null, spotify_url: 'javascript:alert(1)', image_url: 'https://evil.example/x.png' }]])
  const [shown] = lineupOverlay.overlayLineup([{ artist: 'X', position: 'Support', artist_id: A1, spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, image_url: SPOTIFY_IMG }], artists)
  assert.deepEqual(shown, { artist: 'X', position: 'Support', artist_id: A1, spotify_id: '', spotify_url: '' })
})

// ---- 18C: the suggestion client and queue -------------------------------------------------------------------------------

const response = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: new Headers(headers) })

test('18C suggestions: the client maps results, keeps two genres, drops malformed items and validates artwork hosts', async () => {
  const seen = []
  const outcome = await suggestions.searchSpotifyCandidates('Two/Percent', { limit: 5, fetcher: async (url) => { seen.push(url); return response(200, { artists: [
    { ...spotifyArtist(SP1, { name: 'Twopercent' }), show_tracker: { id: A2, artist_name: 'Two/Percent', is_active: false } },
    { id: 'bad', name: 'x' }, null, { id: SP2, name: 'No Art', genres: ['a', 'b', 'c'], images: [{ url: 'https://evil.example/a.png' }] },
  ] }) } })
  assert.equal(seen[0], '/api/artists/search?q=Two%2FPercent&limit=5')
  assert.equal(outcome.ok, true)
  assert.equal(outcome.candidates.length, 2)
  assert.equal(outcome.candidates[0].profile_url, `https://open.spotify.com/artist/${SP1}`)
  assert.deepEqual(outcome.candidates[0].genres, ['dubstep', 'riddim'])
  assert.deepEqual(outcome.candidates[0].show_tracker, { id: A2, artist_name: 'Two/Percent', is_active: false })
  assert.equal(outcome.candidates[1].image_url, null)
  assert.equal(outcome.candidates[1].show_tracker, null)
  const kinds = []
  for (const answer of [response(429, { retry_after: 9 }), response(429, {}, { 'retry-after': '4' }), response(503, {}), response(500, {})]) {
    kinds.push(await suggestions.searchSpotifyCandidates('x', { fetcher: async () => answer }))
  }
  assert.deepEqual(kinds, [{ ok: false, reason: 'rate-limited', retryAfter: 9 }, { ok: false, reason: 'rate-limited', retryAfter: 4 },
    { ok: false, reason: 'unavailable', retryAfter: null }, { ok: false, reason: 'error', retryAfter: null }])
  assert.deepEqual(await suggestions.searchSpotifyCandidates('x', { fetcher: async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }) } }), { ok: false, reason: 'timeout', retryAfter: null })
})

const candidate = (id, name = 'Name') => ({ id, name, genres: [], image_url: null, profile_url: `https://open.spotify.com/artist/${id}`, show_tracker: null })
const settleAll = () => new Promise((resolve) => setImmediate(resolve))

test('18C queue: two at a time, a cap on automatic searches, answers cached by name for the session, extra searches on request', async () => {
  let running = 0, peak = 0
  const asked = []
  const gates = []
  const queue = new suggestions.SuggestionQueue({ cap: 3, search: (query) => { asked.push(query); running++; peak = Math.max(peak, running)
    return new Promise((resolve) => gates.push(() => { running--; resolve({ ok: true, candidates: [candidate(SP1, query)] }) })) } })
  for (const name of ['A', 'B', 'C', 'D', 'a ', 'A']) queue.suggest(name)
  assert.equal(asked.length, 2, 'concurrency of two')
  assert.equal(peak, 2)
  gates.shift()(); await settleAll()
  assert.equal(asked.length, 3)
  while (gates.length) { gates.shift()(); await settleAll() }
  assert.deepEqual(asked, ['A', 'B', 'C'], 'the cap stops the fourth name; duplicates by name are not repeated')
  assert.equal(queue.read('D').status, 'queued', 'beyond the cap a row waits and can search on demand')
  assert.equal(queue.read('a').status, 'ready', 'case and spacing do not matter')
  assert.deepEqual(queue.getStatus(), { used: 3, cap: 3, pausedUntil: null, unavailable: false })
  const manual = queue.search('D')
  gates.shift()(); assert.equal((await manual).status, 'ready')
  assert.equal(asked.length, 4, 'an on-demand search is not counted against the cap')
  assert.equal(queue.getStatus().used, 3)
  queue.suggest('E')
  queue.allowMore(1)
  assert.equal(asked.length, 5, 'raising the cap releases the waiting automatic search')
  while (gates.length) { gates.shift()(); await settleAll() }
  assert.equal(suggestions.SUGGESTION_LIMITS.automatic, 40)
  assert.equal(suggestions.SUGGESTION_LIMITS.concurrency, 2)
  assert.equal(suggestions.SUGGESTION_LIMITS.perArtist, 5)
  queue.dispose()
})

test('18C queue: a rate limit pauses automatic searching until Retry-After and retries the unanswered name; nothing is ever selected', async () => {
  let now = 1_000_000
  const timers = []
  const answers = { Sully: [{ ok: false, reason: 'rate-limited', retryAfter: 20 }, { ok: true, candidates: [candidate(SP1, 'Sully'), candidate(SP2, 'Sully')] }], Rivas: [{ ok: true, candidates: [] }] }
  const asked = []
  const queue = new suggestions.SuggestionQueue({ now: () => now, setTimer: (fn, ms) => { timers.push([fn, ms]); return timers.length },
    clearTimer: () => {}, search: async (query) => { asked.push(query); return answers[query].shift() } })
  queue.suggest('Sully'); queue.suggest('Rivas')
  await settleAll()
  assert.equal(queue.getStatus().pausedUntil, now + 20_000)
  assert.equal(queue.secondsUntilResume(), 20)
  assert.equal(timers[0][1], 20_000)
  assert.equal(queue.read('Sully').status, 'queued', 'the unanswered search is kept, not failed')
  const during = await queue.search('Sully')
  assert.deepEqual(during, { status: 'failed', reason: 'rate-limited' }, 'a manual search during the pause does not call Spotify')
  assert.equal(asked.length, 2, 'no further Spotify calls while paused')
  assert.equal(queue.read('Rivas').status, 'ready', 'the answered search is kept')
  now += 20_000; timers[0][0](); await settleAll()
  assert.equal(queue.getStatus().pausedUntil, null)
  const ready = queue.read('Sully')
  assert.equal(ready.status, 'ready')
  assert.equal(ready.candidates.length, 2, 'two profiles named Sully are both offered')
  assert.equal('selected' in ready, false, 'a name match is never a selection')
  assert.equal(queue.getStatus().used, 2, 'the retried search is counted once')
  assert.deepEqual(asked, ['Sully', 'Rivas', 'Sully'])
  queue.dispose()
})

test('18C queue: an unavailable service stops automatic searching and every later search fails at once; the page stays usable', async () => {
  let calls = 0
  const queue = new suggestions.SuggestionQueue({ search: async () => { calls++; return { ok: false, reason: 'unavailable', retryAfter: null } } })
  for (const name of ['A', 'B', 'C', 'D']) queue.suggest(name)
  await settleAll()
  assert.equal(queue.getStatus().unavailable, true)
  assert.equal(calls, 2, 'only the two in flight were sent')
  assert.equal(queue.read('C').status, 'idle')
  assert.deepEqual(await queue.search('C'), { status: 'failed', reason: 'unavailable' })
  assert.equal(calls, 2)
  queue.suggest('E'); await settleAll()
  assert.equal(calls, 2, 'automatic searching stays stopped')
  queue.dispose()
})

// ---- 18B: Bulk Import Spotify resolution --------------------------------------------------------------------------------

const review = await import('../../lib/show-import/review.ts')
const batchServer = await import('../../lib/show-import/batch.server.ts')
const enrichment = await import('../../lib/show-import/enrichment.ts')
const SP3 = 'CCCCCCCCCCCCCCCCCCCCC3'
const EXISTING_SIMILAR = { id: '0c000000-0000-4000-8000-000000000a09', artist_name: 'CloZee', disambiguation: null, spotify_id: SP2, slug: 'clozee', image_url: null }

function importFixture() {
  const manifest = {
    schema_version: 1,
    venues: [{ ref: 'v', name: 'Harbor Hall', city: 'Boston' }],
    artists: [
      { ref: 'sully', name: 'Sully' }, { ref: 'saka', name: 'SAKA' },
      { ref: 'rivas', name: 'Rivas' }, { ref: 'rivas-2', name: 'RIVAS.' },
      { ref: 'known', name: 'Known Act', spotify_id: SP1 }, { ref: 'chozen', name: 'Chozen' },
    ],
    shows: [
      { import_id: 's1', title: 'Night One', date: '2027-05-01', time: '20:00', venue: 'v',
        lineup: manifestLineup(['sully', 'saka', 'rivas', 'known']) },
      { import_id: 's2', title: 'Night Two', date: '2027-05-02', time: '20:00', venue: 'v', lineup: manifestLineup(['chozen', 'rivas-2']) },
    ],
  }
  const resolved = { venues: { v: [] }, artists: {}, groups: {}, shows: [] }
  for (const a of manifest.artists) resolved.artists[a.ref] = { candidates: [], spotify: null }
  resolved.artists.chozen.candidates = [{ ...EXISTING_SIMILAR, reason: 'similar' }]
  resolved.artists.known.spotify = { state: 'verified', name: 'Known Act', image_url: SPOTIFY_IMG }
  const entities = new Map()
  for (const v of manifest.venues) entities.set(review.entityKey('venue', v.ref), review.initialEntityState(manifest, 'venue', v.ref, resolved))
  for (const a of manifest.artists) entities.set(review.entityKey('artist', a.ref), review.initialEntityState(manifest, 'artist', a.ref, resolved))
  return { manifest, resolved, entities }
}
function manifestLineup(refs) { return refs.map((artist, i) => ({ artist, billing: i === 0 ? 'headliner' : 'support' })) }
const stateOf = (fixture, ref) => fixture.entities.get(review.entityKey('artist', ref))
const decide = (fixture, ref, resolution) => fixture.entities.set(review.entityKey('artist', ref), { ...stateOf(fixture, ref), resolution })

test('18B default: an artist with no match, no Spotify ID and no similar record is not created silently', () => {
  const f = importFixture()
  for (const ref of ['sully', 'saka', 'rivas']) {
    assert.equal(stateOf(f, ref).resolution, null, ref)
    assert.equal(stateOf(f, ref).suggestion, null, 'nothing is pre-selected')
    assert.equal(stateOf(f, ref).note, review.NO_MATCH_NOTE)
  }
  assert.deepEqual(stateOf(f, 'known').resolution, { mode: 'new', spotify: true }, 'a verified package Spotify ID still creates automatically')
  assert.equal(stateOf(f, 'chozen').resolution, null)
  assert.match(stateOf(f, 'chozen').note, /Similar artists exist/, 'a similar existing artist is a decision, as before')
  for (const state of f.entities.values()) assert.notEqual(state.suggestion?.mode, 'spotify', 'a Spotify profile is never a suggestion that Accept suggestions could take')
  const ctx = { ...f, posters: new Map(), shows: review.showDraftsFrom(f.manifest) }
  const first = review.assessShow(ctx, ctx.shows[0])
  assert.equal(first.status, 'review')
  assert.ok(first.issues.some((issue) => /Lineup: 3 artists need a decision/.test(issue.message)), 'the show waits for the decisions')
})

test('18B remaining: the explicit bulk action covers only artists with no match, no package ID and no same-name twin', () => {
  const f = importFixture()
  assert.deepEqual(review.remainingWithoutSpotify(f.manifest, f.entities, f.resolved), ['sully', 'saka'], 'twins, a package ID and a similar existing artist are never included')
  decide(f, 'sully', { mode: 'spotify', spotify_id: SP2, name: 'Sully', image_url: SPOTIFY_IMG })
  assert.deepEqual(review.remainingWithoutSpotify(f.manifest, f.entities, f.resolved), ['saka'], 'an artist already decided is not touched')
  assert.deepEqual(review.packageTwins(f.manifest, 'artist', 'rivas'), ['rivas-2'])
})

test('18B conflict: one Spotify profile is one artist; a second entry must use Same as', () => {
  const f = importFixture()
  decide(f, 'sully', { mode: 'spotify', spotify_id: SP2, name: 'Sully', image_url: null })
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'saka', SP2), 'sully')
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'sully', SP2), null, 'an entry does not conflict with itself')
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'saka', SP3), null)
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'saka', SP1), 'known', 'the package\'s own verified ID counts')
  decide(f, 'known', { mode: 'new', spotify: false })
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'saka', SP1), null, 'once that entry is created without the ID it no longer holds it')
})

function approvedBatch(f, selected = ['s1', 's2']) {
  const ctx = { ...f, posters: new Map(), shows: review.showDraftsFrom(f.manifest).map((show) => ({ ...show, selected: selected.includes(show.import_id) })) }
  return { ctx, batch: review.buildBatch(ctx, new Map()) }
}

test('18B batch: a chosen Spotify profile creates the artist with that ID; "without Spotify" carries none; the summary tells them apart', async () => {
  const f = importFixture()
  decide(f, 'sully', { mode: 'spotify', spotify_id: SP2, name: 'Sully (Spotify)', image_url: SPOTIFY_IMG })
  decide(f, 'saka', { mode: 'new', spotify: false })
  decide(f, 'rivas', { mode: 'unlinked' })
  decide(f, 'chozen', { mode: 'existing', id: EXISTING_SIMILAR.id })
  decide(f, 'rivas-2', { mode: 'same', ref: 'rivas' })
  const { ctx, batch } = approvedBatch(f)
  const created = Object.fromEntries(batch.artists.flatMap((a) => 'create' in a ? [[a.key, a.create]] : []))
  assert.equal(created.sully.name, 'Sully', 'the stored name is the package\'s, never Spotify\'s spelling')
  assert.equal(created.sully.spotify_id, SP2)
  assert.equal(created.saka.spotify_id, null)
  assert.equal(created.known.spotify_id, SP1)
  assert.equal(batch.artists.find((a) => a.key === 'chozen').id, EXISTING_SIMILAR.id)
  const summary = review.summarize(ctx, new Map(ctx.shows.map((s) => [s.import_id, review.assessShow(ctx, s)])))
  assert.deepEqual(summary.newArtists.sort(), ['Known Act', 'SAKA', 'Sully'])
  assert.deepEqual(summary.newSpotifyArtists.sort(), ['Known Act', 'Sully'])

  globalThis.m18.tables = { artists: [] }
  const prepared = await batchServer.prepareBatch(globalThis.m18Client(), { venues: batch.venues, artists: batch.artists, groups: batch.groups, shows: batch.shows })
  assert.equal(prepared.ok, true, prepared.error)
  const sully = prepared.batch.payload.artists.find((a) => a.key === 'sully')
  assert.equal(sully.create.spotify_id, SP2)
  assert.equal(sully.create.spotify_url, `https://open.spotify.com/artist/${SP2}`)
  assert.equal(prepared.batch.payload.artists.find((a) => a.key === 'saka').create.spotify_url, null)
  const verified = await batchServer.verifySpotifyArtists(prepared.batch.payload, async (id) => spotifyArtist(id), true)
  assert.equal(verified, null)
  assert.equal(sully.create.image_url, SPOTIFY_IMG, 'creation matches manual Add Show: Spotify artwork is stored')
  assert.equal(prepared.batch.payload.artists.find((a) => a.key === 'saka').create.image_url, null)
  const unknown = await batchServer.verifySpotifyArtists(prepared.batch.payload, async () => { throw status(404) }, true)
  assert.match(unknown, /Spotify has no artist/)
})

test('18B server: a repeated or already-held Spotify profile is refused with a clear message before anything is written', async () => {
  const f = importFixture()
  decide(f, 'sully', { mode: 'spotify', spotify_id: SP2, name: 'Sully', image_url: null })
  decide(f, 'saka', { mode: 'spotify', spotify_id: SP2, name: 'SAKA', image_url: null })
  decide(f, 'rivas', { mode: 'unlinked' }); decide(f, 'chozen', { mode: 'unlinked' }); decide(f, 'rivas-2', { mode: 'unlinked' })
  const { batch } = approvedBatch(f)
  const send = (b) => batchServer.prepareBatch(globalThis.m18Client(), { venues: b.venues, artists: b.artists, groups: b.groups, shows: b.shows })
  globalThis.m18.tables = { artists: [] }
  let result = await send(batch)
  assert.equal(result.ok, false)
  assert.equal(result.status, 400)
  assert.match(result.error, /same Spotify profile.*Same as/)

  decide(f, 'saka', { mode: 'new', spotify: false })
  globalThis.m18.tables = { artists: [artistRow({ id: A2, artist_name: 'Held Already', spotify_id: SP2 })] }
  result = await send(approvedBatch(f).batch)
  assert.equal(result.ok, false)
  assert.equal(result.status, 409)
  assert.match(result.error, /Held Already/)
  globalThis.m18.tables = { artists: [] }
  assert.equal((await send(approvedBatch(f).batch)).ok, true)
})

test('18B enrichment: an artist created with a chosen Spotify profile is added to an upcoming show as a new, individually reviewed artist', () => {
  const manifest = { schema_version: 1, venues: [{ ref: 'v', name: 'Pier Hall', city: 'Boston' }], artists: [{ ref: 'fresh', name: 'Fresh Face' }], shows: [] }
  const target = { id: A1, slug: 's', title: 'Upcoming', date: '2027-05-20', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: null, poster_url: null, group_name: null, artists: [],
    enrichment: { date_time: '2027-05-20T23:00:00+00:00', series_id: null, lineup_revision: 1, ticket_url: null, ticket_provider: null } }
  const entities = new Map([[review.entityKey('artist', 'fresh'), { kind: 'artist', ref: 'fresh', resolution: { mode: 'spotify', spotify_id: SP2, name: 'Fresh Face', image_url: null }, suggestion: null, note: null }]])
  const ctx = { manifest, resolved: { venues: {}, artists: {}, groups: {}, shows: [target] }, entities, posters: new Map(), shows: [], now: new Date('2027-01-01T12:00:00Z') }
  const draft = { import_id: 'u', title: 'Upcoming', date: '2027-05-20', time: '', venue: 'v', group: null, lineup: [{ artist: 'fresh', billing: 'support', billed_name: '' }],
    ticket_url: '', ticket_provider: '', notes: '', poster: null, review_flags: [], flags_checked: false, separate: [], selected: false, edited: false }
  const out = enrichment.describeEnrichment(ctx, draft, target)
  assert.deepEqual(out.proposals.map((p) => [p.kind, p.artist, p.review]), [['artist', 'fresh', true]])
  const planned = review.plannedEntities(ctx, [], [draft.lineup[0]])
  assert.equal(planned.artists[0].create.spotify_id, SP2, 'the update path creates the same Spotify-linked artist')
})

test('18B wording and controls: release tracking and Spotify are separate words; the bulk action is its own confirmed button, never part of Accept suggestions', () => {
  const importer = readFileSync(new URL('../../components/show-import/BulkImport.tsx', import.meta.url), 'utf8')
  const resolution = readFileSync(new URL('../../components/show-import/EntityResolution.tsx', import.meta.url), 'utf8')
  assert.match(importer, /New artists \(release tracking off\)/)
  assert.doesNotMatch(importer, /New untracked artists/)
  assert.match(resolution, /Create the remaining \{remaining\.length\} without Spotify profile/)
  assert.match(resolution, /ConfirmDialog[\s\S]*onConfirm=\{\(\) => \{ onCreateRemaining\(remaining\)/, 'the bulk action asks first and names the count')
  assert.match(importer, /const acceptSuggestions = \(\) => \{\s*setEntities\(\(current\) => new Map\(\[\.\.\.current\]\.map\(\(\[key, state\]\) =>\s*\[key, !state\.resolution && state\.suggestion/, 'Accept suggestions takes only recorded suggestions')
  assert.match(importer, /resolution: \{ mode: 'new', spotify: false \}/, 'the bulk action creates without Spotify and nothing else')
  assert.doesNotMatch(importer + resolution, /is_active|tracking: true|startTracking/, 'the importer never enables release tracking')
})

// ---- 18A: grouping -----------------------------------------------------------------------------------------------------

const contract = await import('../../lib/show-import/contract.ts')
const instructionsLib = await import('../../lib/show-import/instructions.ts')

/** shows: [import_id, city, date, group ref | null]. One venue per city; one group "Electric Helix Tour" (tour) unless `type` says otherwise. */
function groupFixture(shows, { type = 'tour', existing = [], extraGroups = [] } = {}) {
  const cities = [...new Set(shows.map(([, city]) => city))]
  const manifest = {
    schema_version: 1,
    venues: cities.map((city) => ({ ref: `v-${city.toLowerCase().replace(/\W+/g, '-')}`, name: `${city} Hall`, city })),
    artists: [{ ref: 'head', name: 'The Headliner' }],
    groups: [{ ref: 'tour', name: 'Electric Helix Tour', type, description: null }, ...extraGroups],
    shows: shows.map(([id, city, date, group]) => ({ import_id: id, title: `The Headliner: Electric Helix Tour`, date, time: '20:00', venue: `v-${city.toLowerCase().replace(/\W+/g, '-')}`, group,
      lineup: [{ artist: 'head', billing: 'headliner' }] })),
  }
  const resolved = { venues: {}, artists: { head: { candidates: [], spotify: null } }, groups: {}, shows: [] }
  for (const v of manifest.venues) resolved.venues[v.ref] = []
  for (const g of manifest.groups) resolved.groups[g.ref] = review.groupCandidates(g, existing)
  const entities = new Map()
  for (const v of manifest.venues) entities.set(review.entityKey('venue', v.ref), { kind: 'venue', ref: v.ref, resolution: { mode: 'new' }, suggestion: null, note: null })
  entities.set(review.entityKey('artist', 'head'), { kind: 'artist', ref: 'head', resolution: { mode: 'new', spotify: false }, suggestion: null, note: null })
  for (const g of manifest.groups) entities.set(review.entityKey('group', g.ref), review.initialEntityState(manifest, 'group', g.ref, resolved))
  const drafts = review.showDraftsFrom(manifest).map((show) => ({ ...show, selected: true }))
  return { manifest, resolved, entities, shows: drafts, posters: new Map(), now: new Date('2027-01-01T12:00:00Z') }
}
const groupState = (f, ref = 'tour') => f.entities.get(review.entityKey('group', ref))
const accept = (f, ref = 'tour') => { const s = groupState(f, ref); f.entities.set(review.entityKey('group', ref), { ...s, resolution: s.resolution ?? s.suggestion }) }
const planned = (f) => Object.fromEntries(f.shows.map((show) => [show.import_id, review.planGroup(f, show)]))
const groupNames = (f) => review.plannedEntities(f, f.shows.filter((s) => s.selected)).groups.map((g) => g.create?.name ?? g.id)
const T = 'tour'

test('18A one stop of a tour is not grouped: it keeps the tour name in its title and needs no decision', () => {
  const f = groupFixture([['s1', 'Boston', '2027-02-12', T]])
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'no group, decided without the administrator')
  assert.equal(groupState(f).suggestion, null)
  assert.match(groupState(f).note, /Not grouped: only one stop, in Boston\. The tour name stays in the show title\./)
  assert.equal(review.assessShow(f, f.shows[0]).issues.some((i) => /Group: choose/.test(i.message)), false, 'the show does not wait for a decision')
  assert.deepEqual(planned(f), { s1: null })
  assert.deepEqual(groupNames(f), [])
  const batch = review.buildBatch(f, new Map())
  assert.equal(batch.shows[0].group, null)
  assert.deepEqual(batch.groups, [])
  assert.equal(batch.shows[0].title, 'The Headliner: Electric Helix Tour', 'the advertised tour name stays in the title')
  const summary = review.summarize(f, new Map(f.shows.map((s) => [s.import_id, review.assessShow(f, s)])))
  assert.deepEqual(summary.newGroups, [])
  assert.equal(summary.notGrouped.length, 1)
})

test('18A two stops in the same city are a proposed group: create it or keep the shows separate', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T]])
  assert.equal(groupState(f).resolution, null, 'a proposal is not created until approved')
  assert.deepEqual(groupState(f).suggestion, { mode: 'new' })
  assert.match(groupState(f).note, /Proposed: 2 stops in Boston \(Mar 31, Apr 1\)\./)
  assert.equal(review.assessShow(f, f.shows[0]).issues.some((i) => /Group: choose/.test(i.message)), true, 'the show waits for the decision')
  accept(f)
  assert.deepEqual(groupNames(f), ['Electric Helix Tour'])
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), ['tour', 'tour'])
  f.entities.set(review.entityKey('group', 'tour'), { ...groupState(f), resolution: { mode: 'none' } })
  assert.deepEqual(groupNames(f), [], 'keep the shows separate')
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), [null, null])
})

test('18A a tour with stops in more than one city is not grouped at all: never split, never partly grouped', async () => {
  let f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'New York', '2027-04-02', T]])
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'one Boston and one New York stop: no group, no decision')
  assert.match(groupState(f).note, /Not grouped: the stops are in different cities \(Boston, New York\)\..*Edit Show/)
  f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T], ['s3', 'New York', '2027-04-02', T]])
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'two Boston stops do not make a Boston group while New York is in the tour')
  assert.equal(groupState(f).suggestion, null)
  assert.deepEqual(planned(f), { s1: null, s2: null, s3: null })
  f = groupFixture([['b1', 'Boston', '2027-03-31', T], ['b2', 'Boston', '2027-04-01', T],
    ['n1', 'New York', '2027-04-03', T], ['n2', 'New York', '2027-04-04', T], ['n3', 'New York', '2027-04-05', T], ['c1', 'Chicago', '2027-04-07', T]])
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'several cities that each have two stops: still one decision, no group')
  const batch = review.buildBatch(f, new Map())
  assert.deepEqual(batch.groups, [])
  assert.ok(batch.shows.every((s) => s.group === null))
  const prepared = await batchServer.prepareBatch(globalThis.m18Client(), { venues: batch.venues, artists: batch.artists, groups: batch.groups, shows: batch.shows })
  assert.equal(prepared.ok, true, prepared.error)
  assert.deepEqual(prepared.batch.payload.groups, [])
})

test('18A there is no cross-city override: "create" on stops in different cities creates nothing', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'New York', '2027-04-02', T]])
  f.entities.set(review.entityKey('group', 'tour'), { ...groupState(f), resolution: { mode: 'new' } })
  assert.deepEqual(groupNames(f), [])
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), [null, null])
  assert.deepEqual(Object.keys(review.analyzeGroup(review.groupInput(f, 'tour', true))).sort(), ['cities', 'dates', 'name', 'qualifies', 'total', 'type', 'unknownCity'], 'no per-city buckets remain')
})

test('18A a package whose tour plays more than one city is not proposed, even when the other city is deselected', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T], ['s3', 'New York', '2027-04-02', T]])
  f.shows[2].selected = false
  assert.deepEqual(groupState(f).resolution, { mode: 'none' })
  assert.equal(review.analyzeGroup(review.groupInput(f, 'tour', false)).qualifies, false, 'the review judges the whole package')
  assert.deepEqual(groupNames(f), [], 'nothing is created; the owner groups the Boston nights by hand if wanted')
})

test('18A a partial selection never leaves a lone show in a new group', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T]])
  accept(f)
  f.shows[1].selected = false
  assert.deepEqual(planned(f).s1, null, 'only one selected stop is not grouped')
  assert.deepEqual(review.buildBatch(f, new Map()).groups, [])
})

test('18A a stop with no city cannot be shown to be in one city, so the tour is not grouped', () => {
  const input = { name: 'X', type: 'tour', shows: [{ import_id: 'a', date: '2027-03-31', city: 'Boston' }, { import_id: 'b', date: '2027-04-01', city: '' }] }
  const analysis = review.analyzeGroup(input)
  assert.equal(analysis.qualifies, false)
  assert.match(review.groupNoneNote(analysis), /has no city/)
})

test('18A festivals: two or more days are a proposed group, one day is not; "other" needs two shows', () => {
  let f = groupFixture([['d1', 'Boston', '2027-06-12', T], ['d2', 'Boston', '2027-06-13', T], ['d3', 'Boston', '2027-06-14', T]], { type: 'festival' })
  assert.deepEqual(groupState(f).suggestion, { mode: 'new' })
  assert.match(groupState(f).note, /Proposed: 3 shows/)
  accept(f)
  assert.deepEqual(groupNames(f), ['Electric Helix Tour'], 'the days stay together in one group')
  f = groupFixture([['d1', 'Boston', '2027-06-12', T]], { type: 'festival' })
  assert.deepEqual(groupState(f).resolution, { mode: 'none' }, 'a single festival day is not grouped')
  assert.match(groupState(f).note, /only one date/)
  f = groupFixture([['r1', 'Boston', '2027-06-12', T]], { type: 'other' })
  assert.deepEqual(groupState(f).resolution, { mode: 'none' })
  f = groupFixture([['r1', 'Boston', '2027-06-12', T], ['r2', 'Cambridge', '2027-06-19', T]], { type: 'other' })
  assert.deepEqual(groupState(f).suggestion, { mode: 'new' }, 'a stated relationship is not a tour: the city rule is for tours')
})

test('18A an existing group the administrator chose is kept as chosen; the importer never alters one', () => {
  const EXISTING = { id: '0c000000-0000-4000-8000-000000000c01', name: 'Electric Helix Tour', type: 'tour', slug: 'electric-helix-tour' }
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T]], { existing: [EXISTING] })
  f.entities.set(review.entityKey('group', 'tour'), { ...groupState(f), resolution: { mode: 'existing', id: EXISTING.id } })
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), ['tour', 'tour'])
  assert.deepEqual(review.buildBatch(f, new Map()).groups, [{ key: 'tour', id: EXISTING.id }], 'used by id; nothing about the group is sent')
})

test('18A an existing group is offered only where it applies: same city or empty, never for a multi-city tour', () => {
  const EXISTING = { id: '0c000000-0000-4000-8000-000000000c01', name: 'Electric Helix Tour', type: 'tour', slug: 'x' }
  const withStats = (stats, shows = [['s1', 'Boston', '2027-03-31', T]]) => { const f = groupFixture(shows); f.resolved.groups.tour = [{ ...EXISTING, reason: 'exact', ...(stats ? { stats } : {}) }]; return review.initialEntityState(f.manifest, 'group', 'tour', f.resolved) }
  assert.deepEqual(withStats({ count: 2, cities: ['Boston'], first: '2027-03-30', last: '2027-03-31' }).suggestion, { mode: 'existing', id: EXISTING.id }, 'a lone stop joining a same-city group')
  assert.deepEqual(withStats({ count: 0, cities: [], first: null, last: null }).suggestion, { mode: 'existing', id: EXISTING.id })
  assert.deepEqual(withStats(undefined).suggestion, { mode: 'existing', id: EXISTING.id }, 'no stats: the earlier behaviour')
  const cross = withStats({ count: 3, cities: ['New York'], first: '2027-04-01', last: '2027-04-03' })
  assert.deepEqual(cross.resolution, { mode: 'none' }, 'a group in another city is not offered; the lone stop is simply not grouped')
  assert.equal(cross.suggestion, null)
  const multi = withStats(undefined, [['s1', 'Boston', '2027-03-31', T], ['s2', 'New York', '2027-04-02', T]])
  assert.deepEqual(multi.resolution, { mode: 'none' }, 'a multi-city tour is not joined to an existing group either')
  const input = { name: 'Electric Helix Tour', type: 'tour', shows: [{ import_id: 's1', date: '2027-03-31', city: 'Boston' }] }
  assert.equal(review.applicableGroups(input, [{ ...EXISTING, reason: 'exact', stats: { count: 1, cities: ['New York'], first: null, last: null } }]).length, 0)
  assert.equal(review.existingGroupApplies({ ...input, type: 'festival' }, { count: 1, cities: ['New York'], first: null, last: null }), true, 'festival and other groups are not judged by city')
})

test('18A a repeated import finds the group it created before and creates no second one', () => {
  const EXISTING = { id: '0c000000-0000-4000-8000-000000000c01', name: 'Electric Helix Tour', type: 'tour', slug: 'x' }
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', T]], { existing: [EXISTING] })
  assert.deepEqual(groupState(f).suggestion, { mode: 'existing', id: EXISTING.id })
  assert.equal(groupState(f).resolution, null)
})

test('18A package twins of one group are judged together', () => {
  const f = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'Boston', '2027-04-01', 'tour-2']], { extraGroups: [{ ref: 'tour-2', name: 'Electric Helix Tour', type: 'tour', description: null }] })
  assert.deepEqual(groupState(f, 'tour-2').suggestion, { mode: 'same', ref: 'tour' })
  assert.deepEqual(groupState(f, 'tour').suggestion, { mode: 'new' }, 'two stops across the twin refs qualify')
  f.entities.set(review.entityKey('group', 'tour-2'), { ...groupState(f, 'tour-2'), resolution: { mode: 'same', ref: 'tour' } })
  accept(f)
  assert.deepEqual(groupNames(f), ['Electric Helix Tour'])
  assert.deepEqual(review.buildBatch(f, new Map()).shows.map((s) => s.group), ['tour', 'tour'])
})

test('18A the formatter instructions, JSON Schema and reference state the grouping rule; version 1 and earlier packages are unchanged', () => {
  const text = instructionsLib.aiImportInstructions()
  const schema = JSON.stringify(contract.importJsonSchema())
  const refs = JSON.stringify(instructionsLib.IMPORT_REFERENCE)
  assert.match(text, /Preserve an advertised tour name in the show title/)
  assert.match(text, /does not by itself justify a group/)
  assert.match(text, /at least two shows of the same tour and every one of those shows is in the same city/)
  assert.match(text, /Do not group a lone tour stop/)
  assert.match(text, /in more than one city, do not group any of them, and do not split the tour into separate groups per city/)
  assert.match(text, /A single festival day is not grouped/)
  assert.match(text, /The administrator approves every proposed group/)
  assert.doesNotMatch(text, /Group confirmed tour dates under one tour group when the source identifies the tour/, 'the old wording is gone')
  assert.match(text, /Show Tracker offers Spotify suggestions to the administrator during review/)
  assert.match(text, /Never guess or look one up/, 'the AI still must not guess Spotify IDs')
  assert.match(schema, /two or more shows of one tour, all in the same city/)
  assert.match(schema, /Omit or null for a lone tour stop, a single festival day, or any stop of a tour whose stops are in more than one city/)
  assert.match(schema, /Show Tracker offers Spotify suggestions to the administrator during review/)
  assert.match(refs, /A lone stop is not grouped/)
  assert.match(refs, /all in the same city/)
  assert.equal(contract.IMPORT_SCHEMA_VERSION, 1)
  assert.ok(contract.parseManifest(JSON.stringify(contract.EXAMPLE_MANIFEST)).ok)
  // A package that grouped a lone stop was valid before and still is: only the importer's proposal changes.
  const older = groupFixture([['s1', 'Boston', '2027-02-12', T]]).manifest
  assert.ok(contract.parseManifest(JSON.stringify(older)).ok)
  const crossCity = groupFixture([['s1', 'Boston', '2027-03-31', T], ['s2', 'New York', '2027-04-02', T]]).manifest
  assert.ok(contract.parseManifest(JSON.stringify(crossCity)).ok, 'a version-1 package that groups across cities still parses; the importer just does not group it')
  assert.deepEqual(Object.keys(contract.groupSchema.shape), ['ref', 'name', 'type', 'description'])
})

const resolveRoute = await import('../../app/api/show-import/admin/resolve/route.ts')

test('18A resolve: each candidate group comes back with what it holds now (count, cities, dates), read on the administrator\'s session', async () => {
  reset()
  globalThis.m18.tables = {
    artists: [], venues: [],
    show_series: [{ id: 'a0000000-0000-4000-8000-0000000000e1', name: 'Electric Helix Tour', type: 'tour', slug: 'electric-helix-tour' }, { id: 'a0000000-0000-4000-8000-0000000000e2', name: 'Empty Group', type: null, slug: 'empty-group' }],
    shows: [
      { id: 's1', series_id: 'a0000000-0000-4000-8000-0000000000e1', city: 'New York', date_time: '2027-04-02T00:30:00Z' },
      { id: 's2', series_id: 'a0000000-0000-4000-8000-0000000000e1', city: 'New York', date_time: '2027-04-04T23:30:00Z' },
      { id: 's3', series_id: 'zzzz', city: 'Boston', date_time: '2027-04-05T23:30:00Z' },
    ],
  }
  const body = { venues: [], artists: [], groups: [{ ref: 'a', name: 'Electric Helix Tour' }, { ref: 'b', name: 'Empty Group' }], dates: [] }
  let response = await resolveRoute.POST(post('/api/show-import/admin/resolve', body))
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.deepEqual(result.groups.a[0].stats, { count: 2, cities: ['New York'], first: '2027-04-01', last: '2027-04-04' }, 'Eastern calendar days')
  assert.deepEqual(result.groups.b[0].stats, { count: 0, cities: [], first: null, last: null }, 'an empty group is reported as empty, not as unknown')
  reset('member')
  assert.equal((await resolveRoute.POST(post('/api/show-import/admin/resolve', body))).status, 403)
})

// ---- 18D: Artist Management ------------------------------------------------------------------------------------------------

const directory = await import('../../lib/artist-directory.ts')
const directoryRoute = await import('../../app/api/artists/directory/route.ts')
const dir = (id, name, over = {}) => ({
  id, slug: name.toLowerCase().replace(/\W+/g, '-'), artist_name: name, disambiguation: null, spotify_id: null, spotify_url: null,
  image_url: null, is_active: false, created_at: '2027-01-01T00:00:00Z', show_count: 0, release_count: 0, ...over,
})

test('18D model: filters are independent and combine, search ignores accents and case, and duplicate hints are read-only name matches', () => {
  const list = [
    dir('1', 'Sully', { spotify_id: SP1, image_url: SPOTIFY_IMG, is_active: true }),
    dir('2', 'Sully', { disambiguation: 'Boston' }),
    dir('3', 'Beyoncé', { spotify_id: SP2 }),
    dir('4', 'The Strokes'),
  ]
  const hints = directory.duplicateHints(list)
  const run = (search, ...filters) => directory.filterArtists(list, { search, filters: new Set(filters) }, hints).map((a) => a.id)
  assert.deepEqual(run(''), ['1', '2', '3', '4'])
  assert.deepEqual(run('', 'linked'), ['1', '3'])
  assert.deepEqual(run('', 'unlinked'), ['2', '4'])
  assert.deepEqual(run('', 'tracking'), ['1'])
  assert.deepEqual(run('', 'not-tracking'), ['2', '3', '4'])
  assert.deepEqual(run('', 'no-artwork'), ['2', '3', '4'])
  assert.deepEqual(run('', 'conflicts'), ['1', '2'], 'the two Sullys point at each other; nothing else does')
  assert.deepEqual(run('', 'conflicts', 'unlinked'), ['2'], 'several filters narrow together')
  assert.deepEqual(run('beyonce'), ['3'], 'accent and case are ignored')
  assert.deepEqual(run('strokes'), ['4'], 'a leading "The" does not matter')
  assert.deepEqual(run('boston'), ['2'], 'the note is searchable')
  assert.deepEqual(hints.get('1').map((a) => a.id), ['2'])
  assert.equal(hints.has('3'), false)
})

test('18D model: counts that could not be read sort last and read "not available", never zero', () => {
  const list = [dir('1', 'A', { show_count: null }), dir('2', 'B', { show_count: 0 }), dir('3', 'C', { show_count: 7 })]
  assert.deepEqual(directory.sortArtists(list, 'shows').map((a) => a.id), ['3', '2', '1'])
  assert.deepEqual(directory.sortArtists(list, 'name').map((a) => a.id), ['1', '2', '3'])
  assert.equal(directory.countText(null, 'show'), 'show count not available')
  assert.equal(directory.countText(0, 'show'), '0 shows')
  assert.equal(directory.countText(1, 'release'), '1 release')
  assert.equal(directory.countText(2, 'release'), '2 releases')
})

test('18D route: administrators only, no write, and unreadable counts come back null rather than zero', async () => {
  for (const who of ['anonymous', 'member']) {
    reset(who)
    rows().artists.push(artistRow())
    const response = await directoryRoute.GET()
    assert.equal(response.status, who === 'anonymous' ? 401 : 403)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.equal(globalThis.m18.calls.length, 0, 'nothing is read for a non-administrator')
  }
  reset()
  rows().artists.push(artistRow({ id: A1 }), artistRow({ id: A2, artist_name: 'Beta', slug: 'beta' }))
  const response = await directoryRoute.GET()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.deepEqual(body.artists.map((a) => a.id), [A1, A2])
  assert.ok(body.artists.every((a) => a.show_count === null && a.release_count === null), 'a count that was not returned is not zero')
  assert.deepEqual(globalThis.m18.calls.filter(([, op]) => op !== 'select'), [], 'the directory never writes')
})

test('18D page: the section is administration-only, uses the shared layout and reuses the link dialog, edit dialog and Music tracking routes', () => {
  const page = readFileSync(new URL('../../app/my-profile/settings/admin/artists/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /requireSettingsAdmin\('artist-management'\)/)
  const ui = readFileSync(new URL('../../components/artists/ArtistManagement.tsx', import.meta.url), 'utf8')
  assert.match(ui, /AdminWorkspaceLayout section="artist-management"/)
  assert.match(ui, /ArtistSpotifyDialog/)
  assert.match(ui, /ArtistEditDialog/)
  assert.match(ui, /postWithChoice\('\/api\/artists', \{ spotifyId: artist\.spotify_id \}\)/, 'tracking posts through the identity-choice helper (WP-02)')
  assert.match(ui, /\/api\/artists\/\$\{stopping\.id\}\/tracking`, \{ method: 'DELETE'/)
  assert.doesNotMatch(ui, /is_active:\s*true[^}]*spotify/, 'linking never turns tracking on')
  assert.match(readFileSync(new URL('../../lib/settings-sections.ts', import.meta.url), 'utf8'), /id: 'artist-management'.*\/settings\/admin\/artists/)
})

// ---- 18E: Group Management -----------------------------------------------------------------------------------------------

const groupModel = await import('../../lib/group-directory.ts')
const groupRoute = await import('../../app/api/series/directory/route.ts')
const grp = (id, name, over = {}) => ({
  id, slug: id, name, type: 'tour', description: null, artwork_url: null, show_count: 2, cities: ['Boston'], first_date: '2027-04-01', last_date: '2027-04-02', ...over,
})
const noFilter = { search: '', types: new Set(), sizes: new Set() }

test('18E model: type and size filters, search by name or city, sorts, and no group is ever selected by the model', () => {
  const list = [
    grp('t1', 'Electric Helix Tour', { cities: ['Boston', 'New York'], show_count: 4, last_date: '2027-05-01' }),
    grp('t2', 'Lone Night', { type: 'other', show_count: 1, last_date: '2027-03-01' }),
    grp('t3', 'Festival X', { type: 'festival', show_count: 3, last_date: '2027-06-01' }),
    grp('t4', 'Old Empty', { type: null, show_count: 0, cities: [], first_date: null, last_date: null }),
    grp('t5', 'Another Single', { show_count: 1, last_date: '2027-02-01' }),
  ]
  const run = (over = {}) => groupModel.filterGroups(list, { ...noFilter, ...over }).map((g) => g.id)
  assert.deepEqual(run(), ['t1', 't2', 't3', 't4', 't5'])
  assert.deepEqual(run({ types: new Set(['tour']) }), ['t1', 't5'])
  assert.deepEqual(run({ types: new Set(['tour', 'festival']) }), ['t1', 't3', 't5'], 'type chips match any chosen type')
  assert.deepEqual(run({ types: new Set(['none']) }), ['t4'], 'a group with no type has its own filter')
  assert.deepEqual(run({ sizes: new Set(['single']) }), ['t2', 't5'])
  assert.deepEqual(run({ sizes: new Set(['empty']) }), ['t4'])
  assert.deepEqual(run({ sizes: new Set(['single', 'empty']) }), ['t2', 't4', 't5'])
  assert.deepEqual(run({ types: new Set(['tour']), sizes: new Set(['single']) }), ['t5'], 'a type and a size narrow together')
  assert.deepEqual(run({ search: 'new york' }), ['t1'], 'cities are searchable')
  assert.deepEqual(run({ search: 'helix' }), ['t1'])
  assert.deepEqual(groupModel.sortGroups(list, 'shows').map((g) => g.id), ['t1', 't3', 't5', 't2', 't4'], 'ties by name')
  assert.deepEqual(groupModel.sortGroups(list, 'recent').map((g) => g.id), ['t3', 't1', 't2', 't5', 't4'], 'empty groups sort last')
  assert.deepEqual(groupModel.sortGroups(list, 'name').map((g) => g.id), ['t5', 't1', 't3', 't2', 't4'])
})

test('18E model: the confirmation lists every chosen group with its show count and the total', () => {
  const summary = groupModel.removalSummary([grp('a', 'Alpha', { show_count: 1 }), grp('b', 'Beta', { show_count: 0 }), grp('c', 'Gamma', { show_count: 5 })])
  assert.deepEqual(summary.groups.map((g) => [g.name, g.show_count]), [['Alpha', 1], ['Beta', 0], ['Gamma', 5]])
  assert.equal(summary.shows, 6)
  assert.equal(groupModel.showCountText(1), '1 show')
  assert.equal(groupModel.showCountText(0), '0 shows')
})

test('18E removal: each group goes through the established removal on its own; one failure never stops or hides the rest', async () => {
  const seen = []
  const outcomes = await groupModel.removeGroups([{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }, { id: 'c', name: 'Gamma' }, { id: 'd', name: 'Delta' }], async (id) => {
    seen.push(id)
    if (id === 'b') return { ok: false, error: 'Only admins can delete a group' }
    if (id === 'c') throw new Error('network')
    return { ok: true }
  })
  assert.deepEqual(seen, ['a', 'b', 'c', 'd'], 'sequential, in the order shown, none skipped after a failure')
  assert.deepEqual(outcomes.map((o) => [o.name, o.ok]), [['Alpha', true], ['Beta', false], ['Gamma', false], ['Delta', true]])
  assert.equal(outcomes[1].error, 'Only admins can delete a group')
  assert.equal(outcomes[2].error, 'Could not reach Show Tracker.')
  assert.equal(outcomes[0].error, undefined)
})

test('18E route: administrators only; reports count, cities (sorted, distinct) and Eastern calendar days; an empty group is reported empty; never writes', async () => {
  for (const who of ['anonymous', 'member']) {
    reset(who)
    const response = await groupRoute.GET()
    assert.equal(response.status, who === 'anonymous' ? 401 : 403)
    assert.equal(globalThis.m18.calls.length, 0)
  }
  reset()
  // The stand-in client cannot embed; give the route's select the embedded shape directly.
  globalThis.m18.tables.show_series = [
    { id: 'g1', slug: 'helix', name: 'Helix', description: null, artwork_url: null, type: 'tour', shows: [
      { city: 'New York', date_time: '2027-04-02T00:30:00Z' }, { city: 'Boston', date_time: '2027-04-04T23:30:00Z' }, { city: 'New York', date_time: '2027-04-05T23:30:00Z' }] },
    { id: 'g2', slug: 'empty', name: 'Empty', description: null, artwork_url: null, type: null, shows: [] },
  ]
  const response = await groupRoute.GET()
  assert.equal(response.status, 200)
  const { groups } = await response.json()
  assert.deepEqual(groups[0], { id: 'g1', slug: 'helix', name: 'Helix', description: null, artwork_url: null, type: 'tour', show_count: 3, cities: ['Boston', 'New York'], first_date: '2027-04-01', last_date: '2027-04-05' })
  assert.deepEqual([groups[1].show_count, groups[1].cities, groups[1].first_date], [0, [], null])
  assert.deepEqual(globalThis.m18.calls.filter(([, op]) => op !== 'select'), [])
})

test('18E page: administration-only; removal reuses DELETE /api/series/[id] (database-authorized), one confirmation with Cancel focused, and nothing is pre-selected', () => {
  const page = readFileSync(new URL('../../app/my-profile/settings/admin/groups/page.tsx', import.meta.url), 'utf8')
  assert.match(page, /requireSettingsAdmin\('group-management'\)/)
  const ui = readFileSync(new URL('../../components/groups/GroupManagement.tsx', import.meta.url), 'utf8')
  assert.match(ui, /fetch\(`\/api\/series\/\$\{id\}`, \{ method: 'DELETE' \}\)/)
  assert.match(ui, /useState<ReadonlySet<string>>\(new Set\(\)\)/, 'the selection starts empty')
  assert.doesNotMatch(ui, /Select all|select all/, 'there is no select-all shortcut')
  assert.match(ui, /cancelRef\.current\?\.focus\(\)/)
  assert.match(ui, /each show stays, with its RSVPs, attendance, expenses and achievements/)
  const route = readFileSync(new URL('../../app/api/series/[id]/route.ts', import.meta.url), 'utf8')
  assert.match(route, /from\('show_series'\)\.delete\(\)/, 'the established removal is unchanged')
})
