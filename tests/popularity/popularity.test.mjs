// WS-H (FT-0355): artist popularity. The provider answer is read for six figures only, an unknown figure stays null, the batch
// stops on every danger sign and spends no request it did not count, and the Festival Lineup keeps attendance and billing and
// uses popularity only to separate equals. Synthetic data; the provider is a fake and no network is used.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ resolve: (specifier, context, next) => stubResolution({ 'server-only': '' }, specifier) ?? next(specifier, context) })
const { configuredSongstatsKey, parseSongstatsStats, fetchSongstatsPopularity } = await import('../../lib/popularity/songstats.ts')
const { runPopularityBatch } = await import('../../lib/popularity/batch.ts')
const { popularityByArtist, compareWithPopularity } = await import('../../lib/popularity/order.ts')
const { recapArtworkInput } = await import('../../lib/artwork/recap/input.ts')

const answer = {
  result: 'success',
  stats: [
    { source: 'spotify', data: { monthly_listeners_current: 6275189, followers_total: 1085362, streams_total: 5 } },
    { source: 'tracklist', data: { unique_support_total: 8407, total_support_total: 16559 } },
    { source: 'beatport', data: { dj_charts_total: 3758 } },
    { source: 'traxsource', data: { dj_charts_total: 169 } },
    { source: 'youtube', data: { subscribers_total: 1 } },
  ],
}

test('empty and template credentials are unavailable before a Songstats batch', () => {
  for (const key of [undefined, '', '   ', '<your-key>', '${SONGSTATS_API_KEY}', 'replace-me', 'first\nsecond']) {
    assert.equal(configuredSongstatsKey(key), null)
  }
  assert.equal(configuredSongstatsKey('  synthetic-value_123  '), 'synthetic-value_123')
})

test('the six figures are read and everything else is dropped', () => {
  assert.deepEqual(parseSongstatsStats(answer), {
    spotify_listeners: 6275189, spotify_followers: 1085362, tracklist_unique_support: 8407, tracklist_total_support: 16559,
    beatport_dj_charts: 3758, traxsource_dj_charts: 169,
  })
})

test('a figure the provider did not return is null, never zero, and an empty answer has no values', () => {
  const partial = parseSongstatsStats({ stats: [{ source: 'spotify', data: { monthly_listeners_current: 120 } }, { source: 'beatport', data: { dj_charts_total: -4 } }] })
  assert.equal(partial.spotify_listeners, 120)
  for (const key of ['spotify_followers', 'tracklist_unique_support', 'tracklist_total_support', 'beatport_dj_charts', 'traxsource_dj_charts']) assert.equal(partial[key], null)
  assert.equal(parseSongstatsStats({ stats: [] }), null)
  assert.equal(parseSongstatsStats(null), null)
  assert.equal(parseSongstatsStats({ stats: [{ source: 'spotify', data: { monthly_listeners_current: '12' } }] }), null)
})

const reply = (status, body, remaining) => async (url, init) => {
  reply.last = { url: String(url), init }
  return new Response(JSON.stringify(body ?? {}), { status, headers: remaining === undefined ? {} : { 'x-ratelimit-requests-remaining': String(remaining) } })
}

test('the fetch asks by Spotify id, sends the key only as a header, and maps every status', async () => {
  const ok = await fetchSongstatsPopularity('2o5jDhtHVPhrJdv3cEQ99Z', 'secret-key', reply(200, answer, 14))
  assert.equal(ok.kind, 'ok'); assert.equal(ok.remaining, 14)
  assert.match(reply.last.url, /\/artists\/stats\?spotify_artist_id=2o5jDhtHVPhrJdv3cEQ99Z$/)
  assert.ok(!reply.last.url.includes('secret-key'))
  assert.equal(reply.last.init.headers['x-rapidapi-key'], 'secret-key')
  assert.ok(!JSON.stringify(ok).includes('secret-key'))
  assert.equal((await fetchSongstatsPopularity('x', 'k', reply(404, { result: 'error' }, 13))).kind, 'unknown')
  assert.equal((await fetchSongstatsPopularity('x', 'k', reply(200, { stats: [] }))).kind, 'unknown')
  for (const broken of [{}, null, { stats: 'soon' }]) assert.equal((await fetchSongstatsPopularity('x', 'k', reply(200, broken))).kind, 'error', 'an answer that says nothing about the artist is not "unknown"')
  assert.equal((await fetchSongstatsPopularity('x', 'k', reply(429))).kind, 'rate_limited')
  assert.equal((await fetchSongstatsPopularity('x', 'k', reply(500))).kind, 'error')
  assert.equal((await fetchSongstatsPopularity('x', 'k', async () => { throw new Error('network') })).kind, 'error')
})

