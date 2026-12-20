// Removing an artist's Spotify link: who may, what is written, what is refused, and that nothing else is touched. The route and
// library run on the shared stubs (administrator, Supabase, Spotify); the real constraints, guard and audit trigger are exercised
// against the migrations in tests/db/features/artist-spotify-link-database.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { reset, rows, artistRow, A1, A2, SP1, SP2, SPOTIFY_IMG, BLOB_IMG, post, params } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

// The secret-key client the route builds, answered by the same in-memory tables and recording who it was told is acting.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/supabase/admin') {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(
        "export function createSupabaseAdminClient(options = {}) { (globalThis.m18.adminClients ??= []).push(options); return globalThis.m18Client() }") }
    }
    return next(specifier, context)
  },
})

const unlinkRoute = await import('../../app/api/artists/[id]/spotify/unlink/route.ts')
const removal = await import('../../lib/artist-link-removal.ts')

const linked = (over = {}) => artistRow({ spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, image_url: SPOTIFY_IMG, is_active: true,
  apple_music_artist_id: '1234567', apple_music_url: 'https://music.apple.com/us/artist/x/1234567', genres: ['dubstep'], ...over })
const unlink = (body = { expected_spotify_id: SP1 }, id = A1) => unlinkRoute.POST(post(`/api/artists/${id}/spotify/unlink`, body), params(id))
const writes = () => globalThis.m18.calls.filter(([, op]) => op !== 'select')

test('only administrators may remove a link: members and signed-out callers are refused before anything is read or written', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    rows().artists.push(linked())
    assert.equal((await unlink()).status, code)
    assert.equal(globalThis.m18.calls.length, 0, 'the database was not reached')
    assert.equal(globalThis.m18.adminClients ?? undefined, undefined, 'the secret-key client was never built')
    assert.equal(rows().artists[0].spotify_id, SP1)
  }
})

test('the route checks the administrator before it reads the body', () => {
  const text = readFileSync(new URL('../../app/api/artists/[id]/spotify/unlink/route.ts', import.meta.url), 'utf8')
  assert.ok(text.indexOf('adminSession()') < text.indexOf('safeParse'))
  assert.doesNotMatch(readFileSync(new URL('../../app/api/artists/[id]/spotify/route.ts', import.meta.url), 'utf8'), /unlink/i, 'the member-level route cannot remove a link')
})

test('removal: one conditional update clears the Spotify identity and tracking, names the administrator as the actor and keeps everything else', async () => {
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

  const [update, ...rest] = writes()
  assert.equal(rest.length, 0, 'exactly one write')
  assert.deepEqual(Object.keys(update[2]).sort(), ['is_active', 'spotify_id', 'spotify_url'])
  assert.deepEqual(update[2], { spotify_id: null, spotify_url: null, is_active: false })
  assert.equal(update[3], 2, 'conditional on the artist and the Spotify profile that was read')
  assert.deepEqual(globalThis.m18.adminClients, [{ auditActorId: '0c000000-0000-4000-8000-000000000001' }], 'the audit log names the administrator')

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

test('removal: a concurrent change between the read and the write is not overwritten', async () => {
  reset()
  rows().artists.push(linked())
  globalThis.m18.beforeUpdate = () => { rows().artists[0].spotify_id = SP2 }
  const response = await unlink()
  assert.equal(response.status, 409)
  assert.equal(rows().artists[0].spotify_id, SP2, 'the newer value stands')
})

test('removal: a secret badge defined by the profile blocks it, because the badge would be left with no artist', async () => {
  reset()
  rows().artists.push(linked())
  rows().secret_badge_definitions = [{ key: 'secret-1', spotify_id: SP1 }]
  const response = await unlink()
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /secret badge/i)
  assert.equal(writes().length, 0)
  assert.equal(rows().artists[0].spotify_id, SP1)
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
  globalThis.m18.updateError = { code: 'XX000', message: 'secret internal detail' }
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
  assert.deepEqual([...tables].sort(), ['artists', 'secret_badge_definitions'], 'no other table is read or written')
})

test('the data-handling seam is one function that keeps everything today, and the only values it can take are the ones implemented', async () => {
  const outcome = await removal.settlePreviousConnectionData({ db: globalThis.m18Client(), artistId: A1, provider: 'spotify', previousId: SP1 })
  assert.deepEqual(outcome, { policy: 'keep-all', releases: 'kept', artwork: 'kept', tracks: 'not-stored' })
  assert.equal(removal.PREVIOUS_CONNECTION_POLICY, 'keep-all')
  const source = readFileSync(new URL('../../lib/artist-link-removal.ts', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.equal((source.match(/settlePreviousConnectionData/g) ?? []).length, 2, 'declared once and called once')
  assert.doesNotMatch(source, /from\('releases'\)|\.delete\(|image_url/, 'the removal itself touches no releases, artwork or deletes')
})
