// V2.1 Task 7: the show recycling bin and bulk removal (FT-0304, FT-0310), manual artist consolidation (FT-0138), diagnostic-count
// navigation (FT-0239) and audit-log actor exclusion (FT-0242): the request schemas, the routes, the wording and what the pages
// link to. Nothing here reaches Supabase: every call is stubbed. Database behaviour (RLS, atomicity, restore, merge rules, the
// integration guards) is in tests/db/features/show-recycling-database.mjs, artist-merge-database.mjs and
// audit-exclusion-database.mjs, run by tests/db/baseline.test.mjs. All data is synthetic.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { V1, V2, reset, t, root, ADMIN } from '../helpers/app/administration-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { migrationRel } from '../helpers/database/migration-source.mjs'

const recycling = await import('../../lib/show-recycling.ts')
const merging = await import('../../lib/artist-merge.ts')
const audit = await import('../../lib/audit.ts')
const diagnostics = await import('../../lib/data-diagnostics.ts')
const directories = await import('../../lib/admin-directories.ts')
const artistDirectory = await import('../../lib/artist-directory.ts')
const sections = await import('../../lib/settings-sections.ts')
const recyclingRoute = await import('../../app/api/shows/recycling/route.ts')
const mergeRoute = await import('../../app/api/artists/merge/route.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')
const req = (path, method = 'GET', payload) => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
})
const S1 = 'f7040000-0000-4000-8000-000000000001'
const S2 = 'f7040000-0000-4000-8000-000000000002'

// ---- Request schemas ------------------------------------------------------------------------------------------------------------

test('recycling requests: strict, bounded, and purging needs the typed word', () => {
  const ok = (value) => recycling.recyclingAction.safeParse(value).success
  assert.ok(ok({ action: 'preview', ids: [S1] }))
  assert.ok(ok({ action: 'recycle', ids: [S1, S2], note: 'Entered twice' }))
  assert.ok(ok({ action: 'restore', ids: [S1] }))
  assert.ok(ok({ action: 'purge', ids: [S1], confirm: 'DELETE' }))
  for (const bad of [
    { action: 'purge', ids: [S1] }, { action: 'purge', ids: [S1], confirm: 'delete' }, { action: 'purge', ids: [S1], confirm: 'yes' },
    { action: 'recycle', ids: [] }, { action: 'recycle', ids: [S1, S1] }, { action: 'recycle', ids: ['not-an-id'] },
    { action: 'recycle', ids: Array.from({ length: 101 }, (_, i) => `f7040000-0000-4000-8000-${String(1000 + i).padStart(12, '0')}`) },
    { action: 'recycle', ids: [S1], note: 'x'.repeat(501) }, { action: 'recycle', ids: [S1], extra: true }, { action: 'delete', ids: [S1] }, { ids: [S1] },
  ]) assert.ok(!ok(bad), JSON.stringify(bad).slice(0, 80))
  assert.ok(ok({ action: 'recycle', ids: Array.from({ length: 100 }, (_, i) => `f7040000-0000-4000-8000-${String(1000 + i).padStart(12, '0')}`) }), 'a hundred shows at a time')
  assert.ok(recycling.recyclingListQuery.safeParse({ q: 'night', offset: '25', limit: '25' }).success)
  assert.ok(!recycling.recyclingListQuery.safeParse({ limit: '500' }).success)
  assert.ok(!recycling.recyclingListQuery.safeParse({ sort: 'x' }).success)
})

test('what a show holds is described in words, and empty counts are left out', () => {
  const none = { rsvps: 0, going: 0, expenses: 0, ticket_records: 0, attendance_selections: 0, guests: 0, companion_records: 0, presales: 0, merchandise_links: 0 }
  assert.deepEqual(recycling.dependencySummary(none), [])
  const some = { ...none, rsvps: 3, going: 2, expenses: 1, presales: 2 }
  assert.deepEqual(recycling.dependencySummary(some), ['3 RSVPs (2 going)', '1 expense record', '2 presales (cancelled when the show is recycled)'])
  assert.equal(recycling.sumDependencies([some, some]).rsvps, 6)
})

