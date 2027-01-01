// Release Management: the administrator routes, audit wording and the administration entry. Nothing here reaches Apple or
// Supabase: every one is stubbed. Constraints, grants and audit are in tests/db/features/apple-music-releases-database.mjs,
// run by tests/db/baseline.test.mjs.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t, R1, ADMIN, ok, coll, artistRecord, SP_ACT, root } from '../helpers/app/apple-music-release-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const shared = await import('../../lib/release-apple-music.ts')
const audit = await import('../../lib/audit.ts')
const sections = await import('../../lib/settings-sections.ts')
const directoryRoute = await import('../../app/api/releases/apple-music/route.ts')
const matchingRoute = await import('../../app/api/releases/apple-music/matching/route.ts')
const linkRoute = await import('../../app/api/releases/[id]/apple-music/route.ts')
const searchRoute = await import('../../app/api/releases/[id]/apple-music/search/route.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')
const params = (id) => ({ params: Promise.resolve({ id }) })
const req = (path, method = 'GET', payload, headers = {}) => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json', ...headers }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
})

// ---- Administrator routes ------------------------------------------------------------------------------------------------

const releaseRow = { id: R1, name: 'Golden Hour', release_type: 'single', release_date: '2026-11-20', total_tracks: 1, artist_id: 'a1', apple_music_id: null, artists: [{ id: SP_ACT, name: 'Example Act' }] }

test('routes: members and visitors are refused before anything is read, written or asked of Apple', async () => {
  for (const [who, status] of [['member', 403], ['anonymous', 401]]) {
    reset(who)
    t().rpc = () => assert.fail('no database function for a non-administrator')
    for (const call of [
      () => directoryRoute.GET(req('/api/releases/apple-music')),
      () => matchingRoute.GET(),
      () => matchingRoute.PATCH(req('/api/releases/apple-music/matching', 'PATCH', { enabled: true })),
      () => matchingRoute.POST(req('/api/releases/apple-music/matching', 'POST', { action: 'run' })),
      () => linkRoute.GET(req(`/api/releases/${R1}/apple-music`), params(R1)),
      () => linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { url: 'https://music.apple.com/us/album/x/1000001', expected_apple_music_id: null }), params(R1)),
      () => searchRoute.GET(req(`/api/releases/${R1}/apple-music/search`), params(R1)),
    ]) {
      assert.equal((await call()).status, status)
    }
    assert.equal(t().serviceClients, 0)
    assert.deepEqual(t().fetches, [])
  }
})

test('directory: validated filters go to the database function on the administrator session', async () => {
  reset()
  t().rpc = (name, args) => ({ data: { releases: [], total: 0, offset: args.p_filter.offset, limit: args.p_filter.limit, counts: {} }, error: null })
  const response = await directoryRoute.GET(req('/api/releases/apple-music?search=golden&status=failed&sort=title&offset=50'))
  assert.equal(response.status, 200)
  assert.deepEqual(t().rpcCalls[0], ['session', 'admin_release_apple_music', { p_filter: { search: 'golden', status: 'failed', sort: 'title', offset: 50, limit: 50 } }])
  assert.equal((await directoryRoute.GET(req('/api/releases/apple-music?status=everything'))).status, 400)
})

test('matching: switch on the session; "Run a batch now" uses the service role only after the administrator check', async () => {
  reset()
  t().rpc = (name, args, kind) => {
    if (name === 'set_apple_music_release_matching') return { data: { status: 'updated', enabled: args.p_enabled }, error: null }
    if (name === 'apple_music_release_worker_begin') { assert.equal(kind, 'service'); assert.equal(args.p_trigger, 'administrator'); assert.equal(args.p_started_by, ADMIN); return { data: { status: 'busy' }, error: null } }
    if (name === 'retry_failed_release_apple_music') return { data: 3, error: null }
    return assert.fail(name)
  }
  assert.deepEqual(await (await matchingRoute.PATCH(req('/api/releases/apple-music/matching', 'PATCH', { enabled: true }))).json(), { status: 'updated', enabled: true })
  assert.equal(t().rpcCalls[0][0], 'session')
  assert.equal((await matchingRoute.PATCH(req('/api/releases/apple-music/matching', 'PATCH', { enabled: 'yes' }))).status, 400)
  assert.deepEqual(await (await matchingRoute.POST(req('/api/releases/apple-music/matching', 'POST', { action: 'run' }))).json(), { status: 'busy' })
  assert.equal(t().serviceClients, 1)
  assert.deepEqual(await (await matchingRoute.POST(req('/api/releases/apple-music/matching', 'POST', { action: 'retry_failed' }))).json(), { retried: 3 })
})

