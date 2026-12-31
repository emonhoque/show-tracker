// The Alerts tab of Integrations & Jobs (FT-0410): what is set up, the switches, the newest attempts, what waits, and the test. The real page against the real
// routes; behind them a stand-in for the database with the answers of MIG-190 (tests/db/features/admin-alerts-database.mjs covers the real one) and a made-up
// Pushover. No key here is real and nothing leaves the machine.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { act } from 'react'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import { failure, json, mount, page, pending, selectTab, selectedTab } from '../helpers/ui/route-harness.mjs'

const TOKEN = 'FixtureTokenFixtureTokenFixtur', RECIPIENT = 'FixtureRecipientFixtureRecipie'
const lab = globalThis.alertsTab = {}
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.alertsTab.demo; export const assertV2SupabaseEnv = () => {}',
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = () => ({ rpc: (name, args) => { const answer = globalThis.alertsTab.rpc(name, args); return Object.assign(answer, { abortSignal: () => answer }) } })',
    }, specifier) ?? next(specifier, context)
  },
})
const route = await import('../../app/api/admin/monitoring/route.ts')
const testRoute = await import('../../app/api/admin/monitoring/test/route.ts')
const words = await import('../../lib/admin-monitoring.ts')
const { alertSettings } = await import('../../lib/admin-alerts/settings.ts')

/** The stand-in database: the switches, the attempts and what waits, as the functions of MIG-190 answer. */
async function rpc(name, args = {}) {
  lab.calls.push([name, args])
  const { store } = lab
  if (name === 'admin_alert_status') {
    return { data: { switches: store.switches, last_sent_at: store.last_sent_at, last_day: { sent: 0, failed: 0, unknown: 0, ...store.last_day }, waiting: store.waiting, paused_until: store.paused_until, deliveries: store.deliveries }, error: null }
  }
  if (name === 'set_admin_alert_switch') { store.switches = { ...store.switches, [args.p_name]: args.p_enabled }; if (!args.p_enabled) store.waiting = 0; return { data: { status: 'updated' }, error: null } }
  if (name === 'claim_admin_alert_test') {
    if (store.held) return { data: { status: 'held', retry_after: store.held }, error: null }
    store.deliveries = [attempt({ category: null, subject: null, stage: 'test', status: 'sending', finished_at: null }), ...store.deliveries]
    return { data: { status: 'send', delivery: 1 }, error: null }
  }
  if (name === 'finish_admin_alert') { Object.assign(store.deliveries[0], { status: args.p_status, failure: args.p_failure }); return { data: true, error: null } }
  assert.fail(`${name} is not asked by the page`)
}
const attempt = (over = {}) => ({ category: 'scheduled_jobs', subject: 'notifications', stage: 'alert', status: 'sent', failure: null, requested_at: '2026-12-30T15:00:00Z', finished_at: '2026-12-30T15:00:01Z', ...over })
const setUp = (environment = 'production') => Object.assign(process.env, { PUSHOVER_APP_TOKEN: TOKEN, PUSHOVER_USER_KEY: RECIPIENT, VERCEL_ENV: environment })
const accepted = () => json({ status: 1, request: '647d2300-702c-4b38-8b2f-d56326ae460b' })

beforeEach(() => {
  Object.assign(lab, { demo: false, rpc, calls: [], pushover: [], store: { switches: {}, last_sent_at: null, last_day: {}, waiting: 0, paused_until: null, deliveries: [], held: 0 } })
  globalThis.routeStatesAccess = { ok: true, userId: 'fixture-admin', supabase: { rpc } }
  globalThis.routeStatesToasts = []
})
afterEach(() => {
  for (const name of ['PUSHOVER_APP_TOKEN', 'PUSHOVER_USER_KEY', 'HEALTHCHECKS_PING_KEY', 'HEALTH_CHECKS_ENABLED', 'VERCEL_ENV']) delete process.env[name]
  delete globalThis.routeStatesAccess; delete globalThis.routeStatesToasts
})

