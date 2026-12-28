// Artist Management: the directory model, its route and its page. Nothing here reaches Supabase: it is stubbed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SP1, SPOTIFY_IMG, SP2, reset, rows, artistRow, A1, A2 } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

// ---- Artist Management ------------------------------------------------------------------------------------------------

const directory = await import('../../lib/artist-directory.ts')
const directoryRoute = await import('../../app/api/artists/directory/route.ts')
const dir = (id, name, over = {}) => ({
  id, slug: name.toLowerCase().replace(/\W+/g, '-'), artist_name: name, disambiguation: null, spotify_id: null, spotify_url: null,
  image_url: null, is_active: false, created_at: '2027-01-01T00:00:00Z', show_count: 0, release_count: 0, ...over,
})

test('model: filters are independent and combine, search ignores accents and case, and duplicate hints are read-only name matches', () => {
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

test('model: counts that could not be read sort last and read "not available", never zero', () => {
  const list = [dir('1', 'A', { show_count: null }), dir('2', 'B', { show_count: 0 }), dir('3', 'C', { show_count: 7 })]
  assert.deepEqual(directory.sortArtists(list, 'shows').map((a) => a.id), ['3', '2', '1'])
  assert.deepEqual(directory.sortArtists(list, 'name').map((a) => a.id), ['1', '2', '3'])
  assert.equal(directory.countText(null, 'show'), 'show count not available')
  assert.equal(directory.countText(0, 'show'), '0 shows')
  assert.equal(directory.countText(1, 'release'), '1 release')
  assert.equal(directory.countText(2, 'release'), '2 releases')
})

test('route: administrators only, no write, and unreadable counts come back null rather than zero', async () => {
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

test('page: the section is administration-only, uses the shared layout and reuses the link dialog, edit dialog and Music tracking routes', () => {
  const page = readFileSync(new URL('../../app/profile/settings/admin/artists/page.tsx', import.meta.url), 'utf8')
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

test('model: an artist marked as not on a service is not listed as missing that link, and is as before everywhere else (FT-0383)', () => {
  const list = [
    { id: 'marked', artist_name: 'Marked', apple_music_absent: true, soundcloud_absent: true, is_active: false },
    { id: 'open', artist_name: 'Open', is_active: false },
    { id: 'nowhere', artist_name: 'Nowhere', spotify_absent: true, apple_music_absent: true, soundcloud_absent: true, is_active: false },
  ]
  const run = (filter) => directory.filterArtists(list, { search: '', filters: new Set([filter]) }, new Map()).map((a) => a.id).sort()
  assert.deepEqual(run('apple-unlinked'), ['open'])
  assert.deepEqual(run('soundcloud-unlinked'), ['open'])
  assert.deepEqual(run('unlinked'), ['marked', 'open'], 'Spotify has a mark of its own')
  // Marked on all three: somebody looked, so nothing is missing (as in Data Management).
  assert.deepEqual(run('no-streaming'), ['marked', 'open'])
  assert.deepEqual(run('nowhere'), ['nowhere'])
})