test('artist merge requests: two different artists, the digest of the preview, and explicit profile choices only', () => {
  const ok = (value) => merging.artistMergeBody.safeParse(value).success
  const digest = 'a'.repeat(32)
  assert.ok(ok({ source_id: V1, target_id: V2, digest }))
  assert.ok(ok({ source_id: V1, target_id: V2, digest, resolution: { spotify: 'source', apple_music: 'target', soundcloud: 'source' } }))
  for (const bad of [{ source_id: V1, target_id: V2 }, { source_id: V1, target_id: V2, digest: 'short' }, { source_id: V1, digest }, { source_id: V1, target_id: V2, digest, resolution: { spotify: 'both' } },
    { source_id: V1, target_id: V2, digest, resolution: { youtube: 'source' } }, { source_id: V1, target_id: V2, digest, auto: true }]) assert.ok(!ok(bad), JSON.stringify(bad).slice(0, 80))
  assert.deepEqual(merging.artistMergeBody.parse({ source_id: V1, target_id: V2, digest }).resolution, {}, 'no choice is made on anyone\'s behalf')
  const counts = { lineup_entries: 3, shows: 2, recycled_shows: 1, attendance_entries: 1, releases: 0, followers: 2, merchandise: 1, identity_decisions: 0, secret_achievements: 0, old_addresses: 0 }
  assert.deepEqual(merging.mergeMovements(counts), ['3 lineup entries on 2 shows (1 in the recycling bin)', '1 attendance record (kept, they follow the lineup entries)', '2 followers', '1 merchandise item'])
})

// ---- The recycling route -------------------------------------------------------------------------------------------------------

test('recycling route: administrators only, one database function per action, and a changed show never half-applies', async () => {
  reset('anonymous')
  assert.equal((await recyclingRoute.GET(req('/api/shows/recycling'))).status, 401)
  assert.equal((await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'recycle', ids: [S1] }))).status, 401)
  reset('member')
  assert.equal((await recyclingRoute.GET(req('/api/shows/recycling'))).status, 403)
  assert.equal((await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'purge', ids: [S1], confirm: 'DELETE' }))).status, 403)
  assert.equal(t().rpcCalls.length, 0, 'nothing reaches the database for a member')

  reset()
  let answer = { total: 0, offset: 0, limit: 25, shows: [] }
  t().rpc = () => ({ data: answer, error: null })
  let response = await recyclingRoute.GET(req('/api/shows/recycling?q=night&offset=0&limit=25'))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(t().rpcCalls.at(-1), ['admin_recycled_shows', { p: { q: 'night', offset: 0, limit: 25 } }])
  assert.equal((await recyclingRoute.GET(req('/api/shows/recycling?limit=500'))).status, 400)

  answer = { shows: [], unavailable: [] }
  response = await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'preview', ids: [S1, S2] }))
  assert.equal(response.status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['admin_show_recycle_preview', { p_ids: [S1, S2] }])

  answer = { status: 'recycled', count: 2, ids: [S1, S2] }
  response = await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'recycle', ids: [S1, S2], note: 'Cleanup' }))
  assert.equal(response.status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['recycle_shows', { p_ids: [S1, S2], p_note: 'Cleanup' }])
  answer = { status: 'restored', count: 1, ids: [S1], possible_duplicates: [] }
  assert.equal((await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'restore', ids: [S1] }))).status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['restore_recycled_shows', { p_ids: [S1] }])
  answer = { status: 'purged', count: 1 }
  assert.equal((await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'purge', ids: [S1], confirm: 'DELETE' }))).status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['purge_recycled_shows', { p_ids: [S1] }])

  answer = { status: 'stale', unavailable: [S2] }
  response = await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'recycle', ids: [S1, S2] }))
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /changed since you reviewed/)

  const calls = t().rpcCalls.length
  for (const body of [{ action: 'purge', ids: [S1] }, { action: 'purge', ids: [S1], confirm: 'delete' }, { action: 'recycle', ids: [] }, { action: 'recycle', ids: [S1, S1] }, { action: 'nope', ids: [S1] }, null]) {
    assert.equal((await recyclingRoute.POST(req('/api/shows/recycling', 'POST', body ?? undefined))).status, 400, JSON.stringify(body))
  }
  assert.equal(t().rpcCalls.length, calls, 'invalid input never reaches the database')

  t().rpc = () => ({ data: null, error: { code: '42501', message: 'Only administrators can delete shows.' } })
  assert.equal((await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'recycle', ids: [S1] }))).status, 403, 'the database check is independent of the route check')
  t().rpc = () => ({ data: null, error: { code: 'XX000', message: 'Boom' } })
  const failed = await recyclingRoute.POST(req('/api/shows/recycling', 'POST', { action: 'recycle', ids: [S1] }))
  assert.equal(failed.status, 500)
  assert.doesNotMatch(JSON.stringify(await failed.json()), /Boom/, 'no database message leaks')
})

