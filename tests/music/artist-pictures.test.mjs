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
const failure = (status, { quotaExceeded = false, retryAfter, kind, asked = 'catalog' } = {}) =>
  new SpotifyError({ kind: kind ?? (status === 429 ? 'rate_limited' : status === 404 ? 'not_found' : status ? 'unavailable' : 'timeout'), status, retryAfter, quotaExceeded }, asked)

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
  /** The SQLSTATE with which the database refuses a write, if it does. */
  refuse = () => null,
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
      const refusal = refuse(name, args)
      if (refusal !== null) return { data: null, error: { code: refusal, message: 'refused' } }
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

  const unapproved = await run([artistItem(1)], { trigger: 'administrator', beginStatus: 'not_approved' })
  assert.deepEqual([unapproved.result.status, unapproved.asked.length, unapproved.calls.length], ['not_approved', 0, 1])
})

const items5 = () => [releaseItem(1), artistItem(2), releaseItem(3), refItem(1), artistItem(4)]
/** Refuses what belongs to one item; `also` its failure note too. */
const refusing = (id, code, also = false) => (name, args) =>
  ([args.p_artist_id, args.p_release_id, args.p_reference_id].includes(id) && (also || args.p_outcome === 'ok') ? code : null)

test('a write the database refuses for one item is that item\'s failure: it is noted with its reason and the others go on', async (t) => {
  t.mock.method(console, 'error', () => {})
  for (const code of ['22008', '22023', '23514', '23505', '40001', '40P01', '55P03']) {
    for (const id of ['release-1', 'artist-2', 'ref-1']) {
      const seen = await run(items5(), { refuse: refusing(id, code) })
      assert.deepEqual([seen.result.status, seen.result.error, seen.asked.length, seen.result.checked, seen.result.failed, seen.result.left], ['succeeded', undefined, 5, 4, 1, 0], `${code} ${id}`)
      const noted = seen.calls.filter(([, args]) => args.p_outcome === 'failed').map(([, args]) => args.p_error_code)
      assert.deepEqual(noted, [`write_refused_${code.toLowerCase()}`])
      assert.equal(seen.finished.p_stats.failed_count, 1)
    }
  }
  // A release deleted while it was read: its failure cannot be noted either, and the rest still has its turn.
  const deleted = await run(items5(), { refuse: refusing('release-1', '23503', true) })
  assert.deepEqual([deleted.result.status, deleted.asked.length, deleted.result.checked, deleted.result.failed], ['succeeded', 5, 4, 1])
  const gone = await run(items5(), { onArtist: () => failure(404), refuse: refusing('artist-2', '23503', true) })
  assert.deepEqual([gone.result.status, gone.asked.length, gone.result.gone, gone.result.checked], ['succeeded', 5, 1, 4])
})

test('a fault of the database itself ends the run at once and the run says so', async (t) => {
  t.mock.method(console, 'error', () => {})
  // No connection, no function, no permission, no resources, a statement that took too long, a broken query.
  for (const code of ['', '08006', 'PGRST202', 'PGRST301', '42501', '42883', '42P01', '53300', '57014', '57P03', '58030', 'XX000']) {
    const seen = await run(items5(), { refuse: refusing('artist-2', code, true) })
    assert.deepEqual([seen.result.status, seen.result.error, seen.finished.p_error, seen.asked.length, seen.result.checked, seen.result.left], ['failed', 'database_error', 'database_error', 2, 1, 4], code || 'no code')
  }
  const broken = await run([artistItem(1)], { broken: 'record_spotify_artist_refresh' })
  assert.deepEqual([broken.result.status, broken.finished.p_error], ['failed', 'database_error'])
  // A failure that cannot be noted because the database is gone by then.
  const late = await run(items5(), { onArtist: () => failure(500), refuse: (_, args) => (args.p_outcome === 'failed' ? '08006' : null) })
  assert.deepEqual([late.result.status, late.result.error, late.asked.length], ['failed', 'database_error', 2])
})

