// Bulk Import and Spotify: the suggestion client and queue, and the importer's Spotify resolution. Nothing here reaches
// Spotify, Supabase or Blob storage: all are stubbed. Database behaviour is in the canonical database suite.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { spotifyArtist, SP1, A2, SP2, status, SPOTIFY_IMG, artistRow, A1 } from '../helpers/app/spotify-import-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const suggestions = await import('../../lib/spotify-suggestions.ts')

// ---- The suggestion client and queue -------------------------------------------------------------------------------

const response = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, json: async () => body, headers: new Headers(headers) })

test('suggestions: the client maps results, keeps two genres, drops malformed items and validates artwork hosts', async () => {
  const seen = []
  const outcome = await suggestions.searchSpotifyCandidates('Two/Percent', { limit: 5, fetcher: async (url) => { seen.push(url); return response(200, { artists: [
    { ...spotifyArtist(SP1, { name: 'Twopercent' }), show_tracker: { id: A2, artist_name: 'Two/Percent', is_active: false } },
    { id: 'bad', name: 'x' }, null, { id: SP2, name: 'No Art', genres: ['a', 'b', 'c'], images: [{ url: 'https://evil.example/a.png' }] },
  ] }) } })
  assert.equal(seen[0], '/api/artists/search?q=Two%2FPercent&limit=5')
  assert.equal(outcome.ok, true)
  assert.equal(outcome.candidates.length, 2)
  assert.equal(outcome.candidates[0].profile_url, `https://open.spotify.com/artist/${SP1}`)
  assert.deepEqual(outcome.candidates[0].genres, ['dubstep', 'riddim'])
  assert.deepEqual(outcome.candidates[0].show_tracker, { id: A2, artist_name: 'Two/Percent', is_active: false })
  assert.equal(outcome.candidates[1].image_url, null)
  assert.equal(outcome.candidates[1].show_tracker, null)
  const kinds = []
  for (const answer of [response(429, { retry_after: 9 }), response(429, {}, { 'retry-after': '4' }), response(503, {}), response(500, {})]) {
    kinds.push(await suggestions.searchSpotifyCandidates('x', { fetcher: async () => answer }))
  }
  assert.deepEqual(kinds, [{ ok: false, reason: 'rate-limited', retryAfter: 9 }, { ok: false, reason: 'rate-limited', retryAfter: 4 },
    { ok: false, reason: 'unavailable', retryAfter: null }, { ok: false, reason: 'error', retryAfter: null }])
  assert.deepEqual(await suggestions.searchSpotifyCandidates('x', { fetcher: async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }) } }), { ok: false, reason: 'timeout', retryAfter: null })
})

const candidate = (id, name = 'Name') => ({ id, name, genres: [], image_url: null, profile_url: `https://open.spotify.com/artist/${id}`, show_tracker: null })
const settleAll = () => new Promise((resolve) => setImmediate(resolve))

test('queue: two at a time, a cap on automatic searches, answers cached by name for the session, extra searches on request', async () => {
  let running = 0, peak = 0
  const asked = []
  const gates = []
  const queue = new suggestions.SuggestionQueue({ cap: 3, search: (query) => { asked.push(query); running++; peak = Math.max(peak, running)
    return new Promise((resolve) => gates.push(() => { running--; resolve({ ok: true, candidates: [candidate(SP1, query)] }) })) } })
  for (const name of ['A', 'B', 'C', 'D', 'a ', 'A']) queue.suggest(name)
  assert.equal(asked.length, 2, 'concurrency of two')
  assert.equal(peak, 2)
  gates.shift()(); await settleAll()
  assert.equal(asked.length, 3)
  while (gates.length) { gates.shift()(); await settleAll() }
  assert.deepEqual(asked, ['A', 'B', 'C'], 'the cap stops the fourth name; duplicates by name are not repeated')
  assert.equal(queue.read('D').status, 'queued', 'beyond the cap a row waits and can search on demand')
  assert.equal(queue.read('a').status, 'ready', 'case and spacing do not matter')
  assert.deepEqual(queue.getStatus(), { used: 3, cap: 3, pausedUntil: null, unavailable: false })
  const manual = queue.search('D')
  gates.shift()(); assert.equal((await manual).status, 'ready')
  assert.equal(asked.length, 4, 'an on-demand search is not counted against the cap')
  assert.equal(queue.getStatus().used, 3)
  queue.suggest('E')
  queue.allowMore(1)
  assert.equal(asked.length, 5, 'raising the cap releases the waiting automatic search')
  while (gates.length) { gates.shift()(); await settleAll() }
  assert.equal(suggestions.SUGGESTION_LIMITS.automatic, 40)
  assert.equal(suggestions.SUGGESTION_LIMITS.concurrency, 2)
  assert.equal(suggestions.SUGGESTION_LIMITS.perArtist, 5)
  queue.dispose()
})

