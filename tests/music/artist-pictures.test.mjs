// The unified Spotify metadata refresh worker (FT-0414, extending FT-0396): artists, releases, and Top Picks
// references, rate limits vs QUOTA_EXCEEDED, consecutive failures, 404/400 "no longer at Spotify", time budget
// interruption, retry_failed, waiting window enforcement, and the cron route. Spotify and the database are stand-ins;
// database constraints, triggers and privacy rules live in tests/db/features/spotify-refresh-database.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t } from '../helpers/app/apple-music-release-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const { quotaWaitSeconds, runSpotifyRefresh } = await import('../../lib/spotify-refresh.server.ts')
const { SpotifyError } = await import('../../lib/spotify.ts')
const route = await import('../../app/api/cron/artist-pictures/route.ts')

const sp = (c) => c.repeat(22)
const failure = (status, { quotaExceeded = false, retryAfter, kind } = {}) =>
  new SpotifyError({ kind: kind ?? (status === 429 ? 'rate_limited' : status === 404 ? 'not_found' : status ? 'unavailable' : 'timeout'), status, retryAfter, quotaExceeded }, 'catalog')

const artistItem = (n, image = `https://i.scdn.co/image/old${n}`) => ({
  kind: 'artist', id: `artist-${n}`, spotify_id: sp(String(n)), image_url: image, artist_name: `Artist ${n}`,
})
const releaseItem = (n) => ({
  kind: 'release', id: `release-${n}`, spotify_id: sp(String.fromCharCode(96 + n)), name: `Old Release ${n}`,
  release_type: 'single', release_date: '2026-01-01', total_tracks: 1, image_url: 'https://i.scdn.co/image/rel0', artists: [],
})
const refItem = (n, refKind = 'track') => ({
  kind: 'reference', id: `ref-${n}`, spotify_id: sp(String.fromCharCode(108 + n)), ref_kind: refKind,
  artist_name: `Old Pick ${n}`, name: refKind === 'artist' ? null : 'Old Credit', image_url: 'https://i.scdn.co/image/ref0',
})

async function run(items, {
  trigger = 'scheduled',
  retryFailed = false,
  configured = true,
  beginStatus = 'started',
  pausedUntil = null,
  pauseReason = null,
  broken = null,
  tick = 0,
  startNow = Date.parse('2026-12-31T15:00:00Z'),
  onArtist = (id) => ({ id, name: 'Artist 1', images: [{ url: 'https://i.scdn.co/image/new1' }] }),
  onAlbum = (id) => ({
    id, name: 'Updated Release', album_type: 'ep', release_date: '2026-02', total_tracks: 4,
    external_urls: { spotify: `https://open.spotify.com/album/${id}` },
    images: [{ url: 'https://i.scdn.co/image/newrel' }],
    artists: [{ id: sp('a'), name: 'Artist One' }],
  }),
  onItem = () => ({ name: 'Updated Track', artists: [{ name: 'Artist One' }, { name: 'Artist Two' }], images: [{ url: 'https://i.scdn.co/image/newref' }] }),
} = {}) {
  const calls = [], pauses = [], asked = []
  let time = startNow
  const db = {
    async rpc(name, args) {
      calls.push([name, args])
      if (name === broken) return { data: null, error: { code: 'XX000' } }
      if (name === 'spotify_refresh_begin') {
        if (beginStatus !== 'started') return { data: { status: beginStatus, paused_until: pausedUntil, pause_reason: pauseReason }, error: null }
        return { data: { status: 'started', run_id: 'run-1', items }, error: null }
      }
      if (name === 'record_spotify_artist_refresh' || name === 'record_spotify_release_refresh' || name === 'record_spotify_reference_refresh') {
        if (args.p_outcome === 'gone') return { data: 'gone', error: null }
        if (args.p_outcome === 'failed') return { data: 'failed', error: null }
        return { data: 'changed', error: null }
      }
      if (name === 'spotify_refresh_finish') return { data: true, error: null }
      throw new Error(`unexpected ${name}`)
    },
  }
  const result = await runSpotifyRefresh(db, {
    trigger, retryFailed, configured,
    clock: () => time,
    pause: async (ms) => { pauses.push(ms) },
    fetchArtist: async (id, signal) => {
      assert.ok(signal instanceof AbortSignal)
      asked.push(['artist', id])
      time += tick
      const ans = onArtist(id)
      if (ans instanceof Error) throw ans
      return ans
    },
    fetchAlbum: async (id, signal) => {
      assert.ok(signal instanceof AbortSignal)
      asked.push(['album', id])
      time += tick
      const ans = onAlbum(id)
      if (ans instanceof Error) throw ans
      return ans
    },
    fetchItem: async (kind, id, signal) => {
      assert.ok(signal instanceof AbortSignal)
      asked.push([kind, id])
      time += tick
      const ans = onItem(kind, id)
      if (ans instanceof Error) throw ans
      return ans
    },
  })
  const named = (name) => calls.filter(([call]) => call === name).map(([, args]) => args)
  return { result, asked, pauses, calls, named, finished: named('spotify_refresh_finish')[0] }
}

