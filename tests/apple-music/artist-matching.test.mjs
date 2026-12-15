// Bulk matching of artists to Apple Music: the matching rules, the bulk runner and the apply route. Nothing here reaches Apple
// or Supabase: every one is stubbed. Database behaviour is in the canonical database suite (tests/db/features/apple-music-artists-database.mjs).
import assert from 'node:assert/strict'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, A1, t, artistRow, A2, A3 } from '../helpers/app/apple-music-artist-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const apple = await import('../../lib/apple-music.ts')
const matching = await import('../../lib/apple-music-matching.ts')
const bulk = await import('../../lib/apple-music-bulk.ts')
const applyRoute = await import('../../app/api/artists/apple-music/apply/route.ts')
const post = (path, payload) => new NextRequest(`http://localhost${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) })
const noAppleCall = () => assert.deepEqual(t().fetches, [], 'Apple was not asked')

// ---- Bulk apply ------------------------------------------------------------------------------------------------------------

const item = (artist, id, slug = 'x') => ({ artist_id: artist, apple_music_id: id, apple_music_url: `https://music.apple.com/us/artist/${slug}/${id}` })

test('apply route: administrators only; the payload is validated per item; nothing reaches the database when it is not', async () => {
  for (const [who, code] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    assert.equal((await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '1')] }))).status, code)
    assert.equal(t().rpcCalls.length, 0)
  }
  reset()
  const bad = [null, {}, { items: [] }, { items: Array.from({ length: 51 }, (_, i) => item(A1, String(i + 1))) }, { items: [item('nope', '1')] },
    { items: [{ ...item(A1, '1'), apple_music_url: 'https://music.apple.com/us/album/x/1' }] },
    { items: [{ ...item(A1, '1'), apple_music_url: 'https://music.apple.com/us/artist/x/2' }] },
    { items: [{ ...item(A1, '1'), apple_music_url: 'https://evil.example/us/artist/x/1' }] },
    { items: [{ ...item(A1, '1'), extra: true }] }, { items: [item(A1, '1')], replace: true }]
  for (const payload of bad) assert.equal((await applyRoute.POST(post('/api/artists/apple-music/apply', payload))).status, 400, JSON.stringify(payload)?.slice(0, 80))
  assert.equal(t().rpcCalls.length, 0)
  noAppleCall()
})

test('apply route: one result per item; nothing is reported saved unless the database linked it; an artist changed since the review is never overwritten', async () => {
  reset()
  t().artists.push(artistRow({ id: A1, artist_name: 'One' }), artistRow({ id: A2, artist_name: 'Two', apple_music_artist_id: '9', apple_music_url: 'https://music.apple.com/us/artist/t/9' }), artistRow({ id: A3, artist_name: 'Three' }))
  const response = await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '100'), item(A2, '200'), item(A3, '100')] }))
  assert.equal(response.status, 200)
  const { results } = await response.json()
  assert.deepEqual(results.map((r) => r.status), ['linked', 'stale', 'conflict'], 'the second changed since the review; the third proposed the same identifier as the first')
  assert.equal(results[2].holder.artist_name, 'One')
  assert.equal(t().artists[1].apple_music_artist_id, '9', 'the newer association was not overwritten')
  assert.equal(t().artists[2].apple_music_artist_id, null)
  assert.equal(t().fetches.length, 0, 'no Apple request per item')
  const [, args] = t().rpcCalls[0]
  assert.deepEqual(Object.keys(args), ['p_items'])
  assert.deepEqual(Object.keys(args.p_items[0]).sort(), ['apple_music_id', 'apple_music_url', 'artist_id'], 'no expected id: the bulk writer can only link unlinked artists')
})

test('apply route: a database error or an answer of the wrong size is an error, never a success', async () => {
  reset()
  t().artists.push(artistRow())
  t().rpcError = { code: 'XX000' }
  let response = await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '100')] }))
  assert.equal(response.status, 500)
  assert.match((await response.json()).error, /Nothing was reported as saved/)
  t().rpcError = { code: '42501' }
  assert.equal((await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '100')] }))).status, 403)
  t().rpcError = null
  t().rpcResult = { results: [] }
  response = await applyRoute.POST(post('/api/artists/apple-music/apply', { items: [item(A1, '100')] }))
  assert.equal(response.status, 500)
})

// ---- Matching rules ---------------------------------------------------------------------------------------------------------

const cand = (id, name, genre = null, held = null) => ({ id: String(id), name, genre, profile_url: `https://music.apple.com/us/artist/x/${id}`, show_tracker: held })
const ctx = (over = {}) => ({ artistId: A1, sameNameElsewhere: false, holderOf: () => null, ...over })
const artist = (name, disambiguation = null) => ({ artist_name: name, disambiguation })