const facts = {
  generated_at: '2026-12-31T12:00:00Z', environment: 'local', spotify: { configured: true, artists: 1, tracked: 1, newest_check: '2026-12-30T00:00:00Z', oldest_check: '2026-12-30T00:00:00Z' }, cron_secret_configured: true,
  apple_music: { artists: 1, linked: 1 }, badge_backfill: { last: null }, bulk_import: { recent: [] },
  release_matching: { enabled: true, changed_at: null, changed_by: null, running: false, runs: [], budget: { total: 0, background: 0, paused: false }, counts: { all: 1, linked: 1, automatic: 1, manual: 0, unmatched: 0, failed: 0, not_searched: 0, disabled: 0, due: 0 } },
  notifications: { scheduler: { told_active: false, readable: true, last_run: null, last_success_at: null }, push: { configured: false, readable: true, last_sent_at: null }, calendar: { configured: false } },
}
const none = { channel_id: null, role_id: null, announce_from: null, time_zone: null, resolved_channel_id: '333333333333333331', updated_at: null }
const quiet = { last_claim_at: null, pending: 0, claiming: 0, sent: 0, failed: 0, uncertain: 0, cancelled: 0 }
const discord = { server: { guild_id: '111111111111111111', time_zone: 'America/New_York', updated_at: null }, destinations: { shows: { ...none, channel_id: '333333333333333331' }, presales: none, releases: none, birthdays: none }, bots: { shows: quiet, presales: quiet, releases: quiet }, environment: 'local' }

const monitoring = (init = {}) => (init.method === 'PATCH' ? route.PATCH(new Request('http://localhost/api/admin/monitoring', { method: 'PATCH', body: init.body })) : route.GET())
const table = (over = {}) => ({
  '/api/admin/integrations': json(facts), '/api/admin/discord': json(discord), '/api/admin/monitoring': monitoring, '/api/admin/monitoring/test': () => testRoute.POST(),
  '/1/messages.json': (init) => { lab.pushover.push(JSON.parse(init.body)); return accepted() }, ...over,
})
const at = (search) => async () => { window.history.replaceState(null, '', `/profile/settings/admin/integrations${search}`); return page('components/admin/IntegrationsJobs.tsx')() }
const onTab = (t, over, run) => mount(t, at('?tab=alerts'), table(over), run)

const panel = (view) => view.container.querySelector('[role="tabpanel"]:not([hidden])')
const text = (view) => panel(view).textContent.replace(/\s+/g, ' ')
const named = (view, element) => view.window.document.getElementById(element.getAttribute('aria-labelledby'))?.textContent
const toggle = (view, name) => [...panel(view).querySelectorAll('[role="switch"]')].find((element) => named(view, element) === name)
const isOn = (view, name) => toggle(view, name).getAttribute('aria-checked') === 'true'
const button = (view, name, within = panel(view)) => [...within.querySelectorAll('button')].find((element) => element.textContent.trim() === name)
const press = async (view, element) => { assert.ok(element && !element.disabled, 'the control can be used'); await act(async () => { element.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) }); await view.settle() }
const dialog = (view) => view.window.document.querySelector('[role="dialog"]')
const alarm = (view) => [...view.window.document.querySelectorAll('[role="alert"]')].map((element) => element.textContent).join(' ')
const rows = (view) => [...panel(view).querySelectorAll('tbody tr')].map((row) => [...row.children].map((cell) => cell.textContent))
const asked = (name) => lab.calls.filter(([called]) => called === name).map(([, args]) => args)

