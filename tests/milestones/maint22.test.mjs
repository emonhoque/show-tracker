// MAINT-22: Administration Expansion and Navigation Refinement. 22E the grouped navigation model; 22A/22B the directory
// query rules, completeness gaps and the venue routes (aliases, duplicates, merge); alias suggestions in venue search and
// Bulk Import review; 22C the integration states and the read-only integrations route (no secret leaves it); 22D the data
// diagnostics (every check explained, classified and linked; aggregates only); audit wording for venue changes; 22F the
// inline export lineup. Nothing here reaches Supabase or a provider: every one is stubbed. Database behaviour (MIG-052
// functions, grants, ambiguity, merge atomicity, audit) is in tests/db/milestones/maint22-database.mjs, run by
// tests/db/baseline.test.mjs. All data is synthetic.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync, existsSync } from 'node:fs'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { recorder } from '../helpers/ui/canvas-recorder.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { chainRel } from '../helpers/database/migration-source.mjs'

const root = new URL('../../', import.meta.url)
const ADMIN = '0d220000-0000-4000-8000-000000000001'
const V1 = '0d220000-0000-4000-8000-0000000000a1'
const V2 = '0d220000-0000-4000-8000-0000000000a2'
process.env.CRON_SECRET = 'maint22-test-cron-value'
process.env.DISCORD_BOT_API_URL = 'https://maint22-discord.invalid/hook-value'
delete process.env.VERCEL_ENV

// ---- Stubs ---------------------------------------------------------------------------------------------------------------
globalThis.m22 = { who: 'admin', rpcCalls: [], tables: {}, rpc: null }
const t = () => globalThis.m22
const stubs = {
  'server-only': '',
  '@/lib/admin': `export async function requireAdmin() {
    const t = globalThis.m22
    if (t.who === 'anonymous') return { ok: false, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) }
    if (t.who === 'member') return { ok: false, response: new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }) }
    return { ok: true, userId: '${ADMIN}' }
  }`,
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.m22
    return { user: t.who === 'anonymous' ? null : { id: '${ADMIN}' }, supabase: globalThis.m22Client() }
  }`,
  '@/lib/supabase/admin': `export function createSupabaseAdminClient() { throw new Error('no service role in MAINT-22 routes') }`,
}
registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution(stubs, specifier)
    if (stubbed) return stubbed
    if (specifier.endsWith('.css')) return { shortCircuit: true, url: 'data:text/javascript,' }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

/** A PostgREST builder over t().tables[table] (rows), and rpc through t().rpc. Records every call. */
globalThis.m22Client = () => ({
  from(table) {
    const rows = t().tables[table] ?? assert.fail(`unexpected table ${table}`)
    // 'missing' answers as PostgREST does for a table that does not exist yet (a migration not applied);
    // 'denied' answers as an authorization failure (which must never be swallowed by the missing-table fallback).
    const missing = rows === 'missing'
      ? { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` }
      : rows === 'denied'
        ? { code: '42501', message: `permission denied for table ${table}` }
        : null
    const state = { filters: [], head: false, order: null, limit: Infinity, range: null }
    const matches = () => {
      let list = rows.filter((row) => state.filters.every((f) => f(row)))
      if (state.order) list = [...list].sort((a, b) => (String(a[state.order.column]) < String(b[state.order.column]) ? -1 : 1) * (state.order.ascending ? 1 : -1))
      if (state.range) return list.slice(state.range[0], state.range[1] + 1)
      return list.slice(0, state.limit)
    }
    const builder = {
      select(_columns, options) { state.head = Boolean(options?.head); return builder },
      eq(column, value) { state.filters.push((row) => row[column] === value); return builder },
      in(column, values) { state.filters.push((row) => values.includes(row[column])); return builder },
      ilike(column, pattern) {
        const needle = pattern.replace(/^%|%$/g, '').replace(/\\(.)/g, '$1').toLowerCase()
        state.filters.push((row) => String(row[column] ?? '').toLowerCase().includes(needle)); return builder
      },
      not(column, op, value) { assert.equal(op, 'is'); assert.equal(value, null); state.filters.push((row) => row[column] !== null && row[column] !== undefined); return builder },
      order(column, options) { state.order ??= { column, ascending: options?.ascending !== false }; return builder },
      range(from, to) { state.range = [from, to]; return builder },
      limit(n) { state.limit = n; return builder },
      async maybeSingle() { return { data: matches()[0] ?? null, error: null } },
      then(resolve, reject) {
        if (missing) return Promise.resolve({ data: null, error: missing }).then(resolve, reject)
        const list = matches()
        return Promise.resolve(state.head ? { data: null, count: list.length, error: null } : { data: list, error: null }).then(resolve, reject)
      },
    }
    return builder
  },
  async rpc(name, args) {
    t().rpcCalls.push([name, args])
    if (!t().rpc) throw new Error(`unexpected rpc ${name}`)
    return t().rpc(name, args)
  },
})
const reset = (who = 'admin') => Object.assign(t(), { who, rpcCalls: [], tables: {}, rpc: null })