test('refreshes artists, releases (normalized dates) and Top Picks references without touching kept_at', async () => {
  const items = [artistItem(1), releaseItem(1), refItem(1, 'track'), refItem(2, 'artist')]
  const seen = await run(items, {
    onArtist: (id) => ({ id, name: 'Artist 1 Renamed', images: [{ url: 'https://i.scdn.co/image/new1' }] }),
  })
  assert.deepEqual(seen.result, { status: 'succeeded', checked: 4, changed: 4, gone: 0, failed: 0, left: 0, requests: 4 })
  assert.equal(seen.pauses.length, 3)
  assert.equal(seen.named('record_spotify_artist_refresh')[0].p_spotify_name, 'Artist 1 Renamed')
  assert.equal(seen.named('record_spotify_release_refresh')[0].p_release_date, '2026-02-01')
  assert.equal(seen.named('record_spotify_reference_refresh')[0].p_artists, 'Artist One, Artist Two')
  assert.equal(seen.named('record_spotify_reference_refresh')[1].p_artists, null)
  assert.deepEqual(seen.finished.p_stats, {
    artists_checked: 1, artists_changed: 1, releases_checked: 1, releases_changed: 1,
    references_checked: 2, references_changed: 2, gone_count: 0, failed_count: 0,
  })
})

test('fix stats: artist reference increments references_checked, not artists_checked', async () => {
  const seen = await run([refItem(2, 'artist')])
  assert.equal(seen.finished.p_stats.references_checked, 1)
  assert.equal(seen.finished.p_stats.artists_checked, 0)
})

test('404/400 "no longer at Spotify" keeps stored data and is counted apart from failures', async () => {
  const seen = await run([artistItem(1), releaseItem(1)], {
    onArtist: () => failure(404),
  })
  assert.deepEqual([seen.result.status, seen.result.checked, seen.result.gone, seen.result.failed], ['succeeded', 2, 1, 0])
  assert.equal(seen.named('record_spotify_artist_refresh')[0].p_outcome, 'gone')
  assert.equal(seen.finished.p_stats.gone_count, 1)
})

test('one failure is recorded and passed over; three consecutive failures end the run', async () => {
  const one = await run([artistItem(1), releaseItem(1)], { onArtist: () => failure(500) })
  assert.deepEqual([one.result.status, one.result.checked, one.result.failed, one.result.left], ['succeeded', 1, 1, 0])
  assert.equal(one.named('record_spotify_artist_refresh')[0].p_outcome, 'failed')

  const down = await run([1, 2, 3, 4, 5].map((n) => artistItem(n)), { onArtist: () => failure(503) })
  assert.deepEqual([down.result.status, down.result.error, down.asked.length, down.result.failed, down.result.left], ['failed', 'spotify_not_answering', 3, 3, 2])
  assert.equal(down.finished.p_error, 'spotify_not_answering')
})

