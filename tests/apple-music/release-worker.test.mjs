// The automatic release matching worker (claims, outcomes, time, budget and rate limits, failures) and its cron route. Nothing
// here reaches Apple or Supabase: every one is stubbed. The worker functions, retry schedule and budget are in
// tests/db/features/apple-music-releases-database.mjs, run by tests/db/baseline.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t, ok, song, coll, R1, CLAIM1, R2, CLAIM2, SP_ACT, SP_GUEST } from '../helpers/app/apple-music-release-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const matching = await import('../../lib/release-apple-music.server.ts')
const cronRoute = await import('../../app/api/cron/apple-music-releases/route.ts')
const req = (path, method = 'GET', payload, headers = {}) => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json', ...headers }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
})

/** A Spotify-tracked release as the worker or the search sees it. */
const rel = ({ name, type = 'single', date = '2026-11-20', tracks = 1, credits = ['Example Act'], appleArtists = [] }) => ({
  name, release_type: type, release_date: date, total_tracks: tracks, artists: credits.map((n, i) => ({ id: i === 0 ? SP_ACT : SP_GUEST, name: n })),
  artist_name: credits[0], apple_artists: appleArtists,
})

// ---- The worker ------------------------------------------------------------------------------------------------------------

const item = (id, claim, over = {}) => ({ release_id: id, claim, ...rel({ name: 'Golden Hour', ...over }), apple_artists: over.appleArtists ?? [] })
function workerDb({ begin, claimWait = () => 0, recordError = false } = {}) {
  const calls = []
  const claims = []
  return {
    calls, claims,
    async rpc(name, args) {
      calls.push([name, args])
      if (name === 'apple_music_release_worker_begin') return { data: begin, error: null }
      if (name === 'claim_apple_music_worker_request') { claims.push(args.p_kind); return { data: args.p_kind === 'penalty' ? 60 : claimWait(claims.length), error: null } }
      if (name === 'apple_music_release_worker_record') return recordError ? { data: null, error: { code: 'XX000' } } : { data: args.p_outcome === 'matched' ? 'linked' : 'recorded', error: null }
      if (name === 'apple_music_release_worker_finish') return { data: {}, error: null }
      throw new Error(`unexpected rpc ${name}`)
    },
  }
}
const finishArgs = (db) => db.calls.find(([name]) => name === 'apple_music_release_worker_finish')[1]
const records = (db) => db.calls.filter(([name]) => name === 'apple_music_release_worker_record').map(([, a]) => [a.p_release_id, a.p_outcome, a.p_id, a.p_kind])

test('worker: matched releases are linked automatically, others recorded for tomorrow, and the run is finished', async () => {
  reset()
  t().apple = (url) => url.searchParams.get('term')?.includes('golden hour') ? ok(song({ id: 2000001, name: 'Golden Hour', collectionId: 1000001, collectionName: 'Golden Hour - Single' }), coll({ id: 1000001, name: 'Golden Hour - Single' })) : ok()
  const db = workerDb({ begin: { status: 'started', run: 7, items: [item(R1, CLAIM1), item(R2, CLAIM2, { name: 'Unknown Song' })] } })
  const summary = await matching.runReleaseMatching(db, 'scheduled', null)
  assert.equal(summary.status, 'finished')
  assert.deepEqual(records(db), [[R1, 'matched', '1000001', 'album'], [R2, 'unmatched', null, null]])
  assert.deepEqual(db.claims, ['background', 'background'], 'the background share of the shared budget')
  const finish = finishArgs(db)
  assert.deepEqual([finish.p_run, finish.p_unprocessed, finish.p_requests, finish.p_stop], [7, [], 2, 'done'])
  const begin = db.calls[0][1]
  assert.deepEqual([begin.p_trigger, begin.p_limit, begin.p_lease_seconds, begin.p_started_by], ['scheduled', 8, 120, null])
})

test('worker: switched off or already running does nothing; a bad answer is an error without Apple', async () => {
  reset()
  assert.deepEqual(await matching.runReleaseMatching(workerDb({ begin: { status: 'disabled' } }), 'scheduled', null), { status: 'disabled' })
  assert.deepEqual(await matching.runReleaseMatching(workerDb({ begin: { status: 'busy', until: '2026-12-09T12:00:00Z' } }), 'scheduled', null), { status: 'busy' })
  assert.deepEqual(await matching.runReleaseMatching(workerDb({ begin: { status: 'started', run: 'x' } }), 'scheduled', null), { status: 'error' })
  assert.deepEqual(t().fetches, [], 'Apple was not asked')
})

test('worker: the budget and Apple rate limits stop the run and give back what it did not reach, untouched', async () => {
  reset()
  t().apple = () => ok()
  const budget = workerDb({ claimWait: () => 30, begin: { status: 'started', run: 8, items: [item(R1, CLAIM1), item(R2, CLAIM2)] } })
  const summary = await matching.runReleaseMatching(budget, 'scheduled', null, { sleep: async () => assert.fail('a long wait is not slept through') })
  assert.equal(summary.stop, 'budget')
  assert.deepEqual(records(budget), [], 'no outcome is recorded for a release that was not searched')
  assert.deepEqual(finishArgs(budget).p_unprocessed, [{ release_id: R1, claim: CLAIM1 }, { release_id: R2, claim: CLAIM2 }])

  reset()
  t().apple = () => new Response('Too Many Requests', { status: 429 })
  const limited = workerDb({ begin: { status: 'started', run: 9, items: [item(R1, CLAIM1), item(R2, CLAIM2)] } })
  const summary2 = await matching.runReleaseMatching(limited, 'scheduled', null)
  assert.equal(summary2.stop, 'rate_limited')
  assert.ok(limited.claims.includes('penalty'), 'Apple refusing us closes the shared budget for a minute')
  assert.equal(finishArgs(limited).p_unprocessed.length, 2)

  reset()
  t().apple = () => ok()
  const sleeps = []
  const short = workerDb({ claimWait: (n) => (n === 1 ? 5 : 0), begin: { status: 'started', run: 10, items: [item(R1, CLAIM1)] } })
  const summary3 = await matching.runReleaseMatching(short, 'scheduled', null, { sleep: async (ms) => { sleeps.push(ms) } })
  assert.deepEqual(sleeps, [5000], 'a short wait for a slot is slept through')
  assert.equal(summary3.stop, 'done')
})