const directories = await import('../../lib/admin-directories.ts')
const releaseDir = await import('../../lib/release-directory.ts')
const sections = await import('../../lib/settings-sections.ts')
const integrations = await import('../../lib/admin-integrations.ts')
const diagnostics = await import('../../lib/data-diagnostics.ts')
const review = await import('../../lib/show-import/review.ts')
const audit = await import('../../lib/audit.ts')
const text = await import('../../lib/artwork/text.ts')
const showDirectoryRoute = await import('../../app/api/shows/directory/route.ts')
const venueDirectoryRoute = await import('../../app/api/venues/directory/route.ts')
const releaseDirectoryRoute = await import('../../app/api/releases/directory/route.ts')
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
const MIGRATION = source(chainRel('20261209190000_administration_expansion.sql'))

// ---- 22E navigation ------------------------------------------------------------------------------------------------------

test('22E navigation: three administration groups in order, short labels, unchanged URLs, an icon for every section', () => {
  assert.deepEqual(sections.administrationGroups.map((group) => [group.id, group.label]), [['content', 'Content management'], ['community', 'Community'], ['system', 'System']])
  assert.deepEqual(sections.administrationByGroup().map(({ id, sections: list }) => [id, list.map((s) => s.label)]), [
    ['content', ['Shows', 'Artists', 'Releases', 'Venues', 'Groups', 'Bulk Import']],
    ['community', ['Registration & Members', 'Secret Badges']],
    ['system', ['Integrations & Jobs', 'Data Management', 'Audit Log']],
  ])
  const href = Object.fromEntries(sections.administrationSections.map((s) => [s.id, s.href]))
  // Existing destinations keep their addresses; the four new ones live beside them.
  assert.deepEqual(href, {
    'show-management': '/my-profile/settings/admin/shows', 'artist-management': '/my-profile/settings/admin/artists',
    'release-management': '/my-profile/settings/admin/releases', 'venue-management': '/my-profile/settings/admin/venues',
    'group-management': '/my-profile/settings/admin/groups', 'bulk-import': '/my-profile/settings/admin/bulk-importer',
    registration: '/my-profile/settings/admin/registration', 'secret-badges': '/my-profile/settings/admin/badges',
    integrations: '/my-profile/settings/admin/integrations', 'data-management': '/my-profile/settings/admin/data',
    'audit-log': '/my-profile/settings/admin/audit',
  })
  const icons = source('components/settings/admin-icons.ts')
  for (const { id } of sections.administrationSections) assert.match(icons, new RegExp(`^ +'?${id}'?: [A-Z]`, 'm'), `${id} has an icon`)
  const layout = source('components/settings/SettingsLayout.tsx')
  assert.match(layout, /role="group"/, 'each category is a labelled group')
  assert.match(layout, /settings-admin-group-label/)
  // Category headings are labels, not controls: only Administration itself collapses.
  assert.doesNotMatch(layout, /<button[^>]*settings-admin-group-label/)
  for (const [id, path] of [['show-management', 'shows'], ['venue-management', 'venues'], ['integrations', 'integrations'], ['data-management', 'data']]) {
    assert.match(source(`app/my-profile/settings/admin/${path}/page.tsx`), new RegExp(`requireSettingsAdmin\\('${id}'\\)`), `${path} page checks on the server`)
  }
})

