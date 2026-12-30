// Removing an artist's Spotify link: who may, what is written, what is refused, and that nothing else is touched. The route and
// library run on the shared stubs (administrator, Supabase, Spotify); the real function, constraints, guard and audit trigger are exercised
// against the migrations in tests/db/features/artist-spotify-link-database.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reset as resetStubs, rows, artistRow, A1, A2, SP1, SP2, SPOTIFY_IMG, BLOB_IMG, post, params } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

// public.unlink_artist_spotify as the migrations define it (its real rules: artistPermissionsChecks), over the same in-memory tables.
const tables = globalThis.m18Client
globalThis.m18Client = () => ({ ...tables(), async rpc(name, args) {
  assert.equal(name, 'unlink_artist_spotify')
  ;(globalThis.m18.functions ??= []).push([name, args])
  if (globalThis.m18.functionError) return { data: null, error: globalThis.m18.functionError }
  const artist = rows().artists.find((row) => row.id === args.p_artist_id)
  if (!artist) return { data: { status: 'not_found' }, error: null }
  if (!artist.spotify_id) return { data: { status: 'not_linked' }, error: null }
  if (artist.spotify_id !== args.p_expected) return { data: { status: 'stale' }, error: null }
  if (globalThis.m18.held) return { data: { status: globalThis.m18.held }, error: null }
  const tracking_stopped = artist.is_active === true
  Object.assign(artist, { spotify_id: null, spotify_url: null, is_active: false })
  return { data: { status: 'unlinked', tracking_stopped }, error: null }
} })
const reset = (...args) => { Object.assign(globalThis.m18, { functions: [], functionError: null, held: null, permissions: undefined }); return resetStubs(...args) }

const unlinkRoute = await import('../../app/api/artists/[id]/spotify/unlink/route.ts')
const removal = await import('../../lib/artist-link-removal.ts')

const linked = (over = {}) => artistRow({ spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, image_url: SPOTIFY_IMG, is_active: true,
  apple_music_artist_id: '1234567', apple_music_url: 'https://music.apple.com/us/artist/x/1234567', genres: ['dubstep'], ...over })
const unlink = (body = { expected_spotify_id: SP1 }, id = A1) => unlinkRoute.POST(post(`/api/artists/${id}/spotify/unlink`, body), params(id))
const writes = () => globalThis.m18.calls.filter(([, op]) => op !== 'select')

test('only whoever may manage artists removes a link: members and signed-out callers are refused before anything is read or written', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    rows().artists.push(linked())
    assert.equal((await unlink()).status, code)
    assert.equal(globalThis.m18.calls.length, 0, 'the database was not reached')
    assert.equal(globalThis.m18.functions.length, 0)
    assert.equal(rows().artists[0].spotify_id, SP1)
  }
})

test('the route asks for the permission before it reads the body, and never uses the secret key', () => {
  const text = readFileSync(new URL('../../app/api/artists/[id]/spotify/unlink/route.ts', import.meta.url), 'utf8')
  assert.ok(text.indexOf("permissionSession('artists.manage')") > 0 && text.indexOf('permissionSession(') < text.indexOf('safeParse'))
  assert.doesNotMatch(text, /createSupabaseAdminClient/)
  assert.doesNotMatch(readFileSync(new URL('../../app/api/artists/[id]/spotify/route.ts', import.meta.url), 'utf8'), /unlink/i, 'the member-level route cannot remove a link')
})

test('removal: one step clears the Spotify identity and tracking and keeps everything else', async () => {
  reset()
  rows().artists.push(linked())
  const before = { ...rows().artists[0] }
  const response = await unlink()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const data = await response.json()
  assert.equal(data.tracking_stopped, true)
  assert.deepEqual(data.previous, { policy: 'keep-all', releases: 'kept', artwork: 'kept', tracks: 'not-stored' })
  assert.equal(data.artist.spotify_id, null)
  assert.equal(data.artist.is_active, false)

  assert.deepEqual(globalThis.m18.functions, [['unlink_artist_spotify', { p_artist_id: A1, p_expected: SP1 }]], 'one step, with the profile the person saw')
  assert.equal(writes().length, 0, 'and no other write')

  const after = rows().artists[0]
  for (const column of ['id', 'artist_name', 'slug', 'disambiguation', 'image_url', 'genres', 'apple_music_artist_id', 'apple_music_url']) {
    assert.deepEqual(after[column], before[column], `${column} is unchanged`)
  }
})

