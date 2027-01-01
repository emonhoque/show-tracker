// The Spotify metadata refresh card in Integrations & Jobs (FT-0414) and its admin route (/api/admin/spotify-refresh).
// Uses stubbed admin session, database RPCs and Spotify client; database enforcement is in tests/db/features/spotify-refresh-database.mjs.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { act } from 'react'
import { NextRequest } from 'next/server.js'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { json, mount, page, selectedTab } from '../helpers/ui/route-harness.mjs'

const lab = globalThis.spotifyRefreshTab = {}
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.spotifyRefreshTab.demo; export const assertV2SupabaseEnv = () => {}',
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => ({ rpc: (name, args) => globalThis.spotifyRefreshTab.rpc(name, args) })',
      '@/lib/spotify': 'export const isSpotifyConfigured = true; export class SpotifyError extends Error { constructor(f) { super("e"); this.kind = f.kind; this.status = f.status; this.retryAfter = f.retryAfter; this.quotaExceeded = Boolean(f.quotaExceeded) } }; export const getArtist = async () => ({ id: "a", name: "X", images: [] }); export const getAlbum = async () => ({ id: "b", name: "Y", album_type: "album", release_date: "2026-01-01", images: [], artists: [] }); export const getSpotifyItem = async () => ({ name: "Z", artists: [{ name: "A" }], images: [] })',
    }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const route = await import('../../app/api/admin/spotify-refresh/route.ts')

const makeStatus = (over = {}) => ({
  enabled: false,
  approved: true,
  paused_until: null,
  paused_at: null,
  pause_reason: null,
  changed_at: null,
  changed_by: null,
  running: false,
  last_success_at: '2026-12-30T10:00:00Z',
  bot_last_claim_at: '2026-12-31T11:55:00Z',
  coverage: {
    artists: { total: 10, fresh_7d: 8, overdue: 1, failed: 0, gone: 1, name_mismatches: 1 },
    releases: { total: 20, fresh_7d: 18, overdue: 0, failed: 1, gone: 0, from_bot_7d: 12 },
    references: { total: 5, fresh_7d: 4, overdue: 0, failed: 0, gone: 0 },
  },
  name_mismatches: [{ artist_id: 'a1', slug: 'old-name', artist_name: 'Old Name', spotify_name: 'New Spotify Name' }],
  runs: [{ job: 'artist-pictures', status: 'succeeded', started_at: '2026-12-30T10:00:00Z', finished_at: '2026-12-30T10:00:25Z', error_code: null, counts: { checked: 10, changed: 2 }, failed_steps: [] }],
  requests: { today: 4, last_7d: 18, taken_from_bot_today: 3, taken_from_bot_7d: 12, daily: [] },
  ...over,
})

async function rpc(name, args = {}) {
  lab.calls.push([name, args])
  if (name === 'admin_spotify_refresh_status') return { data: lab.status, error: null }
  if (name === 'set_spotify_refresh_enabled') {
    if (args.p_enabled && !lab.status.approved) return { data: null, error: { code: '55000', message: 'spotify_refresh_not_approved' } }
    lab.status = { ...lab.status, enabled: args.p_enabled, changed_at: '2026-12-31T12:00:00Z', changed_by: 'Ada' }
    return { data: { status: 'updated', enabled: args.p_enabled }, error: null }
  }
  if (name === 'end_spotify_refresh_wait') {
    if (lab.waitHolds) return { data: null, error: { code: '55000', message: 'spotify_wait_holds' } }
    lab.status = { ...lab.status, paused_until: null, pause_reason: null, paused_at: null }
    return { data: { status: 'ended' }, error: null }
  }
  if (name === 'spotify_refresh_begin') {
    if (!lab.status.approved) return { data: { status: 'not_approved' }, error: null }
    if (lab.status.paused_until && Date.parse(lab.status.paused_until) > Date.parse('2026-12-31T12:00:00Z')) {
      return { data: { status: 'waiting', paused_until: lab.status.paused_until, pause_reason: lab.status.pause_reason }, error: null }
    }
    return { data: { status: 'started', run_id: 'run-1', items: [] }, error: null }
  }
  if (name === 'spotify_refresh_finish') {
    return { data: true, error: null }
  }
  assert.fail(`unexpected rpc ${name}`)
}

beforeEach(() => {
  Object.assign(lab, { demo: false, waitHolds: false, rpc, calls: [], status: makeStatus() })
  globalThis.routeStatesAccess = { ok: true, userId: 'admin-1', supabase: { rpc } }
  globalThis.routeStatesToasts = []
})

