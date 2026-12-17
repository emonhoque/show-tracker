// The integration states and the read-only integrations route (no secret leaves it), and the data diagnostics (every check
// explained, classified and linked; aggregates only). Nothing here reaches Supabase or a provider: every one is stubbed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { reset, t, root } from '../helpers/app/administration-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { chainRel } from '../helpers/database/migration-source.mjs'

const directories = await import('../../lib/admin-directories.ts')
const sections = await import('../../lib/settings-sections.ts')
const integrations = await import('../../lib/admin-integrations.ts')
const diagnostics = await import('../../lib/data-diagnostics.ts')
const integrationsRoute = await import('../../app/api/admin/integrations/route.ts')
const dataRoute = await import('../../app/api/admin/data/route.ts')

const source = (path) => readFileSync(new URL(path, root), 'utf8')
const MIGRATION = source(chainRel('20261209190000_administration_expansion.sql'))
// FT-0304 redefines the overview (live shows only, and the recycling bin as one more check). The diagnostics are the checks of both.
const RECYCLING = source('supabase/migrations/20261230100000_show_recycling_bin.sql')

// ---- Integrations ------------------------------------------------------------------------------------------------------

test('states: each integration reports one honest state from existing facts', () => {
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

test('route: read only, built from existing records, configuration as booleans, and no secret in the answer', async () => {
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

// ---- Data management ---------------------------------------------------------------------------------------------------

test('diagnostics: every database check is explained, classified and linked to an existing page', () => {
  const ids = [...new Set([...MIGRATION.matchAll(/select '([a-z_]+)'(?: as id)?,/g)].map((m) => m[1]))]
  // The recycling migration redefines the function and grants it much later: read only the function itself.
  const start = RECYCLING.indexOf('function public.admin_data_overview()')
  const redefined = [...new Set([...RECYCLING.slice(start, RECYCLING.indexOf('\n$$;', start)).matchAll(/select '([a-z_]+)'(?: as id)?,/g)].map((m) => m[1]))]
  assert.deepEqual(redefined.filter((id) => !ids.includes(id)), ['recycled_shows'], 'the redefinition only adds the recycling bin check')
  ids.push('recycled_shows')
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

test('route and privacy: administrators only, one bounded read-only function, no member, email or expense data', async () => {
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