// ---- The artist merge route ----------------------------------------------------------------------------------------------------

test('artist merge route: administrators only, preview then merge, and every refusal changes nothing', async () => {
  const digest = 'a'.repeat(32)
  reset('anonymous')
  assert.equal((await mergeRoute.GET(req(`/api/artists/merge?source_id=${V1}&target_id=${V2}`))).status, 401)
  reset('member')
  assert.equal((await mergeRoute.POST(req('/api/artists/merge', 'POST', { source_id: V1, target_id: V2, digest }))).status, 403)
  assert.equal(t().rpcCalls.length, 0)

  reset()
  let answer = { status: 'ready', digest, shared_shows: [], profile_conflicts: [] }
  t().rpc = () => ({ data: answer, error: null })
  let response = await mergeRoute.GET(req(`/api/artists/merge?source_id=${V1}&target_id=${V2}`))
  assert.equal(response.status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['admin_artist_merge_preview', { p_source: V1, p_target: V2 }])
  answer = { status: 'not_found' }
  assert.equal((await mergeRoute.GET(req(`/api/artists/merge?source_id=${V1}&target_id=${V2}`))).status, 404)
  const calls = t().rpcCalls.length
  assert.equal((await mergeRoute.GET(req(`/api/artists/merge?source_id=${V1}&target_id=${V1}`))).status, 400)
  assert.equal((await mergeRoute.GET(req(`/api/artists/merge?source_id=${V1}`))).status, 400)
  assert.equal(t().rpcCalls.length, calls)

  const post = (body) => mergeRoute.POST(req('/api/artists/merge', 'POST', body))
  answer = { status: 'merged', entries_moved: 3, shows_affected: 2, releases_moved: 1 }
  response = await post({ source_id: V1, target_id: V2, digest, resolution: { spotify: 'source' } })
  assert.equal(response.status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['admin_merge_artists', { p_source: V1, p_target: V2, p_expected: digest, p_resolution: { spotify: 'source' } }])
  await post({ source_id: V1, target_id: V2, digest })
  assert.deepEqual(t().rpcCalls.at(-1)[1].p_resolution, {}, 'no choice is sent that the administrator did not make')

  for (const [status, expected, extra] of [['stale', 409, {}], ['unresolved', 409, { field: 'spotify' }], ['blocked', 409, { reason: 'shared_shows' }], ['blocked', 409, { reason: 'secret_achievement' }], ['not_found', 404, {}], ['invalid', 400, {}]]) {
    answer = { status, ...extra }
    response = await post({ source_id: V1, target_id: V2, digest })
    assert.equal(response.status, expected, `${status} ${JSON.stringify(extra)}`)
  }
  answer = { status: 'blocked', reason: 'secret_achievement' }
  assert.match((await (await post({ source_id: V1, target_id: V2, digest })).json()).error, /secret achievement/)
  answer = { status: 'blocked', reason: 'shared_shows' }
  assert.match((await (await post({ source_id: V1, target_id: V2, digest })).json()).error, /lists both artists|A show lists both/)

  const before = t().rpcCalls.length
  for (const body of [{ source_id: V1, target_id: V1, digest }, { source_id: V1, target_id: V2, digest: 'x' }, { source_id: V1, target_id: V2, digest, resolution: { spotify: 'neither' } }]) {
    assert.equal((await post(body)).status, 400)
  }
  assert.equal(t().rpcCalls.length, before)
  t().rpc = () => ({ data: null, error: { code: '42501', message: 'x' } })
  assert.equal((await post({ source_id: V1, target_id: V2, digest })).status, 403)
  t().rpc = () => ({ data: null, error: { code: 'XX000', message: 'Secret failure text' } })
  const failed = await post({ source_id: V1, target_id: V2, digest })
  assert.equal(failed.status, 500)
  assert.doesNotMatch(JSON.stringify(await failed.json()), /Secret failure/)

  // Merging is never automatic: only this route calls the merge, and no importer, job or cron route does.
  for (const path of ['lib/show-import/review.ts', 'app/api/show-import/admin/resolve/route.ts', 'app/api/cron/apple-music-releases/route.ts', 'app/api/artists/identities/route.ts']) {
    assert.doesNotMatch(source(path), /admin_merge_artists|artists\/merge/, path)
  }
})