test('worker: Apple failing records a failure (retried with back-off); time and errors end the run cleanly', async () => {
  reset()
  t().apple = () => new Response('oops', { status: 503 })
  const failing = workerDb({ begin: { status: 'started', run: 11, items: [item(R1, CLAIM1)] } })
  await matching.runReleaseMatching(failing, 'scheduled', null, { sleep: async () => {} })
  assert.deepEqual(records(failing), [[R1, 'failed', null, null]])

  reset()
  t().apple = () => ok()
  let clock = 0
  const slow = workerDb({ begin: { status: 'started', run: 12, items: [item(R1, CLAIM1), item(R2, CLAIM2)] } })
  const timed = await matching.runReleaseMatching(slow, 'scheduled', null, { now: () => (clock += 20_000) })
  assert.equal(timed.stop, 'time')
  assert.ok(finishArgs(slow).p_unprocessed.length >= 1)

  reset()
  t().apple = () => ok()
  const broken = workerDb({ recordError: true, begin: { status: 'started', run: 13, items: [item(R1, CLAIM1), item(R2, CLAIM2)] } })
  const errored = await matching.runReleaseMatching(broken, 'scheduled', null)
  assert.equal(errored.stop, 'error')
  assert.deepEqual(finishArgs(broken).p_unprocessed, [{ release_id: R1, claim: CLAIM1 }, { release_id: R2, claim: CLAIM2 }], 'the run still gives back its claims')
})

// ---- The cron route ------------------------------------------------------------------------------------------------------

test('cron route: exactly the CRON_SECRET bearer; without it nothing is read, written or asked', async () => {
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: process.env.CRON_SECRET }]) {
    reset()
    const response = await cronRoute.GET(req('/api/cron/apple-music-releases', 'GET', undefined, headers))
    assert.equal(response.status, 401)
    assert.equal(t().serviceClients, 0, 'no database client before the secret is verified')
    assert.deepEqual(t().fetches, [])
    assert.deepEqual(t().jobRuns, [])
  }
  reset()
  t().rpc = (name) => (name === 'apple_music_release_worker_begin' ? { data: { status: 'disabled' }, error: null } : assert.fail(name))
  const response = await cronRoute.POST(req('/api/cron/apple-music-releases', 'POST', undefined, { authorization: `Bearer ${process.env.CRON_SECRET}` }))
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { status: 'disabled' })
  assert.equal(t().serviceClients, 1)
  assert.equal(cronRoute.maxDuration, 60)
})

test('cron route: each call leaves one line in the shared list of runs, which never decides anything', async () => {
  const call = () => cronRoute.POST(req('/api/cron/apple-music-releases', 'POST', undefined, { authorization: `Bearer ${process.env.CRON_SECRET}` }))
  const line = async (begin, listError = null) => {
    reset()
    t().apple = () => ok()
    t().jobRunsError = listError
    t().rpc = (name) => {
      if (name === 'apple_music_release_worker_begin') return begin
      if (name === 'claim_apple_music_worker_request') return { data: 0, error: null }
      return { data: name.endsWith('_record') ? 'recorded' : {}, error: null }
    }
    const response = await call()
    assert.equal(t().jobRuns.length, 1)
    const { job, status, error_code, summary, started_at, finished_at } = t().jobRuns[0]
    assert.equal(job, 'apple-music-releases')
    assert.ok(Date.parse(started_at) <= Date.parse(finished_at))
    return { http: response.status, answer: (await response.json()).status, status, error_code, summary }
  }
  assert.deepEqual(await line({ data: { status: 'started', run: 21, items: [item(R1, CLAIM1)] }, error: null }),
    { http: 200, answer: 'finished', status: 'succeeded', error_code: null, summary: { linked: 0, unmatched: 1, ambiguous: 0, failed: 0, given_back: 0, requests: 1 } })
  assert.deepEqual(await line({ data: { status: 'busy' }, error: null }), { http: 200, answer: 'busy', status: 'skipped', error_code: 'busy', summary: {} })
  assert.deepEqual(await line({ data: { status: 'disabled' }, error: null }), { http: 200, answer: 'disabled', status: 'skipped', error_code: 'switched_off', summary: {} })
  const failed = await line({ data: null, error: { code: 'XX000' } })
  assert.deepEqual([failed.http, failed.answer, failed.status, failed.error_code], [500, 'error', 'failed', 'not_started'])
  // A list that cannot be written changes neither the run nor the answer.
  assert.equal((await line({ data: { status: 'started', run: 22, items: [] }, error: null }, { code: '42501' })).answer, 'finished')
})