afterEach(() => {
  delete globalThis.routeStatesAccess
  delete globalThis.routeStatesToasts
})

const facts = () => ({
  generated_at: '2026-12-31T12:00:00Z',
  environment: 'local',
  spotify: { configured: true, artists: 10, tracked: 8, newest_check: '2026-12-30T10:00:00Z', oldest_check: '2026-12-24T10:00:00Z' },
  cron_secret_configured: true,
  spotify_refresh: lab.status,
  apple_music: { artists: 10, linked: 5 },
  release_matching: { enabled: false, changed_at: null, changed_by: null, running: false, runs: [], budget: { total: 0, background: 0, paused: false }, counts: { all: 0, linked: 0, automatic: 0, manual: 0, unmatched: 0, failed: 0, not_searched: 0, disabled: 0, due: 0 } },
  badge_backfill: { last: null },
  bulk_import: { recent: [] },
  notifications: { scheduler: { told_active: false, readable: true, last_run: null, last_success_at: null }, push: { configured: false, readable: true, last_sent_at: null }, calendar: { configured: false }, jobs: null },
})

const none = { channel_id: null, role_id: null, announce_from: null, time_zone: null, resolved_channel_id: '333333333333333331', updated_at: null }
const quiet = { last_claim_at: null, pending: 0, claiming: 0, sent: 0, failed: 0, uncertain: 0, cancelled: 0 }
const discord = { server: { guild_id: '111111111111111111', time_zone: 'America/New_York', updated_at: null }, destinations: { shows: { ...none, channel_id: '333333333333333331' }, presales: none, releases: none, birthdays: none }, bots: { shows: quiet, presales: quiet, releases: quiet }, environment: 'local' }
const monitoring = { alerts: { setup: 'not_configured', channel: false, categories: {}, last_sent_at: null, last_day: { sent: 0, failed: 0, unknown: 0 }, waiting: 0, paused_until: null, deliveries: [] }, heartbeats: false, health_checks: false }

const table = () => ({
  '/api/admin/integrations': () => json(facts()),
  '/api/admin/discord': () => json(discord),
  '/api/admin/monitoring': () => json(monitoring),
  '/api/admin/spotify-refresh': (init = {}) => {
    if (init.method === 'PATCH') return route.PATCH(new NextRequest('http://localhost/api/admin/spotify-refresh', { method: 'PATCH', body: init.body }))
    if (init.method === 'POST') return route.POST(new NextRequest('http://localhost/api/admin/spotify-refresh', { method: 'POST', body: init.body }))
    return route.GET()
  },
})

const panel = (view) => view.container.querySelector('[role="tabpanel"]:not([hidden])')
const button = (view, name, within = panel(view)) => [...within.querySelectorAll('button')].find((el) => el.textContent.trim() === name)
const press = async (view, el) => {
  assert.ok(el && !el.disabled, 'button must be enabled')
  await act(async () => { el.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) })
  await view.settle()
}