test('queue: a rate limit pauses automatic searching until Retry-After and retries the unanswered name; nothing is ever selected', async () => {
  let now = 1_000_000
  const timers = []
  const answers = { Sully: [{ ok: false, reason: 'rate-limited', retryAfter: 20 }, { ok: true, candidates: [candidate(SP1, 'Sully'), candidate(SP2, 'Sully')] }], Rivas: [{ ok: true, candidates: [] }] }
  const asked = []
  const queue = new suggestions.SuggestionQueue({ now: () => now, setTimer: (fn, ms) => { timers.push([fn, ms]); return timers.length },
    clearTimer: () => {}, search: async (query) => { asked.push(query); return answers[query].shift() } })
  queue.suggest('Sully'); queue.suggest('Rivas')
  await settleAll()
  assert.equal(queue.getStatus().pausedUntil, now + 20_000)
  assert.equal(queue.secondsUntilResume(), 20)
  assert.equal(timers[0][1], 20_000)
  assert.equal(queue.read('Sully').status, 'queued', 'the unanswered search is kept, not failed')
  const during = await queue.search('Sully')
  assert.deepEqual(during, { status: 'failed', reason: 'rate-limited' }, 'a manual search during the pause does not call Spotify')
  assert.equal(asked.length, 2, 'no further Spotify calls while paused')
  assert.equal(queue.read('Rivas').status, 'ready', 'the answered search is kept')
  now += 20_000; timers[0][0](); await settleAll()
  assert.equal(queue.getStatus().pausedUntil, null)
  const ready = queue.read('Sully')
  assert.equal(ready.status, 'ready')
  assert.equal(ready.candidates.length, 2, 'two profiles named Sully are both offered')
  assert.equal('selected' in ready, false, 'a name match is never a selection')
  assert.equal(queue.getStatus().used, 2, 'the retried search is counted once')
  assert.deepEqual(asked, ['Sully', 'Rivas', 'Sully'])
  queue.dispose()
})

test('queue: an unavailable service stops automatic searching and every later search fails at once; the page stays usable', async () => {
  let calls = 0
  const queue = new suggestions.SuggestionQueue({ search: async () => { calls++; return { ok: false, reason: 'unavailable', retryAfter: null } } })
  for (const name of ['A', 'B', 'C', 'D']) queue.suggest(name)
  await settleAll()
  assert.equal(queue.getStatus().unavailable, true)
  assert.equal(calls, 2, 'only the two in flight were sent')
  assert.equal(queue.read('C').status, 'idle')
  assert.deepEqual(await queue.search('C'), { status: 'failed', reason: 'unavailable' })
  assert.equal(calls, 2)
  queue.suggest('E'); await settleAll()
  assert.equal(calls, 2, 'automatic searching stays stopped')
  queue.dispose()
})

// ---- Bulk Import Spotify resolution --------------------------------------------------------------------------------

const review = await import('../../lib/show-import/review.ts')
const batchServer = await import('../../lib/show-import/batch.server.ts')
const enrichment = await import('../../lib/show-import/enrichment.ts')
const SP3 = 'CCCCCCCCCCCCCCCCCCCCC3'
const EXISTING_SIMILAR = { id: '0c000000-0000-4000-8000-000000000a09', artist_name: 'CloZee', disambiguation: null, spotify_id: SP2, slug: 'clozee', image_url: null }