test('manual link: a pasted link is checked with Apple before anything is stored; a failure or a wrong page changes nothing', async () => {
  const row = { id: R1, apple_music_id: '1000001', apple_music_url: 'https://music.apple.com/gb/album/golden-hour/1000001', apple_music_kind: 'album', link_method: 'manual', search_disabled: false }
  const setup = () => {
    reset()
    t().rpc = (name, args) => name === 'claim_apple_music_request' ? (assert.equal(args.p_kind, 'interactive'), { data: 0, error: null })
      : name === 'set_release_apple_music' ? { data: { status: 'linked' }, error: null }
      : name === 'admin_release_apple_music' ? (assert.equal(args.p_filter.release_id, R1), { data: { releases: [row] }, error: null })
      : assert.fail(name)
  }
  setup()
  t().apple = () => ok(coll({ id: 1000001, name: 'Golden Hour - Single' }))
  const linked = await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { url: 'https://music.apple.com/gb/album/golden-hour/1000001?l=en', expected_apple_music_id: null }), params(R1))
  assert.equal(linked.status, 200)
  assert.equal(t().fetches[0], 'https://itunes.apple.com/lookup?id=1000001&country=gb')
  const set = t().rpcCalls.find(([, name]) => name === 'set_release_apple_music')
  assert.deepEqual(set[2], { p_release_id: R1, p_id: '1000001', p_url: 'https://music.apple.com/us/album/golden-hour-single/1000001', p_kind: 'album', p_expected_id: null, p_search_disabled: false })
  assert.equal((await linked.json()).state.link_method, 'manual')

  setup()
  const artist = await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { url: 'https://music.apple.com/us/artist/example-act/5000001', expected_apple_music_id: null }), params(R1))
  assert.equal(artist.status, 400)
  assert.match((await artist.json()).error, /artist profile/)
  assert.deepEqual(t().fetches, [], 'an artist link is refused without asking Apple')

  // Distinct numbers: the shared client remembers a successful answer for a day.
  for (const [answer, status, number] of [[() => ok(artistRecord(5000001, 'Example Act')), 400, '1000051'], [() => new Response('', { status: 503 }), 502, '1000052']]) {
    setup()
    t().apple = answer
    const failed = await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { apple_music_id: number, kind: 'album', expected_apple_music_id: '1000009' }), params(R1))
    assert.equal(failed.status, status)
    assert.ok(!t().rpcCalls.some(([, name]) => name === 'set_release_apple_music'), 'a failed attempt never overwrites the existing link')
  }
})

test('unlink and "Don\'t search": the two unlink choices and the switch reach the database functions', async () => {
  reset()
  t().rpc = (name) => name === 'admin_release_apple_music' ? { data: { releases: [{ id: R1, search_disabled: true }] }, error: null } : { data: { status: name === 'set_release_apple_music' ? 'unlinked' : 'updated' }, error: null }
  await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { unlink: true, searches: 'disable', expected_apple_music_id: '1000001' }), params(R1))
  await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { unlink: true, searches: 'allow', expected_apple_music_id: '1000001' }), params(R1))
  await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { search_disabled: true }), params(R1))
  const calls = t().rpcCalls.filter(([, name]) => name !== 'admin_release_apple_music').map(([, name, args]) => [name, args.p_search_disabled ?? args.p_disabled, args.p_id ?? null])
  assert.deepEqual(calls, [['set_release_apple_music', true, null], ['set_release_apple_music', false, null], ['set_release_apple_music_search', true, null]])
  assert.deepEqual(t().fetches, [], 'unlinking asks nothing of Apple')
  assert.equal((await linkRoute.POST(req(`/api/releases/${R1}/apple-music`, 'POST', { unlink: true }), params(R1))).status, 400, 'an unlink must choose what happens next')
})