test('rate limit (429) vs QUOTA_EXCEEDED: stops immediately and sets the appropriate wait window', async () => {
  const rateLimited = await run([artistItem(1), releaseItem(1)], {
    onArtist: () => failure(429, { retryAfter: 120 }),
  })
  assert.deepEqual([rateLimited.result.status, rateLimited.result.error, rateLimited.result.pauseReason, rateLimited.asked.length], ['failed', 'spotify_busy', 'rate_limited', 1])
  assert.equal(rateLimited.finished.p_pause_seconds, 120)
  assert.equal(rateLimited.finished.p_pause_reason, 'rate_limited')
  const longWait = await run([artistItem(1)], { onArtist: () => failure(429, { retryAfter: 259_200 }) })
  assert.equal(longWait.finished.p_pause_seconds, 259_200)

  const quota = await run([artistItem(1), releaseItem(1)], {
    onArtist: () => failure(429, { quotaExceeded: true }),
    startNow: Date.parse('2026-12-31T20:00:00Z'),
  })
  assert.deepEqual([quota.result.status, quota.result.error, quota.result.pauseReason, quota.asked.length], ['failed', 'spotify_quota_exceeded', 'quota_exceeded', 1])
  assert.equal(quota.finished.p_pause_reason, 'quota_exceeded')
  assert.ok(quota.finished.p_pause_seconds >= 3600)

  const nyNoon = Date.parse('2026-12-31T17:00:00Z') // 12:00 EST -> ~12h 5m until next NY day
  const wait = quotaWaitSeconds(nyNoon)
  assert.ok(wait > 12 * 3600 && wait < 12.2 * 3600, `expected ~12h wait, got ${wait}`)
  // The clocks move forward between this afternoon and tomorrow in New York.
  const beforeSpringChange = Date.parse('2026-03-08T04:00:00Z')
  assert.equal(quotaWaitSeconds(beforeSpringChange), 3900)
  const springChange = Date.parse('2026-03-08T05:00:00Z')
  assert.equal(quotaWaitSeconds(springChange), 23 * 3600 + 300)
  assert.equal(quotaWaitSeconds(nyNoon, 259_200), 259_200)
})

test('credential refusal stops immediately without marking items gone', async () => {
  const seen = await run([artistItem(1), releaseItem(1)], {
    onArtist: () => failure(401, { kind: 'rejected' }),
  })
  assert.deepEqual([seen.result.status, seen.result.error, seen.asked.length, seen.named('record_spotify_artist_refresh').length], ['failed', 'spotify_credentials', 1, 0])
})

test('time budget interruption leaves unreached items due with accurate left count', async () => {
  const seen = await run([1, 2, 3, 4].map((n) => artistItem(n)), { tick: 21_000 })
  assert.deepEqual([seen.result.status, seen.asked.length, seen.result.checked, seen.result.left], ['succeeded', 2, 2, 2])
})

test('disabled, busy, waiting, unconfigured, or database error handle safely without hitting Spotify', async () => {
  const disabled = await run([artistItem(1)], { beginStatus: 'disabled' })
  assert.deepEqual([disabled.result.status, disabled.asked.length, disabled.calls.length], ['disabled', 0, 1])

  const busy = await run([artistItem(1)], { beginStatus: 'busy' })
  assert.deepEqual([busy.result.status, busy.asked.length, busy.calls.length], ['busy', 0, 1])

  const waiting = await run([artistItem(1)], { beginStatus: 'waiting', pausedUntil: '2027-01-01T05:05:00Z', pauseReason: 'quota_exceeded' })
  assert.deepEqual([waiting.result.status, waiting.result.pauseReason, waiting.asked.length, waiting.calls.length], ['waiting', 'quota_exceeded', 0, 1])

  const off = await run([artistItem(1)], { configured: false })
  assert.deepEqual([off.result.status, off.asked.length, off.finished.p_status, off.finished.p_error], ['skipped', 0, 'skipped', 'spotify_not_set_up'])

  const broken = await run([artistItem(1)], { broken: 'record_spotify_artist_refresh' })
  assert.deepEqual([broken.result.status, broken.finished.p_error], ['failed', 'database_error'])
})

test('cron route requires CRON_SECRET, fails closed, and maps run status cleanly', async () => {
  const call = (headers) => route.POST(new NextRequest('http://localhost/api/cron/artist-pictures', { method: 'POST', headers }))
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: process.env.CRON_SECRET }]) {
    reset()
    assert.equal((await call(headers)).status, 401)
    assert.equal(t().serviceClients, 0)
  }
  for (const [status, http] of [['disabled', 200], ['busy', 200], ['waiting', 200]]) {
    reset()
    t().rpc = (name) => (name === 'spotify_refresh_begin' ? { data: { status }, error: null } : assert.fail(name))
    const response = await call({ authorization: `Bearer ${process.env.CRON_SECRET}` })
    assert.deepEqual([response.status, (await response.json()).status, t().serviceClients, route.maxDuration], [http, status, 1, 60])
  }
})