// ---- Audit wording and exclusion ------------------------------------------------------------------------------------------------

const change = (type, fields) => ({ entity_type: type, entity_id: `id-${fields.entity_label}`, entity_detail: type === 'show' ? '2026-12-30' : null, operation: 'updated', replaced: null, ...fields })
const event = (changes) => ({ id: 1, occurred_at: '2026-12-30T12:00:00Z', actor_kind: 'member', actor_id: ADMIN, actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes })

test('audit wording: recycling, restoring and permanent deletion read as one sentence, one show or many', () => {
  const recycled = (label) => change('show', { entity_label: label, changes: { recycled: { to: 'In the recycling bin' } } })
  const restored = (label) => change('show', { entity_label: label, changes: { recycled: { from: 'In the recycling bin' } } })
  const purged = (label) => change('show', { entity_label: label, operation: 'deleted', changes: { purged: { to: 'Permanently deleted from the recycling bin' } } })
  assert.deepEqual(audit.auditHeadline(event([recycled('Night One')])), { title: 'Moved show “Night One” to the recycling bin', detail: 'Dec 30, 2026', kind: 'deleted' })
  assert.deepEqual(audit.auditHeadline(event([recycled('A'), recycled('B'), recycled('C')])), { title: 'Moved 3 shows to the recycling bin', detail: 'One action', kind: 'deleted' })
  assert.equal(audit.auditHeadline(event([restored('Night One')])).title, 'Restored show “Night One” from the recycling bin')
  assert.equal(audit.auditHeadline(event([restored('A'), restored('B')])).title, 'Restored 2 shows from the recycling bin')
  assert.equal(audit.auditHeadline(event([purged('Night One')])).title, 'Permanently deleted show “Night One”')
  assert.equal(audit.auditHeadline(event([purged('A'), purged('B')])).title, 'Permanently deleted 2 shows')
  assert.deepEqual(audit.auditFieldRows(recycled('Night One')).map((r) => [r.label, r.after?.text]), [['Recycling bin', 'In the recycling bin']])
})

test('audit wording: an artist merge is one headline with its counts, and what was dropped is readable', () => {
  const kept = change('artist', {
    entity_label: 'Lantern Band',
    changes: { merged_artist: { to: 'Lantern Band (live)' }, merged_entries: { to: 4 }, merged_shows: { to: 3 }, merged_releases: { to: 1 }, merge_dropped: { to: { name: 'Lantern Band (live)', kept_artist_spotify_id: 'B'.repeat(22) } } },
  })
  const removed = change('artist', { entity_label: 'Lantern Band (live)', operation: 'deleted', changes: {} })
  assert.deepEqual(audit.auditHeadline(event([kept, removed])), { title: 'Merged artist “Lantern Band (live)” into “Lantern Band”', detail: '3 shows, 1 release moved', kind: 'updated' })
  const rows = audit.auditFieldRows(kept)
  assert.deepEqual(rows.map((r) => r.label), ['Merged artist', 'Lineup entries moved', 'Shows affected', 'Releases moved', 'Not carried over'])
  assert.match(rows.at(-1).after.text, /kept artist spotify id: B{22}/)
})