test('matching: exactly one exact-name result is a strong suggestion and is preselected for review; names fold case, accents, "&", punctuation and a leading "The"', () => {
  for (const [ours, theirs] of [['Phoebe Bridgers', 'phoebe bridgers'], ['Bjork', 'Björk'], ['Mumford & Sons', 'Mumford and Sons'], ['The National', 'National'], ['Two/Percent', 'Two Percent'], ['  Boygenius ', 'boygenius']]) {
    const result = matching.classifyMatch(artist(ours), [cand(1, theirs, 'Alternative')], ctx())
    assert.equal(result.kind, 'strong', `${ours} / ${theirs}`)
    assert.equal(result.preselected, '1')
  }
})

test('matching: several same-name results are not strong; nothing is preselected; the candidates stay available for a deliberate choice', () => {
  const result = matching.classifyMatch(artist('Phoenix'), [cand(1, 'Phoenix', 'Alternative'), cand(2, 'Phoenix', 'Hip-Hop/Rap'), cand(3, 'Phoenix', 'Rock'), cand(4, 'Phoenix Rising')], ctx())
  assert.equal(result.kind, 'multiple')
  assert.equal(result.preselected, null)
  assert.deepEqual(result.candidates.map((c) => c.id), ['1', '2', '3', '4'], 'exact names first, then close ones')
  assert.match(result.note, /3 Apple Music artists share this name/)
})

test('matching: an exact name is not proof (B-91): another Show Tracker artist with the same name, or a disambiguation note, makes it a choice', () => {
  const shared = matching.classifyMatch(artist('Sully'), [cand(1, 'Sully')], ctx({ sameNameElsewhere: true }))
  assert.deepEqual([shared.kind, shared.preselected], ['multiple', null])
  assert.match(shared.note, /Another Show Tracker artist/)
  const noted = matching.classifyMatch(artist('Sully', 'Boston'), [cand(1, 'Sully')], ctx())
  assert.deepEqual([noted.kind, noted.preselected], ['multiple', null])
  assert.match(noted.note, /Boston/)
})

test('matching: close names are offered but never preselected; unrelated results are no match', () => {
  const close = matching.classifyMatch(artist('Bjork'), [cand(1, 'Björk Guðmundsdóttir'), cand(2, 'Sugarcubes')], ctx())
  assert.equal(close.kind, 'multiple')
  assert.deepEqual(close.candidates.map((c) => c.id), ['1'])
  assert.equal(close.preselected, null)
  const typo = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Phoebe Bridges')], ctx())
  assert.deepEqual([typo.kind, typo.preselected], ['multiple', null])
  const none = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Lucy Dacus'), cand(2, 'Julien Baker')], ctx())
  assert.deepEqual([none.kind, none.candidates.length, none.preselected], ['none', 0, null])
  assert.equal(matching.classifyMatch(artist('Phoebe Bridgers'), [], ctx()).note, 'Apple Music returned no artists.')
  assert.equal(matching.classifyMatch(artist('AB'), [cand(1, 'ABBA')], ctx()).kind, 'none', 'short names never count as close')
})

test('matching: a profile another artist already holds is never suggested; the matcher says who has it', () => {
  const held = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Phoebe Bridgers')], ctx({ holderOf: () => ({ id: A2, artist_name: 'Pheebs' }) }))
  assert.equal(held.kind, 'none')
  assert.match(held.note, /already linked to Pheebs/)
  const byResult = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Phoebe Bridgers', null, { id: A2, artist_name: 'Pheebs' })], ctx())
  assert.equal(byResult.kind, 'none')
  const own = matching.classifyMatch(artist('Phoebe Bridgers'), [cand(1, 'Phoebe Bridgers', null, { id: A1, artist_name: 'Phoebe Bridgers' })], ctx())
  assert.equal(own.kind, 'strong', 'its own profile is not "taken"')
  const second = matching.classifyMatch(artist('Phoenix'), [cand(1, 'Phoenix'), cand(2, 'Phoenix')], ctx({ holderOf: (id) => (id === '2' ? { id: A2, artist_name: 'Other' } : null) }))
  assert.deepEqual([second.kind, second.preselected], ['strong', '1'], 'the only unclaimed exact match is strong')
})

// ---- The bulk runner ----------------------------------------------------------------------------------------------------

function runnerWith(search, extra = {}) {
  const sleeps = []
  const runner = new bulk.AppleBulkRunner({ search, sleep: async (ms) => { sleeps.push(ms) }, now: () => 0, ...extra })
  return { runner, sleeps }
}
const items = (...names) => names.map((name, i) => ({ id: `id${i}`, name }))
const found = (...c) => ({ ok: true, candidates: c, cached: false })

