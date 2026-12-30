// The release refresh guard (FT-0151): a tracked artist is read from Spotify at most once per cooldown, by one request at
// a time. The route runs against the real migrations in PGlite, reached through the Demo Mode PostgREST translation, so the
// conditional updates that make the claim are the SQL the database really evaluates. Spotify is a local double.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server.js'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

process.env.SPOTIFY_CLIENT_ID = 'fixture-client'
process.env.SPOTIFY_CLIENT_SECRET = 'fixture-secret'

registerHooks({
  resolve(specifier, context, nextResolve) {
    return stubResolution({ 'server-only': 'export {}' }, specifier) ?? nextResolve(specifier, context)
  },
})

const { buildSnapshot } = await import('../../demo/build-snapshot.mjs')
const { emptyJournal } = await import('../../lib/demo/journal.ts')
const { claimRefresh, releaseClaim, refreshWaitSeconds, REFRESH_COOLDOWN_SECONDS } = await import('../../lib/release-refresh.ts')

const BASE = 'https://refresh.show-tracker.invalid'
const HOUR_AGO = () => new Date(Date.now() - 60 * 60 * 1000).toISOString()

let workDir
let previousDir
let engine
let route
let journal = emptyJournal()
let client

// Statements run one at a time, each atomic, so requests that overlap interleave between statements as they would live.
let queue = Promise.resolve()
// `rowLimit` stands for the service's own cap on the rows one read returns.
let rowLimit = Infinity
/** A table whose writes fail. */
let databaseDown = null
const databaseFetch = (input, init = {}) => {
  const task = queue.then(async () => {
    const url = new URL(String(input))
    if (init.method === 'POST' && url.pathname.endsWith(`/${databaseDown}`)) return Response.json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 })
    if ((init.method ?? 'GET') === 'GET' && Number(url.searchParams.get('limit') ?? Infinity) > rowLimit) url.searchParams.set('limit', String(rowLimit))
    const result = await engine.executeRest({
      method: (init.method ?? 'GET').toUpperCase(),
      url,
      headers: new Headers(init.headers),
      body: init.body ? JSON.parse(init.body) : null,
      role: 'service_role',
      claims: null,
      journal,
    })
    journal = result.journal
    return result.response
  })
  queue = task.catch(() => {})
  return task
}

// The Spotify double: which artists were asked for, and which answers fail.
let asked = []
let failing = new Map()
/** What an artist's catalog holds; nothing unless a test says so. */
let catalogs = new Map()
const realFetch = globalThis.fetch
const realError = console.error

before(async () => {
  workDir = mkdtempSync(join(tmpdir(), 'st-refresh-guard-'))
  await buildSnapshot({ outDir: join(workDir, 'demo', '.build') })
  previousDir = process.cwd()
  process.chdir(workDir)
  engine = await import('../../lib/demo/engine.ts')
  // Registered after the snapshot build, whose own hook also replaces the admin client and would take precedence.
  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'next/server') return nextResolve('next/server.js', context)
      return stubResolution({
        // The membership probe is covered in tests/administration/active-member.test.mjs; here the session stands for an active member.
        '@/lib/active-member.server': "import { getAuthenticatedUser } from '@/lib/supabase/server'; export const getActiveMember = () => getAuthenticatedUser()",
        '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.refreshGuardSession',
        '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => globalThis.refreshGuardClient',
      }, specifier) ?? nextResolve(specifier, context)
    },
  })
  route = await import('../../app/api/releases/route.ts')
  client = createClient(BASE, 'fixture-secret-key', { global: { fetch: databaseFetch } })
  globalThis.refreshGuardClient = client
  globalThis.fetch = async (url) => {
    const text = String(url)
    if (text.includes('/api/token')) return Response.json({ access_token: 'fixture-token', expires_in: 3600 })
    const id = text.match(/\/v1\/artists\/([^/]+)\/albums/)?.[1]
    assert.ok(id, `only the album endpoint is called: ${text}`)
    asked.push(id)
    return failing.has(id) ? new Response('no', { status: failing.get(id) }) : Response.json({ items: catalogs.get(id) ?? [] })
  }
  console.error = () => {}
})

after(async () => {
  globalThis.fetch = realFetch
  console.error = realError
  await engine?.closeDemoDatabase()
  if (previousDir) process.chdir(previousDir)
  if (workDir) rmSync(workDir, { recursive: true, force: true })
})

beforeEach(async () => {
  journal = emptyJournal()
  asked = []
  failing = new Map()
  catalogs = new Map()
  rowLimit = Infinity
  databaseDown = null
  globalThis.refreshGuardSession = { user: { id: 'fixture-member' } }
  // Every tracked artist starts an hour stale.
  const { error } = await client.from('artists').update({ last_checked: HOUR_AGO() }).eq('is_active', true)
  assert.equal(error, null)
})

const tracked = async () => {
  const { data, error } = await client.from('artists').select('*').eq('is_active', true).order('artist_name')
  assert.equal(error, null)
  return data
}
const stamps = async () => Object.fromEntries((await tracked()).map((artist) => [artist.id, artist.last_checked]))
const post = (body = {}) => route.POST(new NextRequest('http://localhost/api/releases', {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
}))