test('as it is delivered nothing is set up and everything is off: each part is named with its variables, and neither alerts nor a test can be started', async (t) => {
  await onTab(t, {}, async (view) => {
    assert.equal(selectedTab(view), 'Alerts')
    assert.deepEqual([...panel(view).querySelectorAll('h2')].map((heading) => heading.textContent), ['Alerts by Pushover', 'What to alert about', 'Newest attempts', 'Set up'])
    assert.equal(isOn(view, 'Send alerts'), false)
    assert.ok(toggle(view, 'Send alerts').disabled && button(view, 'Send test').disabled)
    assert.match(text(view), /Off\. Set up Pushover first\./)
    assert.match(text(view), /Alerts are off, so nothing is sent, whatever is chosen here/)
    assert.match(text(view), /PushoverSends the alerts on this page\. It needs PUSHOVER_APP_TOKEN and PUSHOVER_USER_KEY\.Not set up/)
    assert.match(text(view), /Healthchecks\.io.*It needs HEALTHCHECKS_PING_KEY, and works on production only\.Not set up/)
    assert.match(text(view), /Health addresses.*They need HEALTH_CHECKS_ENABLED\.Not set up/)
    assert.match(text(view), /Show Tracker does not know their state/)
    assert.match(text(view), /Nothing has been sent yet/)
    assert.equal(panel(view).querySelectorAll('input, textarea, select').length, 0, 'no field for a key')
    assert.equal(panel(view).querySelectorAll('[data-slot="badge"], [data-slot="alert"]').length, 0, 'off is no problem')
  })
  assert.deepEqual([asked('set_admin_alert_switch'), lab.pushover], [[], []], 'looking changes and sends nothing')
})

test('set up: every part says so, only what something reports to has a switch, and no key is in the page', async (t) => {
  setUp()
  Object.assign(process.env, { HEALTHCHECKS_PING_KEY: 'fixture-ping-key-fixture', HEALTH_CHECKS_ENABLED: '1' })
  await onTab(t, {}, async (view) => {
    assert.deepEqual([...[...panel(view).querySelectorAll('section')].at(-1).querySelectorAll('li')].map((item) => item.lastElementChild.textContent), ['Set up', 'Set up', 'Set up'])
    assert.deepEqual([...panel(view).querySelectorAll('[role="switch"]')].map((element) => named(view, element)), ['Send alerts', 'Correction requests', 'Scheduled jobs', 'Integrations', 'Administrator access', 'Maintenance'])
    assert.equal(isOn(view, 'Scheduled jobs'), true, 'prepared to start on, by the owner’s decision')
    assert.doesNotMatch(text(view), /Usage limits|Data checks|reserved/i, 'what nothing reports to yet is not mentioned')
    for (const secret of [TOKEN, RECIPIENT, 'fixture-ping-key']) assert.ok(!view.window.document.documentElement.outerHTML.includes(secret))
    for (const element of panel(view).querySelectorAll('[role="switch"], button')) if (element.getAttribute('aria-describedby')) assert.ok(view.window.document.getElementById(element.getAttribute('aria-describedby')).textContent)
  })
})

test('the channel goes on at once and asks before it goes off, saying what is dropped; the page follows the answer', async (t) => {
  setUp()
  await onTab(t, {}, async (view) => {
    await press(view, toggle(view, 'Send alerts'))
    assert.equal(isOn(view, 'Send alerts'), true)
    assert.deepEqual(asked('set_admin_alert_switch'), [{ p_name: 'pushover', p_enabled: true }])
    assert.match(text(view), /Turning one off also drops its messages/)
    await selectTab(view, 'Overview')
    assert.match(text(view), /On · nothing sent yet/)
    lab.store.waiting = 2
    await view.click('Check again')
    assert.match(text(view), /On · nothing sent yet · 2 waiting/)
    await selectTab(view, 'Alerts')
    assert.match(text(view), /Waiting2 messages/)
    assert.match(text(view), /Held back by a pause, a limit or a failed attempt/)
    await press(view, toggle(view, 'Send alerts'))
    assert.match(dialog(view).textContent, /Turn off alerts\?.*2 messages still waiting will be dropped.*Healthchecks\.io and HetrixTools go on/)
    await press(view, button(view, 'Cancel', dialog(view)))
    assert.deepEqual([dialog(view), isOn(view, 'Send alerts'), asked('set_admin_alert_switch').length], [null, true, 1])
    await press(view, toggle(view, 'Send alerts'))
    await press(view, button(view, 'Turn off', dialog(view)))
    assert.deepEqual([dialog(view), isOn(view, 'Send alerts')], [null, false])
    assert.match(text(view), /WaitingNone/)
  })
})