test('runner: searches one artist at a time at the bulk pace, with no wait before the first request, and reports incremental progress', async () => {
  const seen = []
  const progress = []
  const { runner, sleeps } = runnerWith(async (name) => { seen.push(name); return found(cand(1, name)) })
  runner.subscribe(() => progress.push(runner.getSnapshot().searched))
  runner.setItems(items('A', 'B', 'C'))
  assert.deepEqual([runner.getSnapshot().total, runner.getSnapshot().remaining, runner.getSnapshot().searched], [3, 3, 0])
  await runner.start()
  assert.deepEqual(seen, ['A', 'B', 'C'])
  assert.deepEqual(sleeps, [apple.APPLE_SEARCH.bulkPaceMs, apple.APPLE_SEARCH.bulkPaceMs], 'a gap between requests, none before the first')
  assert.equal(apple.APPLE_SEARCH.bulkPaceMs >= 5000, true, 'at most 12 a minute')
  assert.deepEqual([runner.getSnapshot().searched, runner.getSnapshot().remaining, runner.getSnapshot().running], [3, 0, false])
  assert.ok(progress.includes(1) && progress.includes(2), 'progress was published as it happened')
})

test('runner: answers from the cache cost no request and no wait; an artist linked meanwhile is skipped', async () => {
  const seen = []
  const cache = new Map([['Cached One', [cand(1, 'Cached One')]], ['Cached Two', [cand(2, 'Cached Two')]]])
  const { runner, sleeps } = runnerWith(async (name) => { seen.push(name); return found() }, { peek: (name) => cache.get(name) ?? null })
  runner.setItems(items('Cached One', 'Linked Elsewhere', 'Cached Two'))
  runner.setLinked(new Set(['id1']))
  await runner.start()
  assert.deepEqual(seen, [], 'nothing was searched')
  assert.deepEqual(sleeps, [])
  const rows = runner.getSnapshot().rows
  assert.deepEqual([rows.get('id0').status, rows.get('id1').status, rows.get('id2').status], ['done', 'pending', 'done'])
  assert.equal(rows.get('id0').cached, true)
})

test('runner: cancelling stops after the request in flight, keeps finished results and returns the interrupted artist to the queue; continuing resumes without repeating', async () => {
  const seen = []
  let cancelOnB = true
  let runnerRef
  const { runner } = runnerWith(async (name) => {
    seen.push(name)
    if (name === 'B' && cancelOnB) {
      runnerRef.cancel()
      throw Object.assign(new Error('aborted'), { name: 'AbortError' })
    }
    return found(cand(seen.length, name))
  })
  runnerRef = runner
  runner.setItems(items('A', 'B', 'C'))
  await runner.start()
  const snap = runner.getSnapshot()
  assert.deepEqual([snap.rows.get('id0').status, snap.rows.get('id1').status, snap.rows.get('id2').status, snap.running], ['done', 'pending', 'pending', false])
  assert.equal(snap.failed, 0, 'a cancelled search is not a failure')
  cancelOnB = false
  seen.length = 0
  await runner.start()
  assert.deepEqual(seen, ['B', 'C'], 'continuing searches only what was left')
  assert.equal(runner.getSnapshot().searched, 3)
})

test('runner: setItems keeps finished results for the same artists, so a re-render never repeats a search', async () => {
  const seen = []
  const { runner } = runnerWith(async (name) => { seen.push(name); return found() })
  runner.setItems(items('A', 'B'))
  await runner.start()
  runner.setItems([...items('A', 'B'), { id: 'new', name: 'C' }])
  await runner.start()
  assert.deepEqual(seen, ['A', 'B', 'C'])
})

test('runner: failed searches are marked, counted and retried on request; the run itself continues past them', async () => {
  const outcomes = { A: [{ ok: false, reason: 'timeout', retryAfter: null }, found(cand(1, 'A'))], B: [{ ok: false, reason: 'error', retryAfter: null }], C: [found(cand(3, 'C'))] }
  const seen = []
  const { runner } = runnerWith(async (name) => { seen.push(name); return outcomes[name].shift() })
  runner.setItems(items('A', 'B', 'C'))
  await runner.start()
  let snap = runner.getSnapshot()
  assert.deepEqual([snap.failed, snap.searched, snap.remaining], [2, 3, 0])
  assert.deepEqual([snap.rows.get('id0').reason, snap.rows.get('id1').reason, snap.rows.get('id2').status], ['timeout', 'error', 'done'])
  runner.retryFailed()
  assert.equal(runner.getSnapshot().remaining, 2)
  outcomes.B.push({ ok: false, reason: 'error', retryAfter: null })
  await runner.start()
  snap = runner.getSnapshot()
  assert.deepEqual([snap.rows.get('id0').status, snap.rows.get('id1').status, snap.failed], ['done', 'failed', 1])
  assert.deepEqual(seen, ['A', 'B', 'C', 'A', 'B'], 'only the failed ones were searched again')
})