const batch = (overrides = {}) => {
  const log = { claims: 0, fetched: [], recorded: [], sleeps: [] }
  const artists = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((n) => ({ artist_id: n, spotify_id: `sp-${n}` }))
  const deps = {
    year: 2026, limit: 6,
    next: async (limit) => artists.slice(0, limit),
    claim: async () => { log.claims++; return true },
    fetchOne: async (id) => { log.fetched.push(id); return { kind: 'ok', values: { spotify_listeners: 1 }, remaining: 10 } },
    record: async (artist, id, values) => { log.recorded.push([artist, values]) },
    sleep: async (ms) => { log.sleeps.push(ms) },
    ...overrides,
  }
  return { deps, log }
}

test('a batch sends at most its limit, counts every request first, and waits 1.5 seconds between two', async () => {
  const { deps, log } = batch()
  const result = await runPopularityBatch(deps)
  assert.deepEqual(result, { requested: 6, recorded: 6, unknown: 0, stop: 'limit' })
  assert.equal(log.claims, 6); assert.equal(log.fetched.length, 6)
  assert.deepEqual(log.sleeps, [1500, 1500, 1500, 1500, 1500])
})

test('a spent budget sends nothing more', async () => {
  let n = 0
  const { deps, log } = batch({ claim: async () => ++n <= 2 })
  const result = await runPopularityBatch(deps)
  assert.equal(result.stop, 'budget'); assert.equal(log.fetched.length, 2)
})

test('a 429 stops the batch at once and records nothing for it', async () => {
  let n = 0
  const { deps, log } = batch({ fetchOne: async () => (++n === 3 ? { kind: 'rate_limited' } : { kind: 'ok', values: { spotify_listeners: 1 }, remaining: 9 }) })
  const result = await runPopularityBatch(deps)
  assert.equal(result.stop, 'rate_limited'); assert.equal(result.requested, 3); assert.equal(log.recorded.length, 2)
})

test('an error keeps the last snapshot: nothing is recorded and the batch stops', async () => {
  const { deps, log } = batch({ fetchOne: async () => ({ kind: 'error' }) })
  const result = await runPopularityBatch(deps)
  assert.equal(result.stop, 'error'); assert.equal(log.recorded.length, 0); assert.equal(result.requested, 1)
})

test('a provider with one request left ends the batch before it can bill', async () => {
  const { deps } = batch({ fetchOne: async () => ({ kind: 'ok', values: { spotify_listeners: 1 }, remaining: 1 }) })
  const result = await runPopularityBatch(deps)
  assert.equal(result.stop, 'provider_low'); assert.equal(result.requested, 1)
})

test('an artist the provider does not know is recorded as unknown, once, with no values', async () => {
  const { deps, log } = batch({ fetchOne: async () => ({ kind: 'unknown', remaining: 12 }) })
  const result = await runPopularityBatch(deps)
  assert.equal(result.unknown, 6); assert.equal(result.recorded, 0)
  assert.ok(log.recorded.every(([, values]) => values === null))
})

test('with nothing left the batch makes no request', async () => {
  const { deps, log } = batch({ next: async () => [] })
  assert.deepEqual(await runPopularityBatch(deps), { requested: 0, recorded: 0, unknown: 0, stop: 'finished' })
  assert.equal(log.claims, 0)
})

test('a Recap uses the latest snapshot in or before its year, else the earliest; All time the latest; unknown stays unknown', () => {
  const rows = [
    { artist_id: 'x', year: 2026, spotify_listeners: 100 }, { artist_id: 'x', year: 2027, spotify_listeners: 900 },
    { artist_id: 'y', year: 2027, spotify_listeners: 50 }, { artist_id: 'y', year: 2028, spotify_listeners: 70 },
    { artist_id: 'z', year: 2026, spotify_listeners: null },
  ]
  const of = (period) => Object.fromEntries(popularityByArtist(rows, period))
  assert.deepEqual(of(2026), { x: 100, y: 50 })
  assert.deepEqual(of(2027), { x: 900, y: 50 })
  assert.deepEqual(of(2025), { x: 100, y: 50 })
  assert.deepEqual(of('all'), { x: 900, y: 70 })
})