test('a category has a switch of its own, also while alerts are off', async (t) => {
  setUp()
  await onTab(t, {}, async (view) => {
    await press(view, toggle(view, 'Scheduled jobs'))
    assert.deepEqual([isOn(view, 'Scheduled jobs'), isOn(view, 'Send alerts')], [false, false])
    await press(view, toggle(view, 'Scheduled jobs'))
    assert.equal(isOn(view, 'Scheduled jobs'), true)
    assert.deepEqual(asked('set_admin_alert_switch'), [{ p_name: 'scheduled_jobs', p_enabled: false }, { p_name: 'scheduled_jobs', p_enabled: true }])
  })
})

test('while a change is saved nothing else can be pressed; one that fails says why and shows what is really saved', async (t) => {
  setUp()
  let answer
  await onTab(t, { '/api/admin/monitoring': (init) => (init?.method === 'PATCH' ? new Promise((resolve) => { answer = resolve }) : monitoring()) }, async (view) => {
    await press(view, toggle(view, 'Send alerts'))
    assert.ok([...panel(view).querySelectorAll('[role="switch"]')].every((element) => element.disabled) && button(view, 'Send test').disabled)
    assert.equal(isOn(view, 'Send alerts'), false, 'not shown as on before it is')
    // Saved, but the answer got lost.
    lab.store.switches = { pushover: true }
    await act(async () => { answer(failure()) }); await view.settle()
    assert.match(alarm(view), /Something went wrong\. Try again\.|Internal server error/)
    assert.equal(isOn(view, 'Send alerts'), true, 'read again')
  })
  await onTab(t, { '/api/admin/monitoring': (init) => { if (init?.method === 'PATCH') throw new TypeError('Failed to fetch'); return monitoring() } }, async (view) => {
    await press(view, toggle(view, 'Scheduled jobs'))
    assert.match(alarm(view), /Could not reach Show Tracker\. Check your connection/)
    assert.equal(isOn(view, 'Scheduled jobs'), true)
    // Turning the channel off: the reason stands in the question, which stays open.
    await press(view, toggle(view, 'Send alerts'))
    await press(view, button(view, 'Turn off', dialog(view)))
    assert.match(dialog(view).textContent, /Could not reach Show Tracker/)
  })
})

test('a read that was under way does not undo a change saved meanwhile', async (t) => {
  setUp()
  let reads = 0, late
  await onTab(t, { '/api/admin/monitoring': (init) => {
    if (init?.method === 'PATCH') return monitoring(init)
    reads += 1
    return reads === 2 ? monitoring().then((old) => new Promise((resolve) => { late = () => resolve(old) })) : monitoring()
  } }, async (view) => {
    await view.click('Check again')
    await press(view, toggle(view, 'Send alerts'))
    await act(async () => { late() }); await view.settle()
    assert.equal(isOn(view, 'Send alerts'), true)
  })
})

test('the test: sent while alerts are off, accepted and in the list; refused, held, away and without an answer each say so', async (t) => {
  setUp()
  let pushover = accepted
  const over = { '/1/messages.json': (init) => { lab.pushover.push(JSON.parse(init.body)); return pushover() } }
  await onTab(t, over, async (view) => {
    await press(view, button(view, 'Send test'))
    assert.deepEqual(lab.pushover.map(({ title }) => title), ['Show Tracker · Test'])
    assert.deepEqual(globalThis.routeStatesToasts.map(({ title, type }) => [title, type]), [['Test accepted by Pushover', 'success']])
    assert.deepEqual(rows(view).map((row) => row.slice(0, 3)), [['Test', 'Test', 'Accepted by Pushover']])
    assert.doesNotMatch(text(view), /delivered/i, 'accepted is all that is known')

    pushover = () => json({ status: 0 }, 400)
    await press(view, button(view, 'Send test'))
    assert.match(alarm(view), /Pushover refused the message\. Check the two keys\./)
    assert.deepEqual(rows(view)[0].slice(0, 3), ['Test', 'Test', 'Not sentPushover refused it'])

    pushover = () => { throw new TypeError('fetch failed') }
    await press(view, button(view, 'Send test'))
    assert.match(alarm(view), /cannot be reached/)
    assert.deepEqual(rows(view)[0].slice(0, 3), ['Test', 'Test', 'May have arrivedPushover could not be reached'])

    lab.store.held = 41
    await press(view, button(view, 'Send test'))
    assert.match(alarm(view), /A test was just sent\. Try again in 41 seconds\./)
    assert.equal(lab.pushover.length, 3, 'held back before Pushover is asked')
    assert.equal(globalThis.routeStatesToasts.length, 1, 'only the accepted one is a success')
  })
  await onTab(t, { '/api/admin/monitoring/test': () => { throw new TypeError('Failed to fetch') } }, async (view) => {
    await press(view, button(view, 'Send test'))
    assert.match(alarm(view), /No answer came back, so the test may still arrive/)
  })
})