test('Music tab displays Spotify metadata refresh coverage, bot handoff, differing names, and controls', async (t) => {
  await mount(t, async () => {
    window.history.replaceState(null, '', '/profile/settings/admin/integrations?tab=music')
    return page('components/admin/IntegrationsJobs.tsx')()
  }, table(), async (view) => {
    assert.equal(selectedTab(view), 'Music')
    const text = panel(view).textContent.replace(/\s+/g, ' ')
    assert.match(text, /Spotify metadata refresh/)
    assert.match(text, /8 of 10/)
    assert.match(text, /18 of 20/)
    assert.match(text, /4 of 5/)
    assert.match(text, /From Music Bot \(7d\)12/)
    assert.match(text, /4 today · 18 in 7d/)
    assert.match(text, /Music Bot waiting timeUnknown \(not reported by bot/)
    assert.match(text, /Old Name · Spotify says “New Spotify Name”/)

    await press(view, button(view, 'Resume automatic refresh'))
    assert.equal(lab.status.enabled, true)
    assert.ok(button(view, 'Pause automatic refresh'))

    await press(view, button(view, 'Run next part'))
    await press(view, button(view, 'Retry failed'))
    const begins = lab.calls.filter(([name]) => name === 'spotify_refresh_begin').map(([, args]) => args)
    assert.deepEqual(begins, [{ p_trigger: 'administrator', p_retry_failed: false }, { p_trigger: 'administrator', p_retry_failed: true }])

    await press(view, button(view, 'Pause automatic refresh'))
    const dialog = view.window.document.querySelector('[role="dialog"]')
    assert.match(dialog.textContent, /Pause automatic Spotify refresh\?/)
    await press(view, button(view, 'Pause', dialog))
    assert.equal(lab.status.enabled, false)
  })
})

test('waiting window disables Run next part and Retry failed, and route rejects POST with 429', async (t) => {
  lab.status = makeStatus({ paused_until: '2027-01-01T05:00:00Z', pause_reason: 'quota_exceeded' })
  await mount(t, async () => {
    window.history.replaceState(null, '', '/profile/settings/admin/integrations?tab=music')
    return page('components/admin/IntegrationsJobs.tsx')()
  }, table(), async (view) => {
    const text = panel(view).textContent.replace(/\s+/g, ' ')
    assert.match(text, /Spotify daily developer quota exceeded/)
    assert.equal(button(view, 'Run next part').disabled, true)
    assert.equal(button(view, 'Retry failed').disabled, true)
  })

  const res = await route.POST(new NextRequest('http://localhost/api/admin/spotify-refresh', {
    method: 'POST', body: JSON.stringify({ action: 'run' }),
  }))
  assert.equal(res.status, 429)
  assert.equal((await res.json()).status, 'waiting')
})

const card = (t, run) => mount(t, async () => {
  window.history.replaceState(null, '', '/profile/settings/admin/integrations?tab=music')
  return page('components/admin/IntegrationsJobs.tsx')()
}, table(), run)
const post = (action) => route.POST(new NextRequest('http://localhost/api/admin/spotify-refresh', { method: 'POST', body: JSON.stringify({ action }) }))

test('before the review of Spotify\'s terms nothing can be started: not in the card, and not at the route', async (t) => {
  lab.status = makeStatus({ approved: false })
  await card(t, async (view) => {
    assert.match(panel(view).textContent, /Spotify’s terms are still to be reviewed/)
    for (const name of ['Resume automatic refresh', 'Run next part', 'Retry failed']) assert.equal(button(view, name).disabled, true, name)
  })
  for (const action of ['run', 'retry_failed']) {
    const response = await post(action)
    assert.deepEqual([response.status, (await response.json()).status], [409, 'not_approved'], action)
  }
  const on = await route.PATCH(new NextRequest('http://localhost/api/admin/spotify-refresh', { method: 'PATCH', body: JSON.stringify({ enabled: true }) }))
  assert.equal(on.status, 409)
  assert.ok(!lab.calls.some(([name]) => name.startsWith('record_') || name === 'spotify_refresh_finish'), 'no run was opened')
  // An answer without the field, as from a database that lacks it, counts as not approved.
  delete lab.status.approved
  await card(t, async (view) => assert.equal(button(view, 'Run next part').disabled, true))
})

test('a wait far beyond Spotify\'s usual limits is shown as such and can be ended after its first seven days', async (t) => {
  // The card's clock is 2026-12-31T12:00Z.
  const wait = (began, until) => { lab.status = makeStatus({ paused_at: began, paused_until: until, pause_reason: 'rate_limited' }) }
  wait('2026-12-31T00:00:00Z', '2027-01-06T00:00:00Z')
  await card(t, async (view) => assert.equal(button(view, 'End the wait'), undefined, 'a usual wait has no way around it'))

  wait('2026-12-28T00:00:00Z', '2027-02-10T00:00:00Z')
  await card(t, async (view) => {
    assert.match(panel(view).textContent, /a wait of 44 days/)
    assert.equal(button(view, 'End the wait').disabled, true)
  })

  wait('2026-12-20T00:00:00Z', '2094-01-01T00:00:00Z')
  await card(t, async (view) => {
    await press(view, button(view, 'End the wait'))
    const dialog = view.window.document.querySelector('[role="dialog"]')
    assert.match(dialog.textContent, /only when the wait looks like a mistake/)
    await press(view, button(view, 'End the wait', dialog))
    assert.equal(lab.status.paused_until, null)
    assert.ok(!lab.calls.some(([name]) => name === 'spotify_refresh_begin'), 'ending the wait asks nothing of Spotify')
  })
  lab.waitHolds = true
  assert.equal((await post('end_wait')).status, 409)
})

test('Demo Mode refuses admin spotify-refresh endpoints with 403', async () => {
  lab.demo = true
  for (const fn of [
    () => route.GET(),
    () => route.PATCH(new NextRequest('http://localhost/api/admin/spotify-refresh', { method: 'PATCH', body: JSON.stringify({ enabled: true }) })),
    () => route.POST(new NextRequest('http://localhost/api/admin/spotify-refresh', { method: 'POST', body: JSON.stringify({ action: 'run' }) })),
  ]) {
    const res = await fn()
    assert.equal(res.status, 403)
  }
})