test('two overlapping claims never take the same artist', async () => {
  const artists = await tracked()
  assert.ok(artists.length > 5, 'the fixture tracks several artists')
  const [first, second] = await Promise.all([claimRefresh(client, artists), claimRefresh(client, artists)])
  assert.equal(first.error, null)
  assert.equal(second.error, null)
  assert.equal(first.claimed.length + second.claimed.length, artists.length)
  assert.deepEqual(first.claimed.filter((artist) => second.claimed.some((other) => other.id === artist.id)), [])
})

test('a just-added artist is due although its insert default is inside the cooldown', async () => {
  const added = await client.from('artists').insert({ artist_name: 'Fresh Signal', spotify_id: 'F'.repeat(22), is_active: true }).select('*').single()
  assert.equal(added.error, null)
  assert.equal(added.data.last_checked, added.data.created_at, 'both columns take the insert default')
  assert.equal(refreshWaitSeconds(added.data), 0)

  const artists = await tracked()
  const [first, second] = await Promise.all([claimRefresh(client, artists), claimRefresh(client, artists)])
  const taken = [...first.claimed, ...second.claimed].filter((artist) => artist.id === added.data.id)
  assert.equal(taken.length, 1, 'taken once, by one of the two')
})

test('a claim takes only the artists it was given', async () => {
  const artists = await tracked()
  const before = await stamps()
  const chosen = artists.slice(0, 3)
  const claim = await claimRefresh(client, chosen)
  assert.deepEqual(claim.claimed.map((artist) => artist.id), chosen.map((artist) => artist.id))
  const after = await stamps()
  for (const artist of artists) {
    const taken = chosen.some((other) => other.id === artist.id)
    assert.equal(after[artist.id] !== before[artist.id], taken, artist.artist_name)
  }
})

test('a claim over more artists than one batch takes each of them', async () => {
  const rows = Array.from({ length: 230 }, (_, index) => ({ artist_name: `Batch ${index}`, spotify_id: `B${String(index).padStart(21, '0')}`, is_active: true, last_checked: HOUR_AGO() }))
  assert.equal((await client.from('artists').insert(rows)).error, null)
  const artists = await tracked()
  const claim = await claimRefresh(client, artists)
  assert.equal(claim.error, null)
  assert.equal(claim.claimed.length, artists.length)
})

test('a full refresh reaches the artists past the row limit of one read', async () => {
  const count = (await tracked()).length
  rowLimit = 3
  assert.ok(count > rowLimit, 'the fixture tracks more artists than one read returns')
  const response = await post()
  assert.equal(response.status, 200)
  assert.equal((await response.json()).totalArtists, count)
  assert.equal(new Set(asked).size, count)
})

test('releasing a claim restores the earlier check time and never overwrites a newer one', async () => {
  const [artist] = await tracked()
  const claim = await claimRefresh(client, [artist])
  assert.equal(claim.claimed.length, 1)
  await releaseClaim(client, artist, claim.stamp)
  assert.equal((await stamps())[artist.id], artist.last_checked)

  const again = await claimRefresh(client, [artist])
  const newer = new Date(Date.now() + 1000).toISOString()
  await client.from('artists').update({ last_checked: newer }).eq('id', artist.id)
  await releaseClaim(client, artist, again.stamp)
  assert.equal(Date.parse((await stamps())[artist.id]), Date.parse(newer))
})

test('a second full refresh inside the cooldown answers 429 and asks Spotify nothing', async () => {
  const count = (await tracked()).length
  const first = await post()
  assert.equal(first.status, 200)
  assert.equal((await first.json()).totalArtists, count)
  assert.equal(asked.length, count)

  const second = await post()
  assert.equal(second.status, 429)
  const retry = Number(second.headers.get('retry-after'))
  assert.ok(retry > 0 && retry <= REFRESH_COOLDOWN_SECONDS, String(retry))
  assert.equal((await second.json()).retryAfterSeconds, retry)
  assert.equal(asked.length, count)
})

test('full refreshes at the same moment read each artist once', async () => {
  const count = (await tracked()).length
  const responses = await Promise.all([post(), post(), post()])
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 429, 429])
  assert.equal(asked.length, count)
  assert.equal(new Set(asked).size, count)
})

test('the single-artist refresh follows the same cooldown', async () => {
  const [artist] = await tracked()
  assert.equal((await post({ artistId: artist.id })).status, 200)
  assert.equal((await post({ artistId: artist.id })).status, 429)
  assert.deepEqual(asked, [artist.spotify_id])
})

test('a failed artist keeps its earlier check time and can be tried again', async () => {
  const [artist] = await tracked()
  const before = (await stamps())[artist.id]
  failing.set(artist.spotify_id, 500)
  assert.equal((await post({ artistId: artist.id })).status, 500)
  assert.equal((await stamps())[artist.id], before)
  failing.clear()
  assert.equal((await post({ artistId: artist.id })).status, 200)
})