test('audit exclusion: a comma-separated list of up to 20 people, sent to the database as a list; no other change to the filter', () => {
  const people = Array.from({ length: 20 }, (_, i) => `f2420000-0000-4000-8000-${String(i).padStart(12, '0')}`)
  const parsed = audit.auditQuerySchema.parse({ exclude_actors: people.slice(0, 2).join(','), record: 'show' })
  assert.deepEqual(parsed.exclude_actors, people.slice(0, 2))
  assert.deepEqual(audit.auditFilter(parsed), { kinds: 'all_and_accounts', record: 'show', exclude_actors: people.slice(0, 2) })
  assert.ok(audit.auditQuerySchema.safeParse({ exclude_actors: people.join(',') }).success)
  for (const bad of [{ exclude_actors: [...people, 'f2420000-0000-4000-8000-0000000000ff'].join(',') }, { exclude_actors: 'not-an-id' }, { exclude_actors: ',' }, { exclude_actors: '' }]) {
    assert.ok(!audit.auditQuerySchema.safeParse(bad).success, JSON.stringify(bad).slice(0, 60))
  }
  assert.ok(audit.auditQuerySchema.safeParse({}).success)
  assert.deepEqual(audit.auditFilter(audit.auditQuerySchema.parse({ actor: people[0] })), { kinds: 'all_and_accounts', actor: people[0] })
})

