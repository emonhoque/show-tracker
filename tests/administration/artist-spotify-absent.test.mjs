// "Not on Spotify" (FT-0383, MIG-141): an administrator's mark takes an artist out of every
// Spotify missing-profile list (Artist Management's Spotify tab and the data export's "Missing Spotify"), and nowhere else: Apple Music and
// SoundCloud lists, "No streaming link", linked artists and tracking are as before. The route only passes the request to the checked database
// function. Nothing here reaches Supabase: it is stubbed. Synthetic data.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { A1, SP1, artistRow, params, post, reset, rows } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const directory = await import('../../lib/artist-directory.ts')
const filters = await import('../../lib/data-transfer/filters.ts')
const entities = await import('../../lib/entities.ts')
const notOn = await import('../../app/api/artists/[id]/not-on/route.ts')

const dir = (id, over = {}) => ({ id, slug: id, artist_name: id, disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null, apple_music_url: null,
  soundcloud_url: null, image_url: null, is_active: false, created_at: null, show_count: 1, release_count: 0, ...over })

test('directory: a Spotify-marked artist leaves the Spotify missing list only; a linked artist and the other services are unchanged', () => {
  const list = [dir('marked', { spotify_absent: true }), dir('open'), dir('linked', { spotify_id: SP1, is_active: true, spotify_absent: false }), dir('all-marked', { spotify_absent: true, apple_music_absent: true, soundcloud_absent: true })]
  const run = (...wanted) => directory.filterArtists(list, { search: '', filters: new Set(wanted) }, new Map()).map((a) => a.id).sort()
  assert.deepEqual(run('unlinked'), ['open'])
  assert.deepEqual(run('linked'), ['linked'])
  assert.deepEqual(run('apple-unlinked'), ['linked', 'marked', 'open'], 'still eligible for Apple Music')
  assert.deepEqual(run('soundcloud-unlinked'), ['linked', 'marked', 'open'], 'still eligible for SoundCloud')
  assert.deepEqual(run('no-streaming'), ['marked', 'open'], 'the mark for one service leaves the others to look for; all three together are a decision')
  assert.deepEqual(run('tracking'), ['linked'], 'tracking is untouched')
  assert.deepEqual(run('in-lineup'), ['all-marked', 'linked', 'marked', 'open'], 'lineups and history are untouched')
  // The Spotify tab opens on the same filter.
  assert.equal(directory.PLATFORM_FILTERS.spotify.missing, 'unlinked')
})

test('data export: "Missing Spotify" leaves out an artist marked as not on Spotify, and the other filters do not', () => {
  const keep = (key) => filters.FILTERS.artists.find((filter) => filter.key === key).keep
  const marked = { id: 'm', name: 'Marked', values: { spotify: null, apple_music: null, soundcloud: null }, absent: ['spotify'] }
  const open = { id: 'o', name: 'Open', values: { spotify: null, apple_music: null, soundcloud: null }, absent: [] }
  assert.equal(keep('missing-spotify')(marked), false)
  assert.equal(keep('missing-spotify')(open), true)
  assert.equal(keep('missing-apple-music')(marked), true)
  assert.equal(keep('missing-soundcloud')(marked), true)
})

test('every artist read carries the mark, and the export and the audit history name it', () => {
  assert.match(entities.ARTIST_IDENTITY_COLUMNS, /\bspotify_absent\b/)
  assert.match(readFileSync(new URL('../../app/api/artists/directory/route.ts', import.meta.url), 'utf8'), /spotify_absent/)
  assert.match(readFileSync(new URL('../../lib/data-transfer/records.server.ts', import.meta.url), 'utf8'), /row\.spotify_absent \? \['spotify'\]/)
  assert.match(readFileSync(new URL('../../lib/audit.ts', import.meta.url), 'utf8'), /spotify_absent: 'Not on Spotify'/)
})

const withRpc = (answer) => {
  const calls = []
  const base = globalThis.m18Client
  globalThis.m18Client = () => ({ ...base(), rpc: async (name, args) => { calls.push([name, args]); return typeof answer === 'function' ? answer(args) : answer } })
  return { calls, restore: () => { globalThis.m18Client = base } }
}

test('route: an administrator marks an artist as not on Spotify through the checked function, and gets the artist back with the mark', async () => {
  reset()
  rows().artists = [artistRow({ id: A1, spotify_absent: true })]
  const rpc = withRpc({ data: { status: 'saved' }, error: null })
  try {
    const response = await notOn.POST(post(`/api/artists/${A1}/not-on`, { platform: 'spotify', absent: true }), params(A1))
    assert.equal(response.status, 200)
    assert.deepEqual(rpc.calls, [['set_artist_platform_absent', { p_artist_id: A1, p_platform: 'spotify', p_absent: true }]])
    assert.equal((await response.json()).artist.spotify_absent, true)
  } finally { rpc.restore() }
})

test('route: a linked artist is refused (409), an unknown service is refused (400), and a member is refused before the database (403)', async () => {
  reset()
  rows().artists = [artistRow({ id: A1, spotify_id: SP1 })]
  const linked = withRpc({ data: { status: 'linked' }, error: null })
  try {
    assert.equal((await notOn.POST(post(`/api/artists/${A1}/not-on`, { platform: 'spotify', absent: true }), params(A1))).status, 409)
    assert.equal((await notOn.POST(post(`/api/artists/${A1}/not-on`, { platform: 'tidal', absent: true }), params(A1))).status, 400)
    assert.equal(linked.calls.length, 1, 'an unknown service never reaches the database')
  } finally { linked.restore() }
  reset('member')
  const member = withRpc({ data: { status: 'saved' }, error: null })
  try {
    assert.equal((await notOn.POST(post(`/api/artists/${A1}/not-on`, { platform: 'spotify', absent: true }), params(A1))).status, 403)
    assert.equal(member.calls.length, 0)
  } finally { member.restore() }
})

test('the Spotify dialog offers the mark only to whoever manages artists, for an unlinked artist, and stops searching on its own once marked', () => {
  const ui = readFileSync(new URL('../../components/ArtistSpotifyDialog.tsx', import.meta.url), 'utf8')
  assert.match(ui, /\{!linked && mayManage && <NotOnPlatform artist=\{artist\} platform="spotify"/)
  assert.match(ui, /autoSearch=\{!artist\.spotify_absent\}/)
  assert.doesNotMatch(ui, /spotify_absent[^\n]*is_active|is_active[^\n]*spotify_absent/, 'the mark never touches tracking')
})