// ---- 22A / 22B directory rules -------------------------------------------------------------------------------------------

test('22A/22B directory queries: strict, bounded, and only known filters and sorts', () => {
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

test('22A completeness: gaps come from the data, in display order; optional fields are never gaps', () => {
  const show = { poster_url: null, lineup_count: 2, headliner_count: 0, unlinked_count: 1, venue_id: null, time_irregular: true }
  assert.deepEqual(directories.showGaps(show), ['no_poster', 'no_headliner', 'unlinked', 'no_venue', 'time'])
  assert.deepEqual(directories.showGaps({ ...show, lineup_count: 0, unlinked_count: 0 }), ['no_poster', 'no_lineup', 'no_venue', 'time'])
  assert.deepEqual(directories.showGaps({ poster_url: 'x', lineup_count: 3, headliner_count: 1, unlinked_count: 0, venue_id: V1, time_irregular: false }), [])
  assert.deepEqual(Object.keys(directories.SHOW_FLAG_LABELS), [...directories.SHOW_FLAGS])
})

test('22A/22B/22C/22D routes: members and visitors are refused before any database function runs', async () => {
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

test('22A/22B reads: validated queries reach the database functions on the administrator session', async () => {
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

test('22B other names: added, refused when ambiguous or the same as the name, and validated before the database', async () => {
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

test('22B merge: the previewed show count is sent; a stale preview, a missing venue or the same venue changes nothing', async () => {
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

test('22B venue search: another name finds its venue, marked with the name it matched; nothing is linked', async () => {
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

test('22B rollout order: before MIG-052 is applied, venue search and the Bulk Import review work by name as before, without swallowing real DB/auth errors', async () => {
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

test('22B Bulk Import: another name of one venue in the same city is a suggestion to confirm, never automatic', () => {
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
  // The venue catalog export (MAINT-17) is unchanged: aliases are read only for matching.
  assert.doesNotMatch(source('app/api/show-import/admin/venues/route.ts'), /venue_aliases/)
})

// ---- 22C integrations ------------------------------------------------------------------------------------------------------

test('22C states: each integration reports one honest state from existing facts', () => {
  const run = (fields) => ({ id: 1, trigger: 'scheduled', started_at: '2026-12-09T10:00:00Z', finished_at: '2026-12-09T10:01:00Z', claimed: 2, linked: 1, unmatched: 1, ambiguous: 0, failed: 0, stale: 0, released: 0, requests: 3, stop_reason: 'done', ...fields })
  const status = (fields) => ({ enabled: true, changed_at: null, changed_by: null, running: false, counts: {}, runs: [], budget: { total: 0, background: 0, paused: false }, ...fields })
  assert.equal(integrations.stateForReleaseMatching(null), 'unknown')
  assert.equal(integrations.stateForReleaseMatching(status({ enabled: false, runs: [run()] })), 'disabled')
  assert.equal(integrations.stateForReleaseMatching(status({ running: true })), 'running')
  assert.equal(integrations.stateForReleaseMatching(status({})), 'never_run')
  assert.equal(integrations.stateForReleaseMatching(status({ runs: [run()] })), 'successful')
  assert.equal(integrations.stateForReleaseMatching(status({ runs: [run({ failed: 2 })] })), 'failed')
  assert.equal(integrations.stateForReleaseMatching(status({ runs: [run({ stop_reason: 'error' })] })), 'failed')
  assert.equal(integrations.stateForReleaseMatching(status({ runs: [run({ finished_at: null, stop_reason: null })] })), 'unknown')
  const spotify = { configured: true, artists: 10, tracked: 4, newest_check: '2026-12-01T00:00:00Z', oldest_check: '2026-11-01T00:00:00Z' }
  assert.equal(integrations.stateForSpotify({ ...spotify, configured: false }), 'not_configured')
  assert.equal(integrations.stateForSpotify({ ...spotify, tracked: 0 }), 'never_run')
  assert.equal(integrations.stateForSpotify(spotify), 'unknown', 'no run history is invented for Spotify sync')
  assert.equal(integrations.stateForDiscord({ production: false, configured: true }), 'disabled', 'outside production Discord is off (DEC-020)')
  assert.equal(integrations.stateForDiscord({ production: true, configured: false }), 'not_configured')
  assert.equal(integrations.stateForBackfill({ last: null }, false), 'not_configured')
  assert.equal(integrations.stateForBackfill({ last: null }, true), 'never_run')
  assert.equal(integrations.stateForBackfill({ last: { at: 'x', by: null, summary: 'Ran the badge backfill: 3 members, 2 awards added' } }, true), 'successful')
  assert.equal(integrations.stateForBackfill({ last: { at: 'x', by: null, summary: 'Ran the badge backfill: 3 members, 0 awards added, 1 failure' } }, true), 'failed')
  for (const state of integrations.INTEGRATION_STATES) assert.ok(integrations.INTEGRATION_STATE_LABELS[state] && integrations.INTEGRATION_STATE_TONES[state])
  assert.equal(integrations.daysBetween('2026-12-01T00:00:00Z', '2026-12-04T12:00:00Z'), 3)
})

test('22C route: read only, built from existing records, configuration as booleans, and no secret in the answer', async () => {
  reset()
  t().tables.artists = [
    { id: 'a1', is_active: true, spotify_id: 'S1', apple_music_artist_id: '1', last_checked: '2026-12-01T00:00:00Z' },
    { id: 'a2', is_active: true, spotify_id: 'S2', apple_music_artist_id: null, last_checked: '2026-11-01T00:00:00Z' },
    { id: 'a3', is_active: false, spotify_id: null, apple_music_artist_id: null, last_checked: null },
  ]
  const event = (id, entity_type, changes) => ({ id, occurred_at: '2026-12-08T12:00:00Z', actor_kind: entity_type === 'badge_backfill' ? 'operator' : 'member', actor_id: null, actor_name: entity_type === 'badge_backfill' ? null : 'Ada', actor_username: null, actor_is_admin: true, summary: null,
    changes: [{ entity_type, entity_id: 'e', entity_label: 'x', entity_detail: null, operation: 'created', replaced: null, changes }] })
  t().rpc = (name, args) => {
    if (name === 'admin_apple_music_release_status') return { data: { enabled: false, changed_at: null, changed_by: null, running: false, counts: { all: 0 }, runs: [], budget: { total: 1, background: 0, paused: false } }, error: null }
    if (name === 'admin_audit_log' && args.p_filter.record === 'badge_backfill') return { data: { events: [event(1, 'badge_backfill', { members: { to: 3 }, awards: { to: 2 }, failures: { to: 0 } })], more: false }, error: null }
    if (name === 'admin_audit_log' && args.p_filter.record === 'show_import') return { data: { events: [event(2, 'show_import', { shows: { to: 5 } })], more: false }, error: null }
    return assert.fail(`unexpected ${name}`)
  }
  const response = await integrationsRoute.GET()
  assert.equal(response.status, 200)
  const raw = await response.text()
  const facts = JSON.parse(raw)
  assert.deepEqual(facts.spotify, { configured: facts.spotify.configured, artists: 3, tracked: 2, newest_check: '2026-12-01T00:00:00Z', oldest_check: '2026-11-01T00:00:00Z' })
  assert.deepEqual(facts.apple_music, { artists: 3, linked: 1 })
  assert.equal(facts.cron_secret_configured, true)
  assert.deepEqual(facts.discord, { production: false, configured: true })
  assert.equal(facts.environment, 'local')
  assert.equal(facts.badge_backfill.last.summary, 'Ran the badge backfill: 3 members, 2 awards added')
  assert.equal(facts.bulk_import.recent[0].summary, 'Bulk imported 5 shows: No new venues, artists or groups')
  assert.deepEqual(t().rpcCalls.map(([name]) => name).sort(), ['admin_apple_music_release_status', 'admin_audit_log', 'admin_audit_log'])
  for (const secret of [process.env.CRON_SECRET, process.env.DISCORD_BOT_API_URL, 'hook-value', 'maint22-test']) assert.ok(!raw.includes(secret), `the answer never contains ${secret}`)
  // The route reads configuration only as booleans and never names a credential variable it would print.
  const code = source('app/api/admin/integrations/route.ts')
  assert.doesNotMatch(code, /SPOTIFY_CLIENT_SECRET|SPOTIFY_CLIENT_ID|SERVICE_ROLE|authorization/i)
  assert.match(code, /Boolean\(process\.env\.CRON_SECRET\)/)
  assert.match(code, /Boolean\(process\.env\.DISCORD_BOT_API_URL\)/)
  // No runner, schedule or backfill is started from Integrations & Jobs: the only actions are the existing Apple matching ones.
  const page = source('components/admin/IntegrationsJobs.tsx')
  assert.doesNotMatch(page, /\/api\/cron\/|\/api\/badges\/backfill|cron\.schedule/)
  assert.match(page, /'\/api\/releases\/apple-music\/matching'/)
})

// ---- 22D data management ---------------------------------------------------------------------------------------------------

test('22D diagnostics: every database check is explained, classified and linked to an existing page', () => {
  const ids = [...new Set([...MIGRATION.matchAll(/select '([a-z_]+)'(?: as id)?,/g)].map((m) => m[1]))]
  assert.equal(ids.length, diagnostics.DIAGNOSTIC_IDS.length)
  assert.deepEqual([...ids].sort(), [...diagnostics.DIAGNOSTIC_IDS].sort(), 'the database checks and the explanations are the same set')
  const pages = new Set(sections.administrationSections.map((s) => s.href))
  for (const id of diagnostics.DIAGNOSTIC_IDS) {
    const d = diagnostics.DIAGNOSTICS[id]
    assert.ok(d.title && d.what && d.why && d.action, `${id} explains itself`)
    assert.ok(diagnostics.DIAGNOSTIC_CLASSES.includes(d.kind))
    if (d.where) assert.ok(pages.has(d.where.href.split('?')[0]), `${id} links to an existing page`)
    assert.doesNotMatch(d.action, /automatic(ally)? (repair|fix|delete)/i)
  }
  assert.equal(diagnostics.DIAGNOSTICS.artist_duplicates.kind, 'review')
  assert.match(diagnostics.DIAGNOSTICS.artist_duplicates.action, /Review only\. Nothing is merged here; B-91/)
  assert.equal(diagnostics.DIAGNOSTICS.shows_without_poster.kind, 'optional')
  assert.equal(diagnostics.DIAGNOSTICS.lineup_mirror_mismatch.kind, 'issue')
  // Filters named by the links exist in Show Management.
  for (const id of diagnostics.DIAGNOSTIC_IDS) {
    const flag = /flag=([a-z_]+)/.exec(diagnostics.DIAGNOSTICS[id].where?.href ?? '')?.[1]
    if (flag) assert.ok(directories.SHOW_FLAGS.includes(flag), `${id}: ${flag}`)
  }
  const overview = { generated_at: '2026-12-09T12:00:00Z', counts: {}, checks: { shows_without_poster: { count: 3, samples: [] }, lineup_mirror_mismatch: { count: 1, samples: [] }, legacy_unclaimed: { count: 0, samples: [] }, venue_duplicates: { count: 2, samples: [] } } }
  assert.deepEqual(diagnostics.orderedDiagnostics(overview).map((f) => f.id), ['lineup_mirror_mismatch', 'venue_duplicates', 'shows_without_poster', 'legacy_unclaimed'])
  assert.deepEqual(diagnostics.diagnosticSummary(overview), { issue: 1, review: 1, optional: 1, info: 0 })
})

test('22D route and privacy: administrators only, one bounded read-only function, no member, email or expense data', async () => {
  reset()
  t().rpc = () => ({ data: { generated_at: 'now', counts: {}, checks: {} }, error: null })
  assert.equal((await dataRoute.GET()).status, 200)
  assert.deepEqual(t().rpcCalls, [['admin_data_overview', undefined]])
  const fn = MIGRATION.slice(MIGRATION.indexOf('create function public.admin_data_overview'), MIGRATION.indexOf('revoke all on function public.admin_data_overview'))
  assert.match(fn, /v_samples constant integer := 10/)
  assert.doesNotMatch(fn, /\b(insert|update|delete)\b/i, 'read only')
  assert.doesNotMatch(fn, /email|expense|ticket_price|display_name|username|auth\.users/i, 'no private member data')
  assert.doesNotMatch(source('components/admin/DataManagement.tsx'), /method: '(POST|PATCH|DELETE)'/, 'nothing is changed from Data Management')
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

// ---- 22F export lineup -----------------------------------------------------------------------------------------------------

test('22F flow: strong names are set bold and never omitted; the rest are counted when they cannot fit', () => {
  const { pen, log } = recorder()
  const names = ['Headline One', 'Headline Two', ...Array.from({ length: 30 }, (_, i) => `Support Act ${i + 1}`)]
  const flow = text.fitFlow(pen, names, { width: 600, weight: 400, strong: 2, strongWeight: 900, max: 30, min: 26, maxHeight: 26 * 1.35 * 2 })
  const items = flow.rows.flatMap((row) => row.items)
  assert.deepEqual(items.filter((item) => item.strong).map((item) => item.text), ['Headline One', 'Headline Two'])
  assert.ok(flow.omitted > 0 && items.at(-1).text === `+${flow.omitted} more`, 'the rest are counted')
  text.drawFlow(pen, flow, 0, 0, { text: '#ccc', strong: '#fff', dot: '#f0f' })
  const drawn = log.filter((entry) => entry[0] === 'text')
  assert.deepEqual(drawn.slice(0, 2).map((entry) => [entry[1], entry[4].split(' ')[0], entry[5]]), [['Headline One', '900', '#fff'], ['Headline Two', '900', '#fff']])
  assert.equal(drawn[2][4].split(' ')[0], '400')
  // A tiny box still keeps every strong name, shrinking instead of dropping one.
  const tight = text.fitFlow(pen, names, { width: 300, weight: 400, strong: 2, strongWeight: 900, max: 30, min: 26, maxHeight: 20 })
  assert.deepEqual(tight.rows.flatMap((row) => row.items).filter((item) => item.strong).map((item) => item.text), ['Headline One', 'Headline Two'])
  assert.equal(tight.omitted, 30)
  // The Print layout no longer drops headliners a title names; Billing keeps its own rule.
  assert.doesNotMatch(source('lib/artwork/print.ts'), /titleNamesAll/)
  assert.match(source('lib/artwork/billing.ts'), /titleAddsNothing/)
  assert.match(source('lib/artwork/create.ts'), /\[400, 500, 700, 900\]/, 'the regular weight is loaded before measuring')
})

test('records: the seven export fixtures were captured before and after in all three formats', { skip: !existsSync(new URL('.local/maint-22/screenshots/export/after/', root)) }, () => {
  const ids = ['f1-title-is-headliner', 'f2-title-names-all', 'f3-tour-with-local', 'f4-three-headliners', 'f5-support-only', 'f6-long-bill', 'f7-long-names-duplicate']
  for (const side of ['before', 'after']) for (const id of ids) for (const format of ['portrait', 'square', 'story']) {
    assert.ok(existsSync(new URL(`.local/maint-22/screenshots/export/${side}/${id}-${format}.png`, root)), `${side}/${id}-${format}`)
  }
})

// ---- AC-04 generalized Release Management ----------------------------------------------------------------------------------

test('AC-04 release catalog route: auth, bounded filters, Spotify visibility, metadata inconsistencies and zero Apple requirement', async () => {
  for (const [who, status] of [['anonymous', 401], ['member', 403]]) {
    reset(who)
    assert.equal((await releaseDirectoryRoute.GET(req('/api/releases/directory'))).status, status)
    assert.deepEqual(t().rpcCalls, [])
  }
  reset('admin')
  for (const bad of ['type=podcast', 'year=26', 'artist_id=nope', 'sort=random', 'limit=101', 'issues=maybe']) {
    assert.equal((await releaseDirectoryRoute.GET(req(`/api/releases/directory?${bad}`))).status, 400, bad)
  }

  const A1 = '0d220000-0000-4000-8000-000000000a01'
  const A2 = '0d220000-0000-4000-8000-000000000a02'
  const SP1 = 'AAAAAAAAAAAAAAAAAAAA01'
  const SP2 = 'BBBBBBBBBBBBBBBBBBBB02'
  const SP3 = 'CCCCCCCCCCCCCCCCCCCC03'
  const REL1 = '0d220000-0000-4000-8000-000000000b01'
  const REL2 = '0d220000-0000-4000-8000-000000000b02'
  const REL3 = '0d220000-0000-4000-8000-000000000b03'

  t().tables.artists = [
    { id: A1, slug: 'stellan', artist_name: 'Stellan', disambiguation: null, spotify_id: SP1, spotify_url: `https://open.spotify.com/artist/${SP1}`, is_active: true, last_checked: '2026-12-08T10:00:00Z' },
    { id: A2, slug: 'motive-nine', artist_name: 'Motive Nine', disambiguation: 'Boston', spotify_id: SP2, spotify_url: `https://open.spotify.com/artist/${SP2}`, is_active: false, last_checked: '2026-11-20T10:00:00Z' },
  ]
  t().tables.releases = [
    {
      id: REL1, artist_id: A1, spotify_id: 'SPOTIFYRELEASE00000001', name: 'Harbor Echoes', release_type: 'album',
      release_date: '2026-11-15', spotify_url: 'https://open.spotify.com/album/SPOTIFYRELEASE00000001',
      image_url: 'https://i.scdn.co/image/ab67616d0000b2730001', total_tracks: 10, created_at: '2026-11-16T00:00:00Z',
      artists: [{ id: SP1, name: 'Stellan' }, { id: SP2, name: 'Motive Nine' }],
      apple_music_id: null, apple_music_url: null, apple_music_kind: null,
    },
    {
      id: REL2, artist_id: A2, spotify_id: 'SPOTIFYRELEASE00000002', name: 'Lantern Dawn', release_type: 'single',
      release_date: '2025-07-04', spotify_url: 'https://open.spotify.com/album/SPOTIFYRELEASE00000002',
      image_url: null, total_tracks: null, created_at: '2025-07-05T00:00:00Z',
      artists: [{ id: SP2, name: 'Motive Nine' }, { id: SP3, name: 'Guest Act' }],
      apple_music_id: '12345678', apple_music_url: 'https://music.apple.com/us/album/lantern-dawn/12345678', apple_music_kind: 'album',
    },
    {
      id: REL3, artist_id: A1, spotify_id: 'SPOTIFYRELEASE00000003', name: 'Meridian Nights', release_type: 'ep',
      release_date: '2026-03-01', spotify_url: 'https://open.spotify.com/album/SPOTIFYRELEASE00000003',
      image_url: 'https://i.scdn.co/image/ab67616d0000b2730003', total_tracks: 4, created_at: '2026-03-02T00:00:00Z',
      artists: [{ id: SP1, name: 'Stellan' }],
      apple_music_id: null, apple_music_url: null, apple_music_kind: null,
    },
  ]

  const allRes = await releaseDirectoryRoute.GET(req('/api/releases/directory?limit=2&offset=0'))
  assert.equal(allRes.status, 200)
  const allData = await allRes.json()
  assert.equal(allData.total, 3)
  assert.equal(allData.total_all, 3)
  assert.equal(allData.releases.length, 2, 'paged to limit')
  assert.deepEqual(allData.releases.map((r) => r.id), [REL1, REL3], 'newest release date first, including releases without Apple Music')
  assert.deepEqual(allData.releases[0].inconsistencies, [], 'missing Apple Music is never flagged as an inconsistency')
  assert.deepEqual(allData.years, ['2026', '2025'])
  assert.deepEqual(allData.type_counts, { all: 3, album: 1, single: 1, ep: 1, compilation: 0 })
  assert.equal(allData.inconsistency_total, 1, 'only REL2 has metadata notes')
  assert.equal(allData.spotify.tracked_artists, 1)
  assert.equal(allData.spotify.newest_check, '2026-12-08T10:00:00Z')

  // Collaboration filtering: filtering by A2 matches REL2 (owner) AND REL1 (credited collaboration).
  const byA2 = await (await releaseDirectoryRoute.GET(req(`/api/releases/directory?artist_id=${A2}`))).json()
  assert.deepEqual(byA2.releases.map((r) => r.id), [REL1, REL2])

  // Search by credited artist, Spotify ID, and release type / year.
  const bySearch = await (await releaseDirectoryRoute.GET(req('/api/releases/directory?search=Guest%20Act'))).json()
  assert.deepEqual(bySearch.releases.map((r) => r.id), [REL2])
  const bySpotifyId = await (await releaseDirectoryRoute.GET(req('/api/releases/directory?search=SPOTIFYRELEASE00000003'))).json()
  assert.deepEqual(bySpotifyId.releases.map((r) => r.id), [REL3])
  const byYear = await (await releaseDirectoryRoute.GET(req('/api/releases/directory?year=2026&type=ep'))).json()
  assert.deepEqual(byYear.releases.map((r) => r.id), [REL3])
  const issuesOnly = await (await releaseDirectoryRoute.GET(req('/api/releases/directory?issues=only'))).json()
  assert.deepEqual(issuesOnly.releases.map((r) => r.id), [REL2])
  assert.ok(issuesOnly.releases[0].inconsistencies.includes('owner_untracked'))
  assert.ok(issuesOnly.releases[0].inconsistencies.includes('missing_artwork'))
  assert.ok(issuesOnly.releases[0].inconsistencies.includes('missing_track_count'))
  assert.ok(issuesOnly.releases[0].inconsistencies.includes('unlinked_credits'))

  // Client-safe module sanity check.
  assert.equal(releaseDir.isSpotifyAlbumUrl('https://open.spotify.com/album/SPOTIFYRELEASE00000001'), true)
  assert.equal(releaseDir.isSpotifyAlbumUrl('https://evil.example/album/SPOTIFYRELEASE00000001'), false)
})

test('AC-04 UI & operational split: ReleaseManagement tabs, Integrations & Jobs controls, Data Management link', () => {
  const rm = source('components/releases/ReleaseManagement.tsx')
  assert.match(rm, /<Tabs value=\{tab\}/)
  assert.match(rm, /<TabsTrigger value="catalog">Catalog<\/TabsTrigger>/)
  assert.match(rm, /<TabsTrigger value="spotify">Spotify<\/TabsTrigger>/)
  assert.match(rm, /<TabsTrigger value="apple-music">Apple Music<\/TabsTrigger>/)
  assert.match(rm, /\/api\/releases\/directory/)
  assert.match(rm, /\/api\/releases\/apple-music/)
  assert.doesNotMatch(rm, /method:\s*'(POST|PATCH|DELETE)'[^}]*\/api\/releases\/directory/)

  const ij = source('components/admin/IntegrationsJobs.tsx')
  assert.match(ij, /method:\s*'PATCH'/)
  assert.match(ij, /runAction\('run'\)/)
  assert.match(ij, /runAction\('retry_failed'\)/)
  assert.match(ij, /ProgressBar/)
  assert.match(ij, /Shared Apple budget/)
  assert.match(ij, /Schedule pace/)

  const dm = source('components/admin/DataManagement.tsx')
  assert.match(dm, /\/my-profile\/settings\/admin\/releases\?tab=spotify/)
})
