// Show and Venue Management: the directory query rules, completeness gaps, venue aliases and merge, alias suggestions in venue
// search and Bulk Import review, and audit wording. Nothing here reaches Supabase or a provider: every one is stubbed.
// Database behaviour (MIG-052 functions, grants, ambiguity, merge atomicity, audit) is in
// tests/db/features/show-and-venue-management-database.mjs, run by tests/db/baseline.test.mjs. All data is synthetic.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { V1, V2, reset, t, root, ADMIN } from '../helpers/app/administration-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const directories = await import('../../lib/admin-directories.ts')
const review = await import('../../lib/show-import/review.ts')
const audit = await import('../../lib/audit.ts')
const showDirectoryRoute = await import('../../app/api/shows/directory/route.ts')
const venueDirectoryRoute = await import('../../app/api/venues/directory/route.ts')
const aliasRoute = await import('../../app/api/venues/[id]/aliases/route.ts')
const mergeRoute = await import('../../app/api/venues/merge/route.ts')
const integrationsRoute = await import('../../app/api/admin/integrations/route.ts')
const dataRoute = await import('../../app/api/admin/data/route.ts')
const venuesRoute = await import('../../app/api/venues/route.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')
const params = (id) => ({ params: Promise.resolve({ id }) })
const req = (path, method = 'GET', payload) => new NextRequest(`http://localhost${path}`, {
  method, headers: { 'content-type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
})

// ---- / 22B directory rules -------------------------------------------------------------------------------------------

test('directory queries: strict, bounded, and only known filters and sorts', () => {
  const ok = (schema, value) => schema.safeParse(value).success
  assert.ok(ok(directories.showDirectoryQuery, { q: 'night', when: 'upcoming', year: '2026', flag: 'no_lineup', sort: 'venue', offset: '25', limit: '25' }))
  for (const bad of [{ limit: '101' }, { limit: '0' }, { offset: '-1' }, { flag: 'everything' }, { sort: 'random' }, { when: 'later' }, { venue_id: 'nope' }, { extra: '1' }, { q: 'x'.repeat(101) }]) {
    assert.ok(!ok(directories.showDirectoryQuery, bad), JSON.stringify(bad))
  }
  assert.ok(ok(directories.venueDirectoryQuery, { q: 'lant', filter: 'duplicates', sort: 'shows' }))
  for (const bad of [{ filter: 'all' }, { sort: 'size' }, { limit: '500' }, { view: 'duplicates' }]) assert.ok(!ok(directories.venueDirectoryQuery, bad))
  assert.ok(!ok(directories.aliasBody, { alias: '   ' }))
  assert.ok(!ok(directories.aliasBody, { alias: 'x'.repeat(201) }))
  assert.ok(!ok(directories.mergeBody, { source_id: V1, target_id: V2 }), 'the previewed show count is required')
  assert.deepEqual(directories.queryObject(new URLSearchParams('q=&sort=title&when=past')), { sort: 'title', when: 'past' })
})

test('completeness: gaps come from the data, in display order; optional fields are never gaps', () => {
  const show = { poster_url: null, lineup_count: 2, headliner_count: 0, unlinked_count: 1, venue_id: null, time_irregular: true }
  assert.deepEqual(directories.showGaps(show), ['no_poster', 'unlinked', 'no_venue', 'time'], 'a show without a headliner is valid (FT-0357): no gap, only a filter')
  assert.deepEqual(directories.showGaps({ ...show, lineup_count: 0, unlinked_count: 0 }), ['no_poster', 'no_lineup', 'no_venue', 'time'])
  assert.deepEqual(directories.showGaps({ poster_url: 'x', lineup_count: 3, headliner_count: 1, unlinked_count: 0, venue_id: V1, time_irregular: false }), [])
  assert.deepEqual(Object.keys(directories.SHOW_FLAG_LABELS), [...directories.SHOW_FLAGS])
})

test('routes: members and visitors are refused before any database function runs', async () => {
  for (const [who, status] of [['member', 403], ['anonymous', 401]]) {
    reset(who)
    t().rpc = () => assert.fail('no database function for a non-administrator')
    for (const call of [
      () => showDirectoryRoute.GET(req('/api/shows/directory')),
      () => venueDirectoryRoute.GET(req('/api/venues/directory')),
      () => venueDirectoryRoute.GET(req('/api/venues/directory?view=duplicates')),
      () => aliasRoute.POST(req(`/api/venues/${V1}/aliases`, 'POST', { alias: 'The Lant' }), params(V1)),
      () => aliasRoute.DELETE(req(`/api/venues/${V1}/aliases`, 'DELETE', { alias: 'The Lant' }), params(V1)),
      () => mergeRoute.POST(req('/api/venues/merge', 'POST', { source_id: V1, target_id: V2, expected_shows: 0 })),
      () => integrationsRoute.GET(),
      () => dataRoute.GET(),
    ]) {
      const response = await call()
      assert.equal(response.status, status)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
    }
    assert.deepEqual(t().rpcCalls, [])
  }
})

test('reads: validated queries reach the database functions on the administrator session', async () => {
  reset()
  t().rpc = (name, args) => ({ data: { name, args }, error: null })
  const shows = await showDirectoryRoute.GET(req(`/api/shows/directory?q=orchard&when=past&venue_id=${V1}&flag=no_poster&sort=date_asc&offset=25&limit=25`))
  assert.equal(shows.status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['admin_show_directory', { p: { q: 'orchard', when: 'past', venue_id: V1, flag: 'no_poster', sort: 'date_asc', offset: 25, limit: 25 } }])
  assert.equal((await showDirectoryRoute.GET(req('/api/shows/directory?flag=all'))).status, 400)
  await venueDirectoryRoute.GET(req('/api/venues/directory?filter=aliases&sort=shows'))
  assert.deepEqual(t().rpcCalls.at(-1), ['admin_venue_directory', { p: { filter: 'aliases', sort: 'shows' } }])
  await venueDirectoryRoute.GET(req('/api/venues/directory?view=duplicates'))
  assert.deepEqual(t().rpcCalls.at(-1), ['admin_venue_duplicates', undefined])
  t().rpc = () => ({ data: null, error: { code: '42501' } })
  assert.equal((await showDirectoryRoute.GET(req('/api/shows/directory'))).status, 403, 'the database refusal is respected')
})

test('other names: added, refused when ambiguous or the same as the name, and validated before the database', async () => {
  reset()
  const answers = {
    added: { status: 'added', aliases: ['The Lant'] },
    ambiguous: { status: 'ambiguous', conflict: { id: V2, name: 'Lanternworks Annex', city: 'Cambridge' } },
    same_as_name: { status: 'same_as_name' },
    not_found: { status: 'not_found' },
    unchanged: { status: 'unchanged', aliases: ['The Lant'] },
  }
  let next = 'added'
  t().rpc = () => ({ data: answers[next], error: null })
  const post = () => aliasRoute.POST(req(`/api/venues/${V1}/aliases`, 'POST', { alias: '  The Lant ' }), params(V1))
  let response = await post()
  assert.equal(response.status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['add_venue_alias', { p_venue_id: V1, p_alias: 'The Lant' }])
  next = 'ambiguous'
  response = await post()
  assert.equal(response.status, 409)
  assert.match((await response.json()).error, /Lanternworks Annex in Cambridge already uses that name/)
  next = 'same_as_name'
  assert.equal((await post()).status, 409)
  next = 'not_found'
  assert.equal((await post()).status, 404)
  next = 'unchanged'
  assert.equal((await post()).status, 200)
  const calls = t().rpcCalls.length
  assert.equal((await aliasRoute.POST(req(`/api/venues/${V1}/aliases`, 'POST', { alias: '' }), params(V1))).status, 400)
  assert.equal((await aliasRoute.POST(req('/api/venues/not-a-uuid/aliases', 'POST', { alias: 'x' }), params('not-a-uuid'))).status, 400)
  assert.equal(t().rpcCalls.length, calls, 'invalid input never reaches the database')
  await aliasRoute.DELETE(req(`/api/venues/${V1}/aliases`, 'DELETE', { alias: 'The Lant' }), params(V1))
  assert.equal(t().rpcCalls.at(-1)[0], 'remove_venue_alias')
})

test('merge: the previewed show count is sent; a stale preview, a missing venue or the same venue changes nothing', async () => {
  reset()
  let answer = { status: 'merged', target: V2, shows_moved: 3, aliases_moved: 1, aliases_dropped: [], name_kept_as_alias: true, aliases: ['Old Name'] }
  t().rpc = () => ({ data: answer, error: null })
  const merge = (body) => mergeRoute.POST(req('/api/venues/merge', 'POST', body))
  let response = await merge({ source_id: V1, target_id: V2, expected_shows: 3 })
  assert.equal(response.status, 200)
  assert.deepEqual(t().rpcCalls.at(-1), ['merge_venues', { p_source: V1, p_target: V2, p_expected_shows: 3 }])
  answer = { status: 'stale', show_count: 4 }
  response = await merge({ source_id: V1, target_id: V2, expected_shows: 3 })
  assert.equal(response.status, 409)
  assert.equal((await response.json()).show_count, 4)
  answer = { status: 'not_found' }
  assert.equal((await merge({ source_id: V1, target_id: V2, expected_shows: 0 })).status, 404)
  const calls = t().rpcCalls.length
  assert.equal((await merge({ source_id: V1, target_id: V1, expected_shows: 0 })).status, 400)
  assert.equal((await merge({ source_id: V1, target_id: V2 })).status, 400)
  assert.equal(t().rpcCalls.length, calls)
  // Merging is never automatic: only this route calls merge_venues, and nothing in the importer does.
  assert.doesNotMatch(source('lib/show-import/review.ts') + source('app/api/show-import/admin/resolve/route.ts'), /merge_venues/)
})

// ---- Alias suggestions -----------------------------------------------------------------------------------------------------

test('venue search: another name finds its venue, marked with the name it matched; nothing is linked', async () => {
  reset()
  t().tables.venues = [
    { id: V1, name: 'Lanternworks Hall', city: 'Cambridge', address: null, image_url: null, shows: [{ count: 4 }] },
    { id: V2, name: 'Harborview Rock Club', city: 'Boston', address: null, image_url: null, shows: [{ count: 9 }] },
  ]
  t().tables.venue_aliases = [{ venue_id: V1, alias: 'The Lant' }]
  const found = await (await venuesRoute.GET(req('/api/venues?q=lant'))).json()
  assert.deepEqual(found.venues.map((v) => [v.name, v.show_count, v.matched_alias ?? null]), [['Lanternworks Hall', 4, null]], 'a name match is not marked as an alias')
  const byAlias = await (await venuesRoute.GET(req('/api/venues?q=the lan'))).json()
  assert.deepEqual(byAlias.venues.map((v) => [v.name, v.matched_alias]), [['Lanternworks Hall', 'The Lant']])
})

test('rollout order: before MIG-052 is applied, venue search and the Bulk Import review work by name as before, without swallowing real DB/auth errors', async () => {
  reset()
  t().tables.venues = [{ id: V1, name: 'Lanternworks Hall', city: 'Lakeport', address: null, image_url: null, shows: [{ count: 4 }] }]
  t().tables.venue_aliases = 'missing'
  const quiet = console.error
  console.error = () => {}
  try {
    const response = await venuesRoute.GET(req('/api/venues?q=lant'))
    assert.equal(response.status, 200, 'the venue search in the show editor keeps working without the new table')
    assert.deepEqual((await response.json()).venues.map((v) => [v.name, v.show_count, v.matched_alias ?? null]), [['Lanternworks Hall', 4, null]])

    t().tables.venue_aliases = 'denied'
    const deniedResponse = await venuesRoute.GET(req('/api/venues?q=lant'))
    assert.equal(deniedResponse.status, 500, 'an unrelated DB or authorization error is never silently swallowed')
  } finally { console.error = quiet }
  const resolve = source('app/api/show-import/admin/resolve/route.ts')
  const read = resolve.slice(resolve.indexOf('async function readVenues'), resolve.indexOf('async function readVenues') + 1200)
  assert.match(read, /from\('venue_aliases'\)[\s\S]*?isMissingTableError/, 'the import review falls back only on a missing table, never swallowing other errors')
})

test('Bulk Import: another name of one venue in the same city is a suggestion to confirm, never automatic', () => {
  const venue = (id, name, city, aliases = []) => ({ id, name, city, address: null, slug: null, aliases })
  const all = [venue(V1, 'Lanternworks Hall', 'Cambridge', ['The Lant']), venue(V2, 'The Lant', 'Portland')]
  const found = review.venueCandidates({ name: 'The Lant', city: 'Cambridge' }, all)
  assert.deepEqual(found.map((c) => [c.id, c.reason]), [[V1, 'alias'], [V2, 'similar']])
  assert.equal(found[0].reason, 'alias', 'an alias in the same city outranks a same-name venue elsewhere')
  // Another city's alias is never an alias match.
  assert.ok(!review.venueCandidates({ name: 'The Lant', city: 'Boston' }, all).some((c) => c.reason === 'alias'))
  const manifest = { venues: [{ ref: 'v1', name: 'The Lant', city: 'Cambridge' }], artists: [], groups: [], shows: [] }
  const state = review.initialEntityState(manifest, 'venue', 'v1', { venues: { v1: found }, artists: {}, groups: {}, shows: [] })
  assert.equal(state.resolution, null, 'the administrator confirms')
  assert.deepEqual(state.suggestion, { mode: 'existing', id: V1 })
  assert.match(state.note, /also known by this name: confirm/)
  // Two venues answering to the name (data that predates the ambiguity rule) suggest nothing.
  const twice = review.initialEntityState(manifest, 'venue', 'v1', { venues: { v1: [{ ...all[0], reason: 'alias' }, { ...venue(V2, 'Other', 'Cambridge'), reason: 'alias' }] }, artists: {}, groups: {}, shows: [] })
  assert.equal(twice.suggestion, null)
  assert.match(source('components/show-import/EntityResolution.tsx'), /alias: 'another name of this venue'/)
  // The venue catalog export is unchanged: aliases are read only for matching.
  assert.doesNotMatch(source('app/api/show-import/admin/venues/route.ts'), /venue_aliases/)
})

// ---- Audit wording ---------------------------------------------------------------------------------------------------------

test('audit wording: other names and a venue merge read as sentences', () => {
  const change = (fields) => ({ entity_type: 'venue', entity_id: V2, entity_label: 'Lanternworks Hall', entity_detail: 'Cambridge', operation: 'updated', replaced: null, ...fields })
  const event = (changes) => ({ id: 1, occurred_at: '2026-12-09T12:00:00Z', actor_kind: 'member', actor_id: ADMIN, actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes })
  const aliases = change({ changes: { aliases: { from: [], to: ['The Lant'] } } })
  assert.equal(audit.auditHeadline(event([aliases])).title, 'Updated venue “Lanternworks Hall”')
  assert.equal(audit.auditHeadline(event([aliases])).detail, 'Other names')
  assert.deepEqual(audit.auditFieldRows(aliases).map((r) => [r.label, r.before?.text, r.after?.text]), [['Other names', 'None', 'The Lant']])
  const merged = event([
    change({ changes: { merged_venue: { to: 'The Lanternworks, Cambridge' }, shows_moved: { to: 3 }, aliases: { from: [], to: ['The Lanternworks'] } } }),
    { entity_type: 'show', entity_id: 's1', entity_label: 'A show', entity_detail: '2026-11-01', operation: 'updated', replaced: null, changes: { venue_id: { from: { id: V1, name: 'The Lanternworks' }, to: { id: V2, name: 'Lanternworks Hall' } } } },
    { ...change({ entity_id: V1, entity_label: 'The Lanternworks', operation: 'deleted', changes: {} }) },
  ])
  assert.deepEqual(audit.auditHeadline(merged), { title: 'Merged venue “The Lanternworks, Cambridge” into “Lanternworks Hall”', detail: '3 shows moved', kind: 'updated' })
})