test('audit exclusion: the page offers it, the route stays administrator-only and read-only, and the log has no write path', () => {
  const page = source('components/audit/AuditLog.tsx')
  assert.match(page, /exclude_actors/)
  assert.match(page, /Hide changes by/)
  assert.match(page, /AUDIT_EXCLUDE_MAX/)
  const route = source('app/api/audit/admin/route.ts')
  assert.match(route, /requireAdmin/)
  assert.doesNotMatch(route, /export async function (POST|PUT|PATCH|DELETE)/)
  assert.doesNotMatch(source('lib/audit.ts'), /\.insert\(|\.update\(|\.delete\(/)
})

// ---- Diagnostic counts and filtered queues (FT-0239) ----------------------------------------------------------------------------

test('diagnostics: every finding that has a queue links to it, filtered the way it was counted, and the filter exists there', () => {
  const pages = new Set(sections.administrationSections.map((s) => s.href))
  const showFlags = new Set(directories.SHOW_FLAGS)
  const artistFilters = new Set(artistDirectory.DIRECTORY_FILTERS)
  const venueFilters = new Set(directories.VENUE_FILTERS)
  for (const [id, d] of Object.entries(diagnostics.DIAGNOSTICS)) {
    if (!d.where) { assert.equal(id, 'none', `${id} has no queue`); continue }
    const url = new URL(d.where.href, 'http://localhost')
    assert.ok(pages.has(url.pathname), `${id} links to an existing page`)
    const flag = url.searchParams.get('flag')
    if (flag) assert.ok(showFlags.has(flag), `${id}: show flag ${flag}`)
    for (const filter of url.searchParams.getAll('filter')) {
      assert.ok(url.pathname.endsWith('/artists') ? artistFilters.has(filter) : url.pathname.endsWith('/venues') ? venueFilters.has(filter) : false, `${id}: filter ${filter}`)
    }
  }
  const queue = (id) => diagnostics.DIAGNOSTICS[id].where.href
  assert.equal(queue('lineup_mirror_mismatch'), '/profile/settings/admin/shows?flag=mirror')
  assert.equal(queue('shows_placeholder_venue'), '/profile/settings/admin/shows?flag=placeholder')
  assert.equal(queue('unused_venues'), '/profile/settings/admin/venues?filter=unused')
  assert.equal(queue('artist_duplicates'), '/profile/settings/admin/artists?filter=conflicts')
  assert.equal(queue('unused_artists'), '/profile/settings/admin/artists?filter=unused')
  assert.equal(queue('artists_without_streaming'), '/profile/settings/admin/artists?filter=no-streaming&filter=in-lineup')
  assert.equal(queue('recycled_shows'), '/profile/settings/admin/shows?view=recycling')
  assert.equal(diagnostics.DIAGNOSTICS.recycled_shows.kind, 'info')
  assert.equal(diagnostics.DIAGNOSTICS.shows_without_headliner.kind, 'info', 'a valid state, counted quietly (FT-0357)')
  assert.equal(diagnostics.DIAGNOSTICS.shows_without_headliner.action, 'Nothing to do.')
})

test('diagnostics: every total with a queue is a link; only attendance, which has no queue, is not', () => {
  const labelled = diagnostics.OVERVIEW_COUNT_LABELS.map(([key]) => key)
  assert.deepEqual(Object.keys(diagnostics.OVERVIEW_COUNT_LINKS).sort(), [...labelled].sort(), 'each total decides where it leads')
  assert.deepEqual(Object.entries(diagnostics.OVERVIEW_COUNT_LINKS).filter(([, href]) => href === null).map(([key]) => key), ['attendance_going'])
  const pages = new Set(sections.administrationSections.map((s) => s.href))
  for (const [key, href] of Object.entries(diagnostics.OVERVIEW_COUNT_LINKS)) if (href) assert.ok(pages.has(new URL(href, 'http://localhost').pathname), key)
  const page = source('components/admin/DataManagement.tsx')
  assert.match(page, /OVERVIEW_COUNT_LINKS\[key\]/)
  assert.match(page, /definition\.where && \(/, 'each finding opens to a link to the page where it is dealt with')
})

test('queues: the artist and venue pages start from the address; the unused and in-lineup artist rules match the diagnostic', () => {
  assert.match(source('components/artists/ArtistManagement.tsx'), /useStartAddress\(\)/)
  assert.match(source('components/admin/VenueManagement.tsx'), /\.get\('filter'\)/)
  const base = { id: 'a', slug: null, artist_name: 'A', disambiguation: null, spotify_id: null, spotify_url: null, apple_music_artist_id: null, apple_music_url: null, soundcloud_url: null, image_url: null, is_active: false, created_at: null, show_count: 0, release_count: 0 }
  const run = (artist, filter) => artistDirectory.filterArtists([artist], { search: '', filters: new Set([filter]) }, new Map()).length
  assert.equal(run(base, 'unused'), 1)
  assert.equal(run({ ...base, show_count: 1 }, 'unused'), 0)
  assert.equal(run({ ...base, release_count: 2 }, 'unused'), 0)
  assert.equal(run({ ...base, is_active: true }, 'unused'), 0)
  assert.equal(run({ ...base, show_count: null }, 'unused'), 0, 'an unread count is never "none"')
  assert.equal(run({ ...base, show_count: 2 }, 'in-lineup'), 1)
  assert.equal(run(base, 'in-lineup'), 0)
  // FT-0358: every combination of the three links; only the artist with none of them has no streaming link.
  for (let bits = 0; bits < 8; bits++) {
    const artist = { ...base, spotify_id: bits & 1 ? 's' : null, apple_music_artist_id: bits & 2 ? '1' : null, soundcloud_url: bits & 4 ? 'https://soundcloud.com/a' : null }
    assert.equal(run(artist, 'no-streaming'), bits === 0 ? 1 : 0, `combination ${bits}`)
    assert.equal(run(artist, 'soundcloud-linked'), bits & 4 ? 1 : 0)
    assert.equal(run(artist, 'soundcloud-unlinked'), bits & 4 ? 0 : 1)
  }
  for (const flag of ['mirror', 'placeholder', 'venue_known', 'venue_differs']) assert.ok(directories.SHOW_FLAGS.includes(flag), flag)
  assert.deepEqual(Object.keys(directories.SHOW_FLAG_LABELS), [...directories.SHOW_FLAGS])
  assert.ok(!directories.showDirectoryQuery.safeParse({ flag: 'mirror' }).error)
  // FT-0362: shows nobody answered are a filter of their own, not a gap in a show's details.
  assert.deepEqual([...directories.RSVP_FLAGS], ['no_rsvp', 'no_rsvp_year'])
  assert.ok(directories.RSVP_FLAGS.every((flag) => directories.SHOW_FLAGS.includes(flag) && !directories.showDirectoryQuery.safeParse({ flag }).error))
  const gaps = directories.showGaps({ poster_url: 'x', lineup_count: 1, headliner_count: 1, unlinked_count: 0, venue_id: 'v', time_irregular: false })
  assert.deepEqual(gaps, [], 'the two queue-only flags are never shown as gaps on a row')
})

// ---- The pages -----------------------------------------------------------------------------------------------------------------

test('show pages: deleting says what it does, the bin is a view of Show Management, and bulk removal confirms with a preview', () => {
  assert.match(source('components/DeleteConfirmDialog.tsx'), /recycling bin/)
  assert.doesNotMatch(source('components/DeleteConfirmDialog.tsx'), /cannot be undone/)
  const directory = source('components/admin/ShowManagementDirectory.tsx')
  assert.match(directory, /view=recycling/)
  assert.match(directory, /<RecyclingBin \/>/)
  assert.match(directory, /Move to recycling bin/)
  assert.match(directory, /RecycleShowsDialog/)
  assert.doesNotMatch(directory, /Delete show/)
  const dialog = source('components/admin/RecycleShowsDialog.tsx')
  assert.match(dialog, /action: 'preview'/)
  assert.match(dialog, /action: 'recycle'/)
  assert.match(dialog, /confirmed/, 'a checkbox confirms the move')
  assert.doesNotMatch(dialog, /action: 'purge'/, 'moving never deletes for good')
  const bin = source('components/admin/RecyclingBin.tsx')
  assert.match(bin, /action: 'restore'/)
  assert.match(bin, /action: 'purge'/)
  assert.match(bin, /PURGE_CONFIRMATION/, 'permanent deletion needs the typed word')
  assert.match(bin, /disabled=\{typed\.trim\(\) !== PURGE_CONFIRMATION\}/)
  assert.match(source('components/ShowManagement.tsx'), /title: 'Moved to the recycling bin'/, 'an administrator is told the show moved to the bin; only its creator (FT-0058, own show within 60 minutes) sees Show deleted')
  assert.match(source('app/api/shows/[id]/route.ts'), /rpc\('recycle_shows'/)
  assert.doesNotMatch(source('app/api/shows/[id]/route.ts'), /\.delete\(\)/, 'no route deletes a show row directly')
})

test('artist page: merging is a deliberate menu action that previews, resolves conflicts explicitly and needs a typed confirmation', () => {
  assert.match(source('components/artists/ArtistManagement.tsx'), /Merge with another artist/)
  const dialog = source('components/artists/ArtistMergeDialog.tsx')
  assert.match(dialog, /\/api\/artists\/merge\?/)
  assert.match(dialog, /digest: plan\.digest/)
  assert.match(dialog, /Choose one/, 'a conflict starts with no choice')
  assert.match(dialog, /unresolved\.length === 0/)
  assert.match(dialog, /typed\.trim\(\)\.toUpperCase\(\) === CONFIRMATION/)
  assert.match(dialog, /shared_shows\.length > 0/, 'a show that lists both artists blocks the button')
  assert.doesNotMatch(source('components/artists/ArtistManagement.tsx'), /nothing is merged here\./)
})

test('administrator functions of this change are registered with the real-Auth allowlist, and no migration grants anything to anon or service_role', () => {
  const allow = source('tests/local-auth/acl-guard.mjs')
  for (const fn of ['public.recycle_shows(uuid[], text)', 'public.restore_recycled_shows(uuid[])', 'public.purge_recycled_shows(uuid[])', 'public.admin_recycled_shows(jsonb)',
    'public.admin_show_recycle_preview(uuid[])', 'public.admin_artist_merge_preview(uuid, uuid)', 'public.admin_merge_artists(uuid, uuid, text, jsonb)', 'private.show_is_recycled(uuid)']) {
    assert.ok(allow.includes(`'${fn}'`), fn)
  }
  for (const file of ['20261222100000_show_recycling_bin.sql', '20261222110000_admin_artist_merge.sql', '20261222120000_audit_actor_exclusion.sql']) {
    const sql = source(migrationRel(file))
    assert.doesNotMatch(sql, /grant [^;]*\bto\b[^;]*\b(anon|service_role)\b/i, `${file} grants nothing to anon or service_role`)
    assert.match(sql, /^begin;/m)
    assert.match(sql, /^commit;/m)
  }
})