function importFixture() {
  const manifest = {
    schema_version: 1,
    venues: [{ ref: 'v', name: 'Harbor Hall', city: 'Boston' }],
    artists: [
      { ref: 'sully', name: 'Sully' }, { ref: 'saka', name: 'SAKA' },
      { ref: 'rivas', name: 'Rivas' }, { ref: 'rivas-2', name: 'RIVAS.' },
      { ref: 'known', name: 'Known Act', spotify_id: SP1 }, { ref: 'chozen', name: 'Chozen' },
    ],
    shows: [
      { import_id: 's1', title: 'Night One', date: '2027-05-01', time: '20:00', venue: 'v',
        lineup: manifestLineup(['sully', 'saka', 'rivas', 'known']) },
      { import_id: 's2', title: 'Night Two', date: '2027-05-02', time: '20:00', venue: 'v', lineup: manifestLineup(['chozen', 'rivas-2']) },
    ],
  }
  const resolved = { venues: { v: [] }, artists: {}, groups: {}, shows: [] }
  for (const a of manifest.artists) resolved.artists[a.ref] = { candidates: [], spotify: null }
  resolved.artists.chozen.candidates = [{ ...EXISTING_SIMILAR, reason: 'similar' }]
  resolved.artists.known.spotify = { state: 'verified', name: 'Known Act', image_url: SPOTIFY_IMG }
  const entities = new Map()
  for (const v of manifest.venues) entities.set(review.entityKey('venue', v.ref), review.initialEntityState(manifest, 'venue', v.ref, resolved))
  for (const a of manifest.artists) entities.set(review.entityKey('artist', a.ref), review.initialEntityState(manifest, 'artist', a.ref, resolved))
  return { manifest, resolved, entities }
}
function manifestLineup(refs) { return refs.map((artist, i) => ({ artist, billing: i === 0 ? 'headliner' : 'support' })) }
const stateOf = (fixture, ref) => fixture.entities.get(review.entityKey('artist', ref))
const decide = (fixture, ref, resolution) => fixture.entities.set(review.entityKey('artist', ref), { ...stateOf(fixture, ref), resolution })

test('default: an artist with no match, no Spotify ID and no similar record is not created silently', () => {
  const f = importFixture()
  for (const ref of ['sully', 'saka', 'rivas']) {
    assert.equal(stateOf(f, ref).resolution, null, ref)
    assert.equal(stateOf(f, ref).suggestion, null, 'nothing is pre-selected')
    assert.equal(stateOf(f, ref).note, review.NO_MATCH_NOTE)
  }
  assert.deepEqual(stateOf(f, 'known').resolution, { mode: 'new', spotify: true }, 'a verified package Spotify ID still creates automatically')
  assert.equal(stateOf(f, 'chozen').resolution, null)
  assert.match(stateOf(f, 'chozen').note, /Similar artists exist/, 'a similar existing artist is a decision, as before')
  for (const state of f.entities.values()) assert.notEqual(state.suggestion?.mode, 'spotify', 'a Spotify profile is never a suggestion that Accept suggestions could take')
  const ctx = { ...f, posters: new Map(), shows: review.showDraftsFrom(f.manifest) }
  const first = review.assessShow(ctx, ctx.shows[0])
  assert.equal(first.status, 'review')
  assert.ok(first.issues.some((issue) => /Lineup: 3 artists need a decision/.test(issue.message)), 'the show waits for the decisions')
})

test('remaining: the explicit bulk action covers only artists with no match, no package ID and no same-name twin', () => {
  const f = importFixture()
  assert.deepEqual(review.remainingWithoutSpotify(f.manifest, f.entities, f.resolved), ['sully', 'saka'], 'twins, a package ID and a similar existing artist are never included')
  decide(f, 'sully', { mode: 'spotify', spotify_id: SP2, name: 'Sully', image_url: SPOTIFY_IMG })
  assert.deepEqual(review.remainingWithoutSpotify(f.manifest, f.entities, f.resolved), ['saka'], 'an artist already decided is not touched')
  assert.deepEqual(review.packageTwins(f.manifest, 'artist', 'rivas'), ['rivas-2'])
})