test('attendance, then billing, then popularity: popularity never overrides the first two', () => {
  const rows = [
    { name: 'seen-once-huge', count: 1, headlined: 1, supported: 0, popularity: 9e7 },
    { name: 'seen-twice-small', count: 2, headlined: 0, supported: 2, popularity: 10 },
    { name: 'seen-twice-headliner-small', count: 2, headlined: 1, supported: 1, popularity: 5 },
    { name: 'seen-twice-support-big', count: 2, headlined: 0, supported: 2, popularity: 5000 },
    { name: 'seen-twice-support-unknown', count: 2, headlined: 0, supported: 2, popularity: null },
  ]
  const order = [...rows].sort(compareWithPopularity).map((row) => row.name)
  assert.deepEqual(order, ['seen-twice-headliner-small', 'seen-twice-support-big', 'seen-twice-small', 'seen-twice-support-unknown', 'seen-once-huge'])
})

test('equal artists without any popularity keep the Recap\'s own order', () => {
  const rows = ['first', 'second', 'third'].map((name) => ({ name, count: 1, headlined: 0, supported: 1, popularity: undefined }))
  assert.deepEqual([...rows].sort(compareWithPopularity).map((row) => row.name), ['first', 'second', 'third'])
})

test('the Festival Lineup is ordered by popularity, the other styles keep the Recap\'s order, and nothing numeric reaches the picture input', () => {
  const stat = (name, count, headlined, supported, popularity) => ({ key: name, name, disambiguation: null, count, rank: 1, positions: { Headliner: headlined, Support: supported, Local: 0 }, popularity })
  const recap = {
    year: 2026, complete: true, monthsCovered: 12,
    personal: {
      totalShows: 5, monthlyCounts: new Array(12).fill(0), flyers: [],
      artists: { ranking: [stat('Quiet', 2, 0, 2, 5), stat('Famous', 2, 0, 2, 5e6), stat('Unlisted', 2, 0, 2, null), stat('Once', 1, 1, 0, 9e7)], unique: { total: 4 } },
      venues: { ranking: [], unique: { total: 0 } },
    },
  }
  const input = recapArtworkInput(recap, { displayName: 'Sample Member', includeName: false, includeRank: false, now: new Date('2026-12-30T12:00:00Z') })
  assert.deepEqual(input.festivalBill.map((a) => a.name), ['Famous', 'Quiet', 'Unlisted', 'Once'])
  assert.deepEqual(input.lineup.map((a) => a.name), ['Quiet', 'Famous', 'Unlisted', 'Once'])
  assert.deepEqual(input.festivalBill.map((a) => a.billing), ['Support', 'Support', 'Support', 'Headliner'])
  assert.ok(input.festivalBill.every((a) => Object.keys(a).sort().join() === 'billing,count,name'))
})

test('a batch request names its year: only the current or the previous year, a known mode, and a new refresh only on the first batch', async () => {
  const { parsePopularityRequest } = await import('../../lib/popularity/request.ts')
  assert.deepEqual(parsePopularityRequest({ year: 2026, mode: 'resume' }, 2027), { year: 2026, mode: 'resume', begin: false })
  assert.deepEqual(parsePopularityRequest({ year: 2027, mode: 'refresh', begin: true }, 2027), { year: 2027, mode: 'refresh', begin: true })
  for (const bad of [null, {}, { mode: 'resume' }, { year: 2025, mode: 'resume' }, { year: 2028, mode: 'resume' }, { year: '2026', mode: 'resume' },
    { year: 2026.5, mode: 'resume' }, { year: 2026, mode: 'replace' }, { year: 2026 }]) assert.equal(parsePopularityRequest(bad, 2027), null)
  assert.equal(parsePopularityRequest({ year: 2026, mode: 'refresh', begin: 'yes' }, 2027).begin, false)
})