test('a database that takes none of the items is at fault, whatever it says of each', async (t) => {
  t.mock.method(console, 'error', () => {})
  const seen = await run(items5(), { refuse: (_, args) => (args.p_outcome === 'ok' ? '23514' : null) })
  assert.deepEqual([seen.result.status, seen.result.error, seen.result.failed, seen.result.checked], ['failed', 'database_error', 5, 0])
  const many = Array.from({ length: 60 }, (_, index) => ({ ...artistItem(1), id: `artist-${index}` }))
  const mostly = await run(many, { refuse: (_, args) => (args.p_outcome === 'ok' && args.p_artist_id !== 'artist-0' ? '23514' : null) })
  assert.deepEqual([mostly.result.status, mostly.result.error, mostly.asked.length, mostly.result.failed], ['failed', 'too_many_failures', 21, 20])
})

test('answers Spotify gives but nobody can use fail one by one; only requests without an answer mean that Spotify is down', async () => {
  const unusable = await run([1, 2, 3, 4, 5].map((n) => releaseItem(n)), { onAlbum: (id) => ({ id, name: 'X', album_type: 'unknown', release_date: '2026' }) })
  assert.deepEqual([unusable.result.status, unusable.asked.length, unusable.result.failed, unusable.result.error], ['succeeded', 5, 5, undefined])
  // Two without an answer, one unusable, two without an answer: never three in a row.
  let n = 0
  const mixed = await run([1, 2, 3, 4, 5].map((index) => artistItem(index)), { onArtist: () => failure(...(++n === 3 ? [200, { kind: 'bad_response' }] : [503])) })
  assert.deepEqual([mixed.asked.length, mixed.result.failed, mixed.result.error], [5, 5, undefined])
})

test('a release date no calendar has is refused before the database is asked', async () => {
  for (const [given, stored] of [['0000', null], ['0000-00-00', null], ['2026-02-30', null], ['2026-13', null], ['2026-02-29', null], ['2028-02-29', '2028-02-29'], ['0001', '0001-01-01'], ['1999', '1999-01-01'], ['2026-07', '2026-07-01']]) {
    const seen = await run([releaseItem(1)], { onAlbum: (id) => ({ id, name: 'X', album_type: 'single', release_date: given }) })
    const [written] = seen.named('record_spotify_release_refresh')
    assert.deepEqual([written.p_outcome, written.p_release_date, written.p_error_code], stored ? ['ok', stored, null] : ['failed', null, 'spotify_bad_response'], given)
  }
})

test('the address that gives the access token can ask to wait too, and its failures are never an item\'s', async () => {
  const limited = await run(items5(), { onArtist: () => failure(429, { asked: 'token', retryAfter: 900 }) })
  assert.deepEqual([limited.result.status, limited.result.error, limited.finished.p_pause_reason, limited.finished.p_pause_seconds, limited.asked.length], ['failed', 'spotify_busy', 'rate_limited', 900, 2])
  const quota = await run([artistItem(1)], { onArtist: () => failure(429, { asked: 'token', quotaExceeded: true }) })
  assert.equal(quota.finished.p_pause_reason, 'quota_exceeded')
  for (const status of [503, undefined]) {
    const down = await run([1, 2, 3, 4, 5].map((n) => artistItem(n)), { onArtist: () => failure(status, { asked: 'token' }) })
    assert.deepEqual([down.result.status, down.result.error, down.asked.length, down.result.failed, down.result.left, down.named('record_spotify_artist_refresh').length], ['failed', 'spotify_not_answering', 3, 0, 5, 0])
  }
  const refused = await run([artistItem(1)], { onArtist: () => failure(400, { asked: 'token', kind: 'rejected' }) })
  assert.deepEqual([refused.result.error, refused.named('record_spotify_artist_refresh').length], ['spotify_credentials', 0])
})

test('cron route requires CRON_SECRET, fails closed, and maps run status cleanly', async () => {
  const call = (headers) => route.POST(new NextRequest('http://localhost/api/cron/artist-pictures', { method: 'POST', headers }))
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: process.env.CRON_SECRET }]) {
    reset()
    assert.equal((await call(headers)).status, 401)
    assert.equal(t().serviceClients, 0)
  }
  for (const [status, http] of [['disabled', 200], ['not_approved', 200], ['busy', 200], ['waiting', 200]]) {
    reset()
    t().rpc = (name) => (name === 'spotify_refresh_begin' ? { data: { status }, error: null } : assert.fail(name))
    const response = await call({ authorization: `Bearer ${process.env.CRON_SECRET}` })
    assert.deepEqual([response.status, (await response.json()).status, t().serviceClients, route.maxDuration], [http, status, 1, 60])
  }
})