test('the newest attempts: what, which kind, how it ended and when, with a label only where something is to be looked at', async (t) => {
  setUp()
  Object.assign(lab.store, {
    switches: { pushover: true }, last_sent_at: '2026-12-30T15:00:01Z', last_day: { sent: 2, failed: 1, unknown: 1 }, paused_until: '2026-12-31T13:00:00Z', waiting: 1,
    deliveries: [attempt({ status: 'failed', failure: 'quota' }), attempt({ stage: 'reminder', status: 'unknown', failure: 'interrupted' }), attempt({ stage: 'recovery' }), attempt({ status: 'sending', finished_at: null }),
      attempt({ category: 'removed_one', status: 'failed', failure: 'something_new' })],
  })
  await onTab(t, {}, async (view) => {
    assert.deepEqual(rows(view).map((row) => row.slice(0, 3)), [
      ['Scheduled jobs: Notifications', 'Alert', 'Not sentthe month’s messages are used up'], ['Scheduled jobs: Notifications', 'Reminder', 'May have arrivedthe outcome was not recorded'],
      ['Scheduled jobs: Notifications', 'Working again', 'Accepted by Pushover'], ['Scheduled jobs: Notifications', 'Alert', 'Being sent'], ['An earlier category', 'Alert', 'Not sent'],
    ])
    assert.equal(rows(view)[0][3], 'Dec 30, 2026, 10:00 AM EST')
    assert.equal(panel(view).querySelectorAll('[data-slot="badge"]').length, 3)
    assert.match(text(view), /Last 24 hours2 accepted · 1 not sent · 1 uncertain/)
    assert.match(text(view), /Waiting1 message/)
    assert.match(text(view), /Paused untilDec 31, 2026, 8:00 AM EST/)
    assert.match(alarm(view), /Pushover refused the last message, so alerts are paused/)
    // On a phone each row is a list with the name of the column before each value.
    const table = panel(view).querySelector('table')
    assert.ok(table.classList.contains('admin-runs-stack') && [...table.querySelectorAll('tbody tr:first-child td')].slice(1).every((cell) => cell.dataset.label))
    await selectTab(view, 'Overview')
    assert.match(text(view), /Pushover refused the last message/)
  })
})

test('keys that are not valid, a Preview, and alerts left on without keys each say what follows', async (t) => {
  setUp(); process.env.PUSHOVER_USER_KEY = 'short'
  await onTab(t, {}, async (view) => {
    assert.match(text(view), /two keys are not both valid, so alerts cannot be turned on/)
    assert.match(text(view), /One of PUSHOVER_APP_TOKEN and PUSHOVER_USER_KEY is missing or not valid\.Not valid/)
    assert.ok(toggle(view, 'Send alerts').disabled && button(view, 'Send test').disabled)
  })
  setUp('preview')
  await onTab(t, {}, async (view) => {
    assert.match(text(view), /This is not production\. Only a test can be sent from here/)
    assert.ok(!button(view, 'Send test').disabled)
  })
  delete process.env.PUSHOVER_APP_TOKEN; delete process.env.PUSHOVER_USER_KEY
  lab.store.switches = { pushover: true }
  await onTab(t, {}, async (view) => {
    assert.match(text(view), /Alerts are on, but Pushover is not set up, so none is sent/)
    assert.ok(!toggle(view, 'Send alerts').disabled, 'off is always possible')
  })
})