test('conflict: one Spotify profile is one artist; a second entry must use Same as', () => {
  const f = importFixture()
  decide(f, 'sully', { mode: 'spotify', spotify_id: SP2, name: 'Sully', image_url: null })
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'saka', SP2), 'sully')
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'sully', SP2), null, 'an entry does not conflict with itself')
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'saka', SP3), null)
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'saka', SP1), 'known', 'the package\'s own verified ID counts')
  decide(f, 'known', { mode: 'new', spotify: false })
  assert.equal(review.spotifyChoiceConflict(f.manifest, f.entities, 'saka', SP1), null, 'once that entry is created without the ID it no longer holds it')
})

function approvedBatch(f, selected = ['s1', 's2']) {
  const ctx = { ...f, posters: new Map(), shows: review.showDraftsFrom(f.manifest).map((show) => ({ ...show, selected: selected.includes(show.import_id) })) }
  return { ctx, batch: review.buildBatch(ctx, new Map()) }
}

test('batch: a chosen Spotify profile creates the artist with that ID; "without Spotify" carries none; the summary tells them apart', async () => {
  const f = importFixture()
  decide(f, 'sully', { mode: 'spotify', spotify_id: SP2, name: 'Sully (Spotify)', image_url: SPOTIFY_IMG })
  decide(f, 'saka', { mode: 'new', spotify: false })
  decide(f, 'rivas', { mode: 'unlinked' })
  decide(f, 'chozen', { mode: 'existing', id: EXISTING_SIMILAR.id })
  decide(f, 'rivas-2', { mode: 'same', ref: 'rivas' })
  const { ctx, batch } = approvedBatch(f)
  const created = Object.fromEntries(batch.artists.flatMap((a) => 'create' in a ? [[a.key, a.create]] : []))
  assert.equal(created.sully.name, 'Sully', 'the stored name is the package\'s, never Spotify\'s spelling')
  assert.equal(created.sully.spotify_id, SP2)
  assert.equal(created.saka.spotify_id, null)
  assert.equal(created.known.spotify_id, SP1)
  assert.equal(batch.artists.find((a) => a.key === 'chozen').id, EXISTING_SIMILAR.id)
  const summary = review.summarize(ctx, new Map(ctx.shows.map((s) => [s.import_id, review.assessShow(ctx, s)])))
  assert.deepEqual(summary.newArtists.sort(), ['Known Act', 'SAKA', 'Sully'])
  assert.deepEqual(summary.newSpotifyArtists.sort(), ['Known Act', 'Sully'])

  globalThis.m18.tables = { artists: [] }
  const prepared = await batchServer.prepareBatch(globalThis.m18Client(), { venues: batch.venues, artists: batch.artists, groups: batch.groups, shows: batch.shows })
  assert.equal(prepared.ok, true, prepared.error)
  const sully = prepared.batch.payload.artists.find((a) => a.key === 'sully')
  assert.equal(sully.create.spotify_id, SP2)
  assert.equal(sully.create.spotify_url, `https://open.spotify.com/artist/${SP2}`)
  assert.equal(prepared.batch.payload.artists.find((a) => a.key === 'saka').create.spotify_url, null)
  const verified = await batchServer.verifySpotifyArtists(prepared.batch.payload, async (id) => spotifyArtist(id), true)
  assert.equal(verified, null)
  assert.equal(sully.create.image_url, SPOTIFY_IMG, 'creation matches manual Add Show: Spotify artwork is stored')
  assert.equal(prepared.batch.payload.artists.find((a) => a.key === 'saka').create.image_url, null)
  const unknown = await batchServer.verifySpotifyArtists(prepared.batch.payload, async () => { throw status(404) }, true)
  assert.match(unknown, /Spotify has no artist/)
})

