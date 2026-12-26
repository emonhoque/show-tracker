// The daily run that reads artists' Spotify pictures again: what it stores, when it stops, what it records, and its route. Spotify and the
// database are stand-ins; which artists are due and what may be overwritten is tests/db/features/artist-pictures-database.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t } from '../helpers/app/apple-music-release-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { refreshArtistPictures } = await import('../../lib/artist-pictures.server.ts')
const { SpotifyError } = await import('../../lib/spotify.ts')
const route = await import('../../app/api/cron/artist-pictures/route.ts')

const failure = (status) => new SpotifyError({ kind: status ? 'status' : 'timeout', status }, 'catalog')
const artist = (n, image = `https://i.scdn.co/image/old${n}`) => ({ id: `artist-${n}`, spotify_id: `spotify-${n}`, image_url: image })

/** One run over `due`; `spotify` answers a picture address, null for none, or an error to throw. */
async function run(due, spotify, { configured = true, busy = false, broken = null, tick = 0 } = {}) {
  const calls = [], asked = [], pauses = []
  let time = 0
  const db = { async rpc(name, args) {
    calls.push([name, args])
    if (name === broken) return { data: null, error: { code: 'XX000' } }
    if (name === 'start_job_run') return { data: busy ? null : 'run-1', error: null }
    if (name === 'artist_pictures_due') return { data: due, error: null }
    if (name === 'record_artist_picture') return { data: args.p_image && args.p_image !== args.p_expected ? 'changed' : 'unchanged', error: null }
    if (name === 'finish_job_run') return { data: true, error: null }
    throw new Error(`unexpected ${name}`)
  } }
  const result = await refreshArtistPictures(db, {
    configured, clock: () => time, pause: async (ms) => { pauses.push(ms) },
    fetchArtist: async (id, signal) => {
      assert.ok(signal instanceof AbortSignal, 'every request can be ended by the run')
      asked.push(id)
      time += tick
      const answer = spotify(id)
      if (answer instanceof Error) throw answer
      return { id, name: 'A new name', images: answer ? [{ url: answer }, { url: 'https://i.scdn.co/image/smaller' }] : [] }
    },
  })
  const named = (name) => calls.filter(([call]) => call === name).map(([, args]) => args)
  return { result, asked, pauses, stored: named('record_artist_picture'), finished: named('finish_job_run')[0], calls }
}

test('each due artist is read once and handed back with what it was asked for with; the name is never part of it', async () => {
  const seen = await run([artist(1), artist(2), artist(3, null)], (id) => ({ 'spotify-1': 'https://i.scdn.co/image/new1', 'spotify-2': 'https://i.scdn.co/image/old2', 'spotify-3': null }[id]))
  assert.deepEqual(seen.result, { status: 'succeeded', checked: 3, changed: 1, gone: 0, failed: 0, left: 0 })
  assert.deepEqual(seen.stored, [
    { p_artist_id: 'artist-1', p_spotify_id: 'spotify-1', p_expected: 'https://i.scdn.co/image/old1', p_image: 'https://i.scdn.co/image/new1' },
    { p_artist_id: 'artist-2', p_spotify_id: 'spotify-2', p_expected: 'https://i.scdn.co/image/old2', p_image: 'https://i.scdn.co/image/old2' },
    { p_artist_id: 'artist-3', p_spotify_id: 'spotify-3', p_expected: null, p_image: null },
  ])
  assert.equal(seen.pauses.length, 2, 'a pause between artists')
  assert.deepEqual(seen.finished, { p_id: 'run-1', p_status: 'succeeded', p_summary: { checked: 3, changed: 1, gone: 0, failed: 0, left: 0 }, p_error: null })
})

test('an artist Spotify no longer has keeps the stored picture and counts as read', async () => {
  const seen = await run([artist(1), artist(2)], (id) => (id === 'spotify-1' ? failure(404) : 'https://i.scdn.co/image/old2'))
  assert.deepEqual(seen.result, { status: 'succeeded', checked: 2, changed: 0, gone: 1, failed: 0, left: 0 })
  assert.equal(seen.stored[0].p_image, null)
})

test('one failure is passed over and stays due; three in a row or a busy Spotify end the run', async () => {
  const one = await run([artist(1), artist(2)], (id) => (id === 'spotify-1' ? failure(500) : 'https://i.scdn.co/image/new2'))
  assert.deepEqual([one.result.status, one.result.checked, one.result.failed], ['succeeded', 1, 1])
  assert.deepEqual(one.stored.map((call) => call.p_artist_id), ['artist-2'], 'nothing is recorded for the one that failed')

  const down = await run([1, 2, 3, 4, 5].map((n) => artist(n)), () => failure())
  assert.deepEqual([down.result.status, down.result.error, down.asked.length, down.result.left], ['failed', 'spotify_not_answering', 3, 2])
  assert.equal(down.finished.p_error, 'spotify_not_answering')

  const busy = await run([artist(1), artist(2)], () => failure(429))
  assert.deepEqual([busy.result.status, busy.result.error, busy.asked.length, busy.stored.length], ['failed', 'spotify_busy', 1, 0])
})

test('the run ends itself in time and leaves the rest for the next day', async () => {
  const seen = await run([1, 2, 3, 4].map((n) => artist(n)), () => 'https://i.scdn.co/image/new', { tick: 21_000 })
  assert.deepEqual([seen.result.status, seen.asked.length, seen.result.left], ['succeeded', 2, 2])
})

test('a run beside another, without Spotify credentials, or with a database that fails says so and asks nothing', async () => {
  const busy = await run([artist(1)], () => null, { busy: true })
  assert.deepEqual([busy.result.status, busy.calls.length], ['busy', 1])
  const off = await run([artist(1)], () => null, { configured: false })
  assert.deepEqual([off.result.status, off.asked.length, off.finished.p_status, off.finished.p_error], ['skipped', 0, 'skipped', 'spotify_not_set_up'])
  const broken = await run([artist(1)], () => null, { broken: 'artist_pictures_due' })
  assert.deepEqual([broken.result.status, broken.finished.p_error], ['failed', 'database_error'])
})

test('the route takes the job secret and nothing else, before any database client exists', async () => {
  const call = (headers) => route.POST(new NextRequest('http://localhost/api/cron/artist-pictures', { method: 'POST', headers }))
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: process.env.CRON_SECRET }]) {
    reset()
    assert.equal((await call(headers)).status, 401)
    assert.equal(t().serviceClients, 0)
    assert.deepEqual(t().fetches, [])
  }
  reset()
  t().rpc = (name) => (name === 'start_job_run' ? { data: null, error: null } : assert.fail(name))
  const response = await call({ authorization: `Bearer ${process.env.CRON_SECRET}` })
  assert.deepEqual([response.status, (await response.json()).status, t().serviceClients, route.maxDuration], [200, 'busy', 1, 60])
})