test('removal: an artist that was not tracked is reported as not having stopped tracking; an uploaded image is untouched', async () => {
  reset()
  rows().artists.push(linked({ is_active: false, image_url: BLOB_IMG }))
  const data = await (await unlink()).json()
  assert.equal(data.tracking_stopped, false)
  assert.equal(data.artist.image_url, BLOB_IMG)
})

test('removal: a stale view, an artist that is not linked and an unknown artist are refused and nothing is written', async () => {
  reset()
  rows().artists.push(linked())
  let response = await unlink({ expected_spotify_id: SP2 })
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /changed/i)

  reset()
  rows().artists.push(artistRow())
  response = await unlink()
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /not linked/i)

  reset()
  assert.equal((await unlink()).status, 404)
  assert.equal(writes().length, 0)
})

test('removal: what a secret badge needs stays, and only whoever manages secret badges is told that it is one', async () => {
  for (const [held, said] of [['secret_badge', /secret badge/i], ['needed', /full administrator/i]]) {
    reset()
    rows().artists.push(linked())
    globalThis.m18.held = held
    const response = await unlink()
    assert.equal(response.status, 409)
    const { error } = await response.json()
    assert.match(error, said)
    if (held === 'needed') assert.doesNotMatch(error, /badge/i)
    assert.equal(rows().artists[0].spotify_id, SP1)
  }
})

test('removal: validated input only: the Spotify ID must be a plain 22-character ID, the body has no other fields, the artist ID is a UUID', async () => {
  reset()
  rows().artists.push(linked())
  for (const body of [null, {}, { expected_spotify_id: null }, { expected_spotify_id: 'short' }, { expected_spotify_id: `https://open.spotify.com/artist/${SP1}` },
    { expected_spotify_id: SP1, spotify_id: SP2 }, { expected_spotify_id: SP1, is_active: true }, { unlink: true }]) {
    assert.equal((await unlink(body)).status, 400, JSON.stringify(body))
  }
  assert.equal((await unlink({ expected_spotify_id: SP1 }, 'not-a-uuid')).status, 400)
  assert.equal(globalThis.m18.calls.length, 0)
})

test('removal: a database failure is reported generically, with nothing marked as removed', async () => {
  reset()
  rows().artists.push(linked())
  globalThis.m18.functionError = { code: 'XX000', message: 'secret internal detail' }
  const response = await unlink()
  assert.equal(response.status, 500)
  const body = await response.json()
  assert.doesNotMatch(JSON.stringify(body), /secret internal detail/)
  assert.equal(rows().artists[0].spotify_id, SP1)
})

test('the other provider is independent: removing Spotify never touches Apple Music, and the library never reads or writes releases', async () => {
  reset()
  rows().artists.push(linked(), linked({ id: A2, slug: 'other', spotify_id: SP2, spotify_url: `https://open.spotify.com/artist/${SP2}`, apple_music_artist_id: null, apple_music_url: null }))
  rows().releases = [{ id: 'r1', artist_id: A1, spotify_id: 'R'.repeat(22), name: 'Old Record' }]
  rows().show_lineup = [{ id: 'l1', artist_id: A1, show_id: 's1' }]
  assert.equal((await unlink()).status, 200)
  assert.equal(rows().artists[0].apple_music_artist_id, '1234567')
  assert.equal(rows().artists[1].spotify_id, SP2, 'another artist is untouched')
  assert.deepEqual(rows().releases, [{ id: 'r1', artist_id: A1, spotify_id: 'R'.repeat(22), name: 'Old Record' }])
  assert.equal(rows().show_lineup.length, 1)
  const tables = new Set(globalThis.m18.calls.map(([table]) => table))
  assert.deepEqual([...tables], [], 'the library lists and writes no table: the artist it answers with is read back by its ID')
})

test('the data-handling seam is one function that keeps everything today, and the only values it can take are the ones implemented', async () => {
  const outcome = await removal.settlePreviousConnectionData({ artistId: A1, provider: 'spotify', previousId: SP1 })
  assert.deepEqual(outcome, { policy: 'keep-all', releases: 'kept', artwork: 'kept', tracks: 'not-stored' })
  assert.equal(removal.PREVIOUS_CONNECTION_POLICY, 'keep-all')
  const source = readFileSync(new URL('../../lib/artist-link-removal.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.equal((source.match(/settlePreviousConnectionData/g) ?? []).length, 2, 'declared once and called once')
  assert.doesNotMatch(source, /from\('releases'\)|\.delete\(|image_url/, 'the removal itself touches no releases, artwork or deletes')
})
