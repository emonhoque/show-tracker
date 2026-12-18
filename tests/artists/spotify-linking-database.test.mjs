// Linking an artist that was added without a Spotify profile (FT-0123). The linking library runs against the real
// migrations in PGlite, reached through the Demo Mode PostgREST translation, on a signed-in session: column grants, row
// policies and the identity guard trigger decide, as they would live. Spotify is a local double.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({
  resolve(specifier, context, nextResolve) {
    return stubResolution({ 'server-only': 'export {}' }, specifier) ?? nextResolve(specifier, context)
  },
})

const { buildSnapshot } = await import('../../demo/build-snapshot.mjs')
const { emptyJournal } = await import('../../lib/demo/journal.ts')
const { DEMO_ROLES } = await import('../../lib/demo/accounts.ts')
const { linkArtistToSpotify } = await import('../../lib/artist-spotify.ts')
const { filterArtists } = await import('../../lib/artist-directory.ts')

const SPOTIFY_ID = 'L'.repeat(22)
const IMAGE = 'https://i.scdn.co/image/linked-artist'
const UPLOAD = 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/artists/upload.jpg'

let workDir
let previousDir
let engine
let journal = emptyJournal()

const session = (role, sub) => createClient('https://linking.show-tracker.invalid', 'fixture-key', {
  global: {
    fetch: async (input, init = {}) => {
      const result = await engine.executeRest({
        method: (init.method ?? 'GET').toUpperCase(),
        url: new URL(String(input)),
        headers: new Headers(init.headers),
        body: init.body ? JSON.parse(init.body) : null,
        role,
        claims: sub ? { sub, role, aud: 'authenticated', aal: 'aal1', amr: [{ method: 'password', timestamp: 0 }] } : null,
        journal,
      })
      journal = result.journal
      return result.response
    },
  },
})
const admin = () => session('authenticated', DEMO_ROLES.admin.id)
const member = () => session('authenticated', DEMO_ROLES.member.id)

const spotify = { fetchArtist: async (id) => ({ id, name: 'Manual Act', images: [{ url: IMAGE }] }), configured: true }
const request = (artist, extra = {}) => ({ spotify_id: SPOTIFY_ID, expected_spotify_id: artist.spotify_id, expected_image_url: artist.image_url, ...extra })

async function addUnlinked(name, image = null) {
  const { data, error } = await member().from('artists').insert({ artist_name: name, is_active: false, image_url: image }).select('*').single()
  assert.equal(error, null)
  return data
}
const read = async (id) => (await admin().from('artists').select('*').eq('id', id).single()).data

before(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'st-spotify-linking-'))
  await buildSnapshot({ outDir: join(workDir, 'demo', '.build') })
  previousDir = process.cwd()
  process.chdir(workDir)
  engine = await import('../../lib/demo/engine.ts')
})

after(async () => {
  await engine?.closeDemoDatabase()
  if (previousDir) process.chdir(previousDir)
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

test('an administrator links a manually added artist', async () => {
  journal = emptyJournal()
  const artist = await addUnlinked('Manual Act')
  assert.equal(artist.spotify_id, null)

  const linked = await linkArtistToSpotify(admin(), artist.id, request(artist), spotify)
  assert.equal(linked.ok, true, JSON.stringify(linked))
  const row = await read(artist.id)
  assert.equal(row.spotify_id, SPOTIFY_ID)
  assert.equal(row.spotify_url, `https://open.spotify.com/artist/${SPOTIFY_ID}`)
  assert.equal(row.image_url, IMAGE)
  assert.equal(row.artist_name, 'Manual Act')
  assert.equal(row.slug, artist.slug, 'the address does not change')
  assert.equal(row.is_active, false, 'linking never starts release tracking')

  const directory = (await admin().from('artists').select('*')).data
  const unlinked = filterArtists(directory, { search: '', filters: new Set(['unlinked']) }, new Map())
  assert.equal(unlinked.some((other) => other.id === artist.id), false, 'it leaves the "Not linked to Spotify" list')
})

test('a member links a manually added artist (DEC-641, MIG-081)', async () => {
  journal = emptyJournal()
  const artist = await addUnlinked('Member Linked Act')
  const linked = await linkArtistToSpotify(member(), artist.id, request(artist), spotify)
  assert.equal(linked.ok, true, JSON.stringify(linked))
  const row = await read(artist.id)
  assert.equal(row.spotify_id, SPOTIFY_ID)
  assert.equal(row.spotify_url, `https://open.spotify.com/artist/${SPOTIFY_ID}`)
})

test('an uploaded image survives linking unless replacing it is approved', async () => {
  journal = emptyJournal()
  const artist = await addUnlinked('Uploaded Art Act', UPLOAD)
  const linked = await linkArtistToSpotify(admin(), artist.id, request(artist), spotify)
  assert.equal(linked.ok, true, JSON.stringify(linked))
  assert.equal(linked.artwork, 'kept-upload')
  assert.equal((await read(artist.id)).image_url, UPLOAD)
})

test('a second artist cannot take the same profile, and nothing is merged', async () => {
  journal = emptyJournal()
  const first = await addUnlinked('Manual Act')
  assert.equal((await linkArtistToSpotify(admin(), first.id, request(first), spotify)).ok, true)
  const second = await addUnlinked('Manual Act Again')
  const result = await linkArtistToSpotify(admin(), second.id, request(second), spotify)
  assert.equal(result.ok, false)
  assert.equal(result.status, 409)
  assert.equal(result.holder.id, first.id)
  assert.equal((await read(second.id)).spotify_id, null)
})