test('runner: a rate limit pauses for the stated time (capped), then repeats the same artist; an unavailable service stops the run with the rest pending', async () => {
  const waits = []
  const answers = [{ ok: false, reason: 'rate-limited', retryAfter: 41 }, found(cand(1, 'A')), { ok: false, reason: 'rate-limited', retryAfter: 100000 }, found(cand(2, 'B'))]
  const seen = []
  const { runner } = runnerWith(async (name) => { seen.push(name); return answers.shift() }, { sleep: async (ms) => { waits.push(ms) } })
  runner.setItems(items('A', 'B'))
  await runner.start()
  assert.deepEqual(seen, ['A', 'A', 'B', 'B'], 'the unanswered artist was searched again after the pause')
  assert.ok(waits.includes(41_000))
  assert.ok(waits.includes(apple.APPLE_SEARCH.maxPauseSeconds * 1000), 'never paused longer than the cap')
  assert.equal(runner.getSnapshot().searched, 2)

  const down = runnerWith(async () => ({ ok: false, reason: 'unavailable', retryAfter: null }))
  down.runner.setItems(items('A', 'B'))
  await down.runner.start()
  const snap = down.runner.getSnapshot()
  assert.deepEqual([snap.unavailable, snap.remaining, snap.failed, snap.running], [true, 2, 0, false])
})

test('runner: a representative large catalog (500 artists) is processed without unbounded work: cached answers are instant and every real request is paced', async () => {
  const catalog = Array.from({ length: 500 }, (_, i) => ({ id: `a${i}`, name: `Artist ${i}` }))
  const cachedNames = new Set(catalog.slice(0, 450).map((c) => c.name))
  let requests = 0
  const { runner, sleeps } = runnerWith(async (name) => { requests++; return found(cand(requests, name)) }, { peek: (name) => (cachedNames.has(name) ? [cand(1, name)] : null) })
  runner.setItems(catalog)
  await runner.start()
  assert.equal(requests, 50, 'only the 50 uncached artists were searched')
  assert.equal(sleeps.length, 49)
  assert.equal(runner.getSnapshot().searched, 500)
  assert.equal(bulk.estimateMinutes(50), 5)
  assert.equal(bulk.estimateMinutes(0), 0)
  assert.equal(bulk.estimateMinutes(500), 42)
})

test('apply helpers: duplicate proposals are found, chunks stay within the route limit, and the summary only counts what the database reported', () => {
  const m = (artistId, appleId) => ({ artistId, artistName: artistId, appleId, profileUrl: `https://music.apple.com/us/artist/x/${appleId}` })
  const dupes = bulk.duplicateProposals([m('a', '1'), m('b', '1'), m('c', '2'), m('d', '3'), m('e', '3'), m('f', '3')])
  assert.deepEqual([...dupes.keys()].sort(), ['1', '3'])
  assert.deepEqual(dupes.get('3').map((x) => x.artistId), ['d', 'e', 'f'])
  assert.equal(bulk.duplicateProposals([m('a', '1'), m('b', '2')]).size, 0)
  assert.deepEqual(bulk.chunk(Array.from({ length: 120 }, (_, i) => i)).map((c) => c.length), [50, 50, 20])
  assert.deepEqual(bulk.chunk([]), [])
  const all = bulk.summarizeApply([{ artistId: 'a', status: 'linked' }, { artistId: 'b', status: 'linked' }])
  assert.deepEqual([all.tone, all.text], ['success', 'Linked 2 artists to Apple Music.'])
  const mixed = bulk.summarizeApply([{ artistId: 'a', status: 'linked' }, { artistId: 'b', status: 'stale' }, { artistId: 'c', status: 'conflict' }, { artistId: 'd', status: 'invalid' }, { artistId: 'e', status: 'unconfirmed' }])
  assert.equal(mixed.tone, 'warning')
  assert.match(mixed.text, /Linked 1 artist to Apple Music\./)
  assert.match(mixed.text, /1 not changed because the artist was linked or changed since this review \(nothing was overwritten\)/)
  assert.match(mixed.text, /1 refused because the Apple Music profile is already used/)
  assert.match(mixed.text, /1 could not be saved/)
  assert.match(mixed.text, /1 could not be confirmed/)
  const failed = bulk.summarizeApply([{ artistId: 'a', status: 'unconfirmed' }])
  assert.equal(failed.tone, 'danger', 'an unconfirmed request is never reported as success')
  assert.doesNotMatch(failed.text, /Linked/)
})