test('loading, a failed read with a way to try again, and an answer that is none; the other tabs do not depend on it', async (t) => {
  await onTab(t, { '/api/admin/monitoring': pending }, async (view) => { assert.match(text(view), /Loading alerts/) })
  for (const broken of [failure(), json({}), json({ alerts: {} })]) await onTab(t, { '/api/admin/monitoring': broken }, async (view) => { assert.match(alarm(view), /Could not load the alerts/) })
  let working = false
  await onTab(t, { '/api/admin/monitoring': () => (working ? monitoring() : failure()) }, async (view) => {
    assert.match(alarm(view), /Could not load the alerts/)
    await selectTab(view, 'Overview')
    assert.match(text(view), /The alerts could not be read/)
    assert.match(text(view), /Spotify last checked/)
    await selectTab(view, 'Alerts')
    working = true
    await press(view, button(view, 'Try again'))
    assert.ok(toggle(view, 'Send alerts'))
  })
  // The facts of the other tabs are away: this one stands.
  await onTab(t, { '/api/admin/integrations': failure(), '/api/admin/discord': failure() }, async (view) => { assert.ok(toggle(view, 'Send alerts')); assert.ok(button(view, 'Check again', view.container)) })
})

test('somebody who is no full administrator, or no longer one, gets no switch and changes nothing', async (t) => {
  setUp()
  for (const status of [401, 403]) {
    globalThis.routeStatesAccess = { ok: false, response: json({ error: 'Administrator access required' }, status) }
    await onTab(t, {}, async (view) => {
      assert.match(alarm(view), /Could not load the alerts/)
      assert.equal(panel(view).querySelectorAll('[role="switch"], table').length, 0)
    })
  }
  assert.deepEqual([lab.calls, lab.pushover], [[], []], 'neither the database nor Pushover was asked')
  // The rights ended while the page was open.
  globalThis.routeStatesAccess = { ok: true, userId: 'fixture-admin', supabase: { rpc } }
  await onTab(t, {}, async (view) => {
    globalThis.routeStatesAccess = { ok: false, response: json({ error: 'Administrator access required' }, 403) }
    await press(view, toggle(view, 'Send alerts'))
    assert.match(alarm(view), /Administrator access required/)
    assert.equal(isOn(view, 'Send alerts'), false)
  })
  assert.deepEqual(asked('set_admin_alert_switch'), [])
})

test('in the demo the section explains itself and offers nothing', async (t) => {
  lab.demo = true
  setUp()
  await onTab(t, {}, async (view) => {
    assert.match(text(view), /Alerts to administrators.*not connected in the demo\. It sends nothing to a device\./)
    assert.equal(panel(view).querySelectorAll('[role="switch"], button, table').length, 0)
    await selectTab(view, 'Overview')
    assert.match(text(view), /AlertsNot available in the demo/)
    assert.doesNotMatch(text(view), /alerts could not be read/)
  })
  assert.deepEqual([lab.calls, lab.pushover], [[], []])
})

test('the line of the Overview, for each state', () => {
  const status = (setup, stored) => ({ alerts: alertSettings(setup, stored), heartbeats: false, health_checks: false })
  const now = '2026-12-31T12:00:00Z', on = { switches: { pushover: true } }
  for (const [setup, stored, line] of [
    ['not_configured', {}, 'Off · Pushover not set up'], ['ready', {}, 'Off'], ['unusable', on, 'On, but Pushover is not set up'], ['tests_only', on, 'On, but only tests are sent from here'],
    ['ready', { ...on, last_sent_at: '2026-12-31T11:55:00Z', waiting: 1 }, 'On · last sent 5 minutes ago · 1 waiting'],
  ]) assert.equal(words.alertsLine(status(setup, stored), now), line)
})