test('search: the same engine as automatic matching, every candidate scored, the best marked, nothing written', async () => {
  reset()
  t().releases = [releaseRow]
  t().artists = [{ id: 'a1', artist_name: 'Example Act', spotify_id: SP_ACT, apple_music_artist_id: '5000001' }]
  t().rpc = (name) => (name === 'claim_apple_music_request' ? { data: 0, error: null } : assert.fail(name))
  t().apple = (url) => url.pathname === '/lookup' ? ok(artistRecord(5000001, 'Example Act'), coll({ id: 1000001, name: 'Golden Hour - Single' }), coll({ id: 1000002, name: 'Golden Hour - Single', explicit: 'cleaned' }))
    : ok(coll({ id: 1000020, name: 'Golden Hour (Remix) - Single' }))
  const response = await searchRoute.GET(req(`/api/releases/${R1}/apple-music/search`), params(R1))
  assert.equal(response.status, 200)
  const data = await response.json()
  assert.equal(data.decision, 'match')
  assert.deepEqual(data.candidates.map((c) => [c.id, c.recommended, c.rejected]), [['1000001', true, null], ['1000002', false, null], ['1000020', false, 'Different version (remix)']])
  assert.equal(data.candidates[0].type_label, 'Single')
  assert.equal(t().fetches[0], 'https://itunes.apple.com/lookup?id=5000001&entity=album&limit=200&sort=recent&country=US', 'the linked Apple artist is used')
  assert.deepEqual(t().rpcCalls.map(([, name, args]) => [name, args.p_kind]), [['claim_apple_music_request', 'interactive'], ['claim_apple_music_request', 'interactive']])
})

// ---- Audit, settings and the shared module ----------------------------------------------------------------------------------

test('audit wording: manual release link changes and the matching switch read as sentences', () => {
  const event = (changes) => ({ id: 1, occurred_at: '2026-12-09T12:00:00Z', actor_kind: 'member', actor_id: ADMIN, actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes })
  const change = (entity_type, changes, label = 'Golden Hour') => ({ entity_type, entity_id: R1, entity_label: label, entity_detail: '2026-11-20', operation: 'updated', replaced: null, changes })
  assert.equal(audit.auditHeadline(event([change('release', { apple_music_url: { to: 'https://music.apple.com/us/album/x/1' } })])).title, 'Linked release “Golden Hour” to Apple Music')
  assert.equal(audit.auditHeadline(event([change('release', { apple_music_url: { from: 'a', to: 'b' } })])).title, 'Changed the Apple Music link of release “Golden Hour”')
  const removed = audit.auditHeadline(event([change('release', { apple_music_url: { from: 'a' }, apple_music_search: { from: 'automatic', to: 'off' } })]))
  assert.equal(removed.title, 'Removed the Apple Music link of release “Golden Hour”')
  assert.equal(removed.detail, "Set to Don't search")
  assert.equal(audit.auditHeadline(event([change('release', { apple_music_search: { from: 'automatic', to: 'off' } })])).title, "Set release “Golden Hour” to Don't search")
  assert.equal(audit.auditHeadline(event([change('release_matching', { enabled: { from: false, to: true } }, 'Automatic Apple Music matching')])).title, 'Turned on automatic Apple Music matching')
  assert.equal(audit.auditHeadline(event([change('feature_setting', { alerts: { from: false, to: true } }, 'Pushover alerts: scheduled jobs')])).title, 'Turned on Pushover alerts: scheduled jobs')
  assert.equal(audit.auditHeadline(event([change('feature_setting', { spotify_refresh: { from: false, to: true } }, 'Spotify metadata refresh')])).title, 'Turned on the automatic Spotify metadata refresh')
  assert.equal(audit.auditHeadline(event([change('feature_setting', { spotify_refresh: { from: true, to: false } }, 'Spotify metadata refresh')])).title, 'Turned off the automatic Spotify metadata refresh')
  assert.equal(audit.auditHeadline(event([change('feature_setting', { spotify_wait: { from: '2094-01-01T00:00:00+00:00', to: null } }, 'Spotify metadata refresh')])).title, 'Ended the wait Spotify had asked for')
  assert.equal(audit.auditHeadline(event([change('feature_setting', { alert_test: { from: null, to: true } }, 'Pushover alerts')])).title, 'Sent a test of Pushover alerts')
  assert.deepEqual(audit.auditFieldRows(change('release', { apple_music_search: { from: 'automatic', to: 'off' } })).map((r) => [r.label, r.before?.text, r.after?.text]),
    [['Automatic Apple Music search', 'Automatic', "Don't search"]])
  assert.ok(audit.AUDIT_RECORDS.some(([value]) => value === 'release'))
})