test('a Spotify rate limit ends the run and gives the untried artists back', async () => {
  const artists = await tracked()
  const before = await stamps()
  artists.forEach((artist) => failing.set(artist.spotify_id, 429))
  const body = await (await post()).json()
  assert.equal(asked.length, 1)
  assert.equal(body.stoppedEarly, true)
  assert.equal(body.totalArtists, 1)
  assert.equal(body.skippedArtists, artists.length - 1)
  assert.deepEqual(await stamps(), before)
})

test('repeated failures end the run after five artists', async () => {
  const artists = await tracked()
  const before = await stamps()
  artists.forEach((artist) => failing.set(artist.spotify_id, 500))
  const body = await (await post()).json()
  assert.equal(asked.length, 5)
  assert.equal(body.stoppedEarly, true)
  assert.deepEqual(body.results.map((result) => result.status), Array(5).fill('error'))
  assert.deepEqual(await stamps(), before)
})

test('a refresh that runs out of time gives back every artist it did not reach, and calls none of them failed', async (t) => {
  const before = await stamps()
  const count = Object.keys(before).length
  // The limit of the whole refresh is the longest one; the others keep their own time.
  const stop = new AbortController()
  const realTimeout = AbortSignal.timeout.bind(AbortSignal)
  const limits = []
  t.mock.method(AbortSignal, 'timeout', (ms) => { limits.push(ms); return ms > 60_000 ? stop.signal : realTimeout(ms) })
  const answering = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (asked.length === 2) { stop.abort(); throw init.signal.reason }
    return answering(url)
  })

  const response = await post()
  assert.equal(response.status, 200)
  const body = await response.json()
  assert.equal(body.stoppedEarly, true)
  assert.equal(body.totalArtists, 2)
  assert.equal(body.skippedArtists, count - 2)
  assert.deepEqual(body.results.filter((result) => result.status === 'error'), [])
  assert.ok(Math.max(...limits) < 300_000, 'it ends before the platform would end the request')

  const after = await stamps()
  assert.equal(Object.keys(before).filter((id) => after[id] !== before[id]).length, 2, 'only the two that were read count as checked')
})

test('nobody signed out can claim an artist', async () => {
  globalThis.refreshGuardSession = { user: null }
  const before = await stamps()
  assert.equal((await post()).status, 401)
  assert.equal(asked.length, 0)
  assert.deepEqual(await stamps(), before)
})

const album = (id, extra = {}) => ({
  id, name: `Release ${id}`, album_type: 'single', release_date: new Date().toISOString().slice(0, 10), external_urls: { spotify: `https://open.spotify.com/album/${id}` },
  images: [{ url: `https://i.scdn.co/image/${id}`, height: 640, width: 640 }], total_tracks: 1, artists: [], ...extra,
})
const storedReleases = async (...ids) => (await client.from('releases').select('spotify_id, name, release_date, image_url').in('spotify_id', ids).order('spotify_id')).data

test('releases that were read but could not be stored do not count as checked, in a full refresh and for one artist', async () => {
  const before = await stamps()
  const [first] = await tracked()
  for (const artist of await tracked()) catalogs.set(artist.spotify_id, [album(`x${artist.spotify_id.slice(0, 8)}`)])
  databaseDown = 'releases'
  const answer = await (await post()).json()
  assert.equal(answer.results.every(({ status }) => status === 'error'), true)
  assert.equal(answer.stoppedEarly, true, 'the database is down: Spotify is not asked for everybody')
  assert.equal(asked.length, 5)
  assert.deepEqual(await stamps(), before)
  assert.equal((await post({ artistId: first.id })).status, 500)
  assert.deepEqual(await stamps(), before)
  databaseDown = null
  assert.equal((await post({ artistId: first.id })).status, 200, 'and it can be asked for again at once')
})

test('one incomplete release does not keep the others out, and an answer without a picture keeps the stored one', async () => {
  const [artist] = await tracked()
  const month = new Date().toISOString().slice(0, 7)
  catalogs.set(artist.spotify_id, [album('b1'), album('b2', { external_urls: undefined }), album('b3', { release_date: month }), album('b4', { name: null })])
  assert.equal((await post({ artistId: artist.id })).status, 200)
  assert.deepEqual((await storedReleases('b1', 'b2', 'b3', 'b4')).map((row) => [row.spotify_id, row.release_date]), [['b1', album('b1').release_date], ['b3', `${month}-01`]])

  await client.from('artists').update({ last_checked: HOUR_AGO() }).eq('id', artist.id)
  catalogs.set(artist.spotify_id, [album('b1', { images: [], name: 'Renamed' }), album('b3', { release_date: month, name: 'Also renamed' })])
  assert.equal((await post({ artistId: artist.id })).status, 200)
  assert.deepEqual((await storedReleases('b1', 'b3')).map((row) => [row.name, row.image_url]), [['Renamed', 'https://i.scdn.co/image/b1'], ['Also renamed', 'https://i.scdn.co/image/b3']])
})