test('server: a repeated or already-held Spotify profile is refused with a clear message before anything is written', async () => {
  const f = importFixture()
  decide(f, 'sully', { mode: 'spotify', spotify_id: SP2, name: 'Sully', image_url: null })
  decide(f, 'saka', { mode: 'spotify', spotify_id: SP2, name: 'SAKA', image_url: null })
  decide(f, 'rivas', { mode: 'unlinked' }); decide(f, 'chozen', { mode: 'unlinked' }); decide(f, 'rivas-2', { mode: 'unlinked' })
  const { batch } = approvedBatch(f)
  const send = (b) => batchServer.prepareBatch(globalThis.m18Client(), { venues: b.venues, artists: b.artists, groups: b.groups, shows: b.shows })
  globalThis.m18.tables = { artists: [] }
  let result = await send(batch)
  assert.equal(result.ok, false)
  assert.equal(result.status, 400)
  assert.match(result.error, /same Spotify profile.*Same as/)

  decide(f, 'saka', { mode: 'new', spotify: false })
  globalThis.m18.tables = { artists: [artistRow({ id: A2, artist_name: 'Held Already', spotify_id: SP2 })] }
  result = await send(approvedBatch(f).batch)
  assert.equal(result.ok, false)
  assert.equal(result.status, 409)
  assert.match(result.error, /Held Already/)
  globalThis.m18.tables = { artists: [] }
  assert.equal((await send(approvedBatch(f).batch)).ok, true)
})

test('enrichment: an artist created with a chosen Spotify profile is added to an upcoming show as a new, individually reviewed artist', () => {
  const manifest = { schema_version: 1, venues: [{ ref: 'v', name: 'Pier Hall', city: 'Boston' }], artists: [{ ref: 'fresh', name: 'Fresh Face' }], shows: [] }
  const target = { id: A1, slug: 's', title: 'Upcoming', date: '2027-05-20', time_local: '19:00', venue: 'Pier Hall', city: 'Boston', venue_id: null, poster_url: null, group_name: null, artists: [],
    enrichment: { date_time: '2027-05-20T23:00:00+00:00', series_id: null, lineup_revision: 1, ticket_url: null, ticket_provider: null } }
  const entities = new Map([[review.entityKey('artist', 'fresh'), { kind: 'artist', ref: 'fresh', resolution: { mode: 'spotify', spotify_id: SP2, name: 'Fresh Face', image_url: null }, suggestion: null, note: null }]])
  const ctx = { manifest, resolved: { venues: {}, artists: {}, groups: {}, shows: [target] }, entities, posters: new Map(), shows: [], now: new Date('2027-01-01T12:00:00Z') }
  const draft = { import_id: 'u', title: 'Upcoming', date: '2027-05-20', time: '', venue: 'v', group: null, lineup: [{ artist: 'fresh', billing: 'support', billed_name: '' }],
    ticket_url: '', ticket_provider: '', notes: '', poster: null, review_flags: [], flags_checked: false, separate: [], selected: false, edited: false }
  const out = enrichment.describeEnrichment(ctx, draft, target)
  assert.deepEqual(out.proposals.map((p) => [p.kind, p.artist, p.review]), [['artist', 'fresh', true]])
  const planned = review.plannedEntities(ctx, [], [draft.lineup[0]])
  assert.equal(planned.artists[0].create.spotify_id, SP2, 'the update path creates the same Spotify-linked artist')
})

test('wording and controls: release tracking and Spotify are separate words; the bulk action is its own confirmed button, never part of Accept suggestions', () => {
  const importer = readFileSync(new URL('../../components/show-import/BulkImport.tsx', import.meta.url), 'utf8')
  const resolution = readFileSync(new URL('../../components/show-import/EntityResolution.tsx', import.meta.url), 'utf8')
  assert.match(importer, /New artists \(release tracking off\)/)
  assert.doesNotMatch(importer, /New untracked artists/)
  assert.match(resolution, /Create the remaining \{remaining\.length\} without Spotify profile/)
  assert.match(resolution, /ConfirmDialog[\s\S]*onConfirm=\{\(\) => \{ onCreateRemaining\(remaining\)/, 'the bulk action asks first and names the count')
  assert.match(importer, /const acceptSuggestions = \(\) => \{\s*setEntities\(\(current\) => new Map\(\[\.\.\.current\]\.map\(\(\[key, state\]\) =>\s*\[key, !state\.resolution && state\.suggestion/, 'Accept suggestions takes only recorded suggestions')
  assert.match(importer, /resolution: \{ mode: 'new', spotify: false \}/, 'the bulk action creates without Spotify and nothing else')
  assert.doesNotMatch(importer + resolution, /is_active|tracking: true|startTracking/, 'the importer never enables release tracking')
})