test('Release Management: an administrator destination with its own server check, and the backfill estimate', () => {
  const entry = sections.administrationSections.find((s) => s.id === 'release-management')
  assert.equal(entry.href, '/profile/settings/admin/releases')
  assert.match(source('app/profile/settings/admin/releases/page.tsx'), /requireSettingsAdmin\('release-management'\)/)
  assert.match(source('components/releases/ReleaseManagement.tsx'), /AdminWorkspaceLayout section="release-management"/)
  assert.equal(shared.estimateBackfill(0), null)
  assert.equal(shared.estimateBackfill(30), 'under an hour')
  assert.equal(shared.estimateBackfill(720), 'about 10 hours')
  assert.equal(shared.estimateBackfill(1227), 'about 18 hours')
  assert.equal(shared.estimateBackfill(5000), 'about 3 days')
  assert.deepEqual([...shared.RELEASE_STATUS_FILTERS], ['all', 'linked', 'automatic', 'manual', 'unmatched', 'failed', 'not_searched', 'disabled'])
})

// MIG-083: a switch that is on is not proof that matching runs. Without a scheduler calling in, nothing is searched, and the
// administration pages say so instead of reading as working.
test('scheduler heartbeat: whether anything calls the worker, and what administrators are told', () => {
  const now = '2026-12-18T12:00:00Z'
  const base = { enabled: true, changed_at: null, changed_by: null, running: false, counts: {}, runs: [], budget: { total: 0, background: 0, paused: false } }
  assert.equal(shared.matchingScheduler(base, now), 'unrecorded', 'a database before MIG-083 says nothing about the scheduler')
  assert.deepEqual(shared.matchingAttention(base, now), [], 'nothing is claimed without the heartbeat')
  assert.equal(shared.matchingScheduler({ ...base, scheduler_called_at: null }, now), 'never')
  assert.equal(shared.matchingScheduler({ ...base, scheduler_called_at: '2026-12-18T11:46:00Z' }, now), 'calling')
  assert.equal(shared.matchingScheduler({ ...base, scheduler_called_at: '2026-12-18T11:44:00Z' }, now), 'silent', 'three missed five-minute calls')
  assert.match(shared.matchingAttention({ ...base, scheduler_called_at: null }, now)[0].text, /on, but no scheduler has ever called it/)
  assert.equal(shared.matchingAttention({ ...base, scheduler_called_at: null }, now)[0].tone, 'warning')
  assert.match(shared.matchingAttention({ ...base, scheduler_called_at: '2026-12-18T10:00:00Z' }, now)[0].text, /has not called in the last 15 minutes/)
  assert.deepEqual(shared.matchingAttention({ ...base, scheduler_called_at: '2026-12-18T11:58:00Z' }, now), [], 'on and called: nothing to say')
  assert.match(shared.matchingAttention({ ...base, enabled: false, scheduler_called_at: '2026-12-18T11:58:00Z' }, now)[0].text, /scheduler is calling, but automatic Apple Music matching is off/)
  assert.deepEqual(shared.matchingAttention({ ...base, enabled: false, scheduler_called_at: null }, now).map((n) => n.tone), ['info'], 'off with nothing calling is a resting state (also the demo), not a warning')
  assert.match(shared.matchingAttention({ ...base, enabled: false, scheduler_called_at: null }, now)[0].text, /off and no scheduler is calling/)
  const ago = (iso) => `at ${iso}`
  assert.equal(shared.schedulerLine({ ...base, scheduler_called_at: null }, now, ago), 'Not calling, no call ever recorded')
  assert.equal(shared.schedulerLine({ ...base, scheduler_called_at: '2026-12-18T11:58:00Z' }, now, ago), 'Calling, last call at 2026-12-18T11:58:00Z')
  // Both administration pages show the heartbeat and the warnings; neither creates or changes a schedule.
  assert.match(source('components/admin/ReleaseMatchingCard.tsx'), /matchingAttention\(status, now\)/)
  assert.match(source('components/admin/ReleaseMatchingCard.tsx'), /schedulerLine\(status, now/)
  assert.match(source('components/releases/MatchingSummary.tsx'), /matchingAttention\(status, at\)/)
  assert.match(source('components/admin/IntegrationsOverview.tsx'), /matchingNotices\(facts\.release_matching, facts\.generated_at\)/)
})
