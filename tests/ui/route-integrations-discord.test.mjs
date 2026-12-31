// Integrations & Jobs by domain, with the Discord administration (FT-0317): the tabs (keyboard, address), the Overview, the
// Discord tab (server, destinations, validation, confirmation before a change of where announcements go, bots, delivery history),
// and every empty, failed and not-configured state. Rendered with the shared jsdom harness (tests/helpers/ui/route-harness.mjs):
// the real page, a stubbed fetch, no network. The ids are made up.
import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { json, mount, page, pending, failure, selectedTab, selectTab, type } from '../helpers/ui/route-harness.mjs'

const PATH = '/profile/settings/admin/integrations'
const GUILD = '111111111111111111'
const OTHER_GUILD = '222222222222222222'
const SHOWS = '333333333333333331'
const OTHER = '333333333333333332'
const ROLE = '444444444444444441'

const facts = (over = {}) => ({
  generated_at: '2026-12-17T12:00:00Z', environment: 'local',
  spotify: { configured: true, artists: 10, tracked: 4, newest_check: '2026-12-16T00:00:00Z', oldest_check: '2026-12-01T00:00:00Z' },
  cron_secret_configured: true, apple_music: { artists: 10, linked: 3 },
  release_matching: { enabled: true, changed_at: null, changed_by: null, running: false, runs: [], budget: { total: 1, background: 0, paused: false },
    counts: { all: 20, linked: 5, automatic: 5, manual: 0, unmatched: 0, failed: 0, not_searched: 15, disabled: 0, due: 15 } },
  badge_backfill: { last: null }, bulk_import: { recent: [] },
  notifications: { scheduler: { told_active: false, readable: true, last_run: null, last_success_at: null }, push: { configured: false, readable: true, last_sent_at: null }, calendar: { configured: false } }, ...over,
})
const empty = (extra = {}) => ({ channel_id: null, role_id: null, announce_from: null, time_zone: null, resolved_channel_id: null, updated_at: null, ...extra })
const bot = (extra = {}) => ({ last_claim_at: null, pending: 0, claiming: 0, sent: 0, failed: 0, uncertain: 0, cancelled: 0, ...extra })
const settings = (over = {}) => ({
  server: { guild_id: GUILD, time_zone: 'America/New_York', updated_at: '2026-12-10T12:00:00Z' },
  destinations: {
    shows: empty({ channel_id: SHOWS, resolved_channel_id: SHOWS, updated_at: '2026-12-10T12:00:00Z' }),
    presales: empty({ resolved_channel_id: SHOWS }),
    releases: empty(),
    birthdays: empty(),
  },
  bots: {
    shows: bot({ last_claim_at: '2026-12-17T11:55:00Z', pending: 3, failed: 1, uncertain: 2 }),
    presales: bot({ last_claim_at: '2026-12-17T10:00:00Z' }),
    releases: bot(),
  },
  environment: 'local', ...over,
})
const unset = () => settings({ server: null, destinations: { shows: empty(), presales: empty(), releases: empty(), birthdays: empty() } })
const delivery = (n, extra = {}) => ({
  kind: 'shows', title: `Show ${n}`, status: 'sent', scheduled_for: '2026-12-10T17:00:00Z', next_attempt_at: null, sent_at: '2026-12-10T17:01:00Z', attempts: 1, last_error: null, ...extra,
})
const deliveryPage = (rows, total, pageNumber = 1) => ({ rows, total, page: pageNumber, page_size: 25 })

/** The alerts as they are delivered: off (their own suite is route-integrations-alerts.test.mjs). */
const alerts = { alerts: { setup: 'not_configured', enabled: false, categories: [], last_sent_at: null, last_day: { sent: 0, failed: 0, unknown: 0 }, waiting: 0, paused_until: null, attempts: [] }, heartbeats: false, health_checks: false }

const base = { '/api/admin/monitoring': json(alerts), '/api/profile': json({ id: 'fixture-member', display_name: 'Fixture Member', avatar_url: null, is_admin: true }) }
const integrationsPage = (search = '') => async () => {
  window.history.replaceState(null, '', `${PATH}${search}`)
  return page('components/admin/IntegrationsJobs.tsx')()
}
const open = (view, name) => selectTab(view, name)
/** The text of an element with a space between elements, so "Server id" and its value read as one phrase. */
const spaced = (element) => {
  const walker = element.ownerDocument.createTreeWalker(element, 4)
  const parts = []
  let last = null
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const raw = node.textContent.replace(/\s+/g, ' ')
    if (!raw.trim()) { if (last === node.parentNode) parts[parts.length - 1] += raw; continue }
    // Text nodes of one element (JSX splits "a {b} c") read as one run; elements are separated by a space.
    if (last === node.parentNode) parts[parts.length - 1] += raw
    else parts.push(raw)
    last = node.parentNode
  }
  return parts.map((part) => part.trim()).join(' ')
}
const panel = (view) => { const element = view.container.querySelector('[role="tabpanel"]:not([hidden])'); return element ? spaced(element) : '' }
const doc = (view) => view.window.document
const dialog = (view) => doc(view).querySelector('[role="dialog"]')
const dialogButton = (view, label) => [...doc(view).querySelectorAll('[role="dialog"] button')].find((button) => button.textContent.trim() === label)
const press = async (view, element) => { assert.ok(element, 'the control exists'); await act(async () => { element.dispatchEvent(new view.window.MouseEvent('click', { bubbles: true, cancelable: true })) }); await view.settle() }
/** The input of a labelled field inside the form with this accessible name. */
const field = (view, form, label) => {
  const scope = view.container.querySelector(`form[aria-label="${form}"]`)
  assert.ok(scope, `no "${form}" form`)
  const text = [...scope.querySelectorAll('label')].find((candidate) => candidate.textContent.replace('*', '').trim() === label)
  assert.ok(text, `no "${label}" field in ${form}`)
  return doc(view).getElementById(text.htmlFor)
}
const fill = async (view, form, label, value) => { await type(view, field(view, form, label), value) }
const save = (view, form) => press(view, view.container.querySelector(`form[aria-label="${form}"] button[type="submit"]`))
const toasts = () => globalThis.routeStatesToasts ?? []

/** A fetch table for the page: PUTs are recorded and answered by `write`. */
function routes({ factsBody = json(facts()), discord = json(settings()), history = () => json(deliveryPage([delivery(1)], 1)), write } = {}) {
  const calls = { put: [], history: [] }
  return {
    calls,
    table: {
      ...base,
      '/api/admin/integrations': factsBody,
      '/api/admin/discord': discord,
      '/api/admin/discord/deliveries': (init, url) => { calls.history.push(Object.fromEntries(url.searchParams)); return history(url) },
      '/api/admin/discord/server': (init) => { calls.put.push(['server', JSON.parse(init.body)]); return write('server', JSON.parse(init.body)) },
      '/api/admin/discord/destinations': (init) => { calls.put.push(['destination', JSON.parse(init.body)]); return write('destination', JSON.parse(init.body)) },
    },
  }
}

test('tabs: five tabs, Overview first, the address names the tab, and a bad address falls back to Overview', async (t) => {
  const { table } = routes()
  await mount(t, integrationsPage(), table, async (view) => {
    const tabs = [...view.container.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent.trim())
    assert.deepEqual(tabs, ['Overview', 'Music', 'Discord', 'System', 'Alerts'])
    assert.equal(view.container.querySelector('[role="tablist"]').getAttribute('aria-label'), 'Integrations & Jobs')
    assert.equal(selectedTab(view), 'Overview')
    for (const tab of view.container.querySelectorAll('[role="tab"]')) assert.ok(tab.getAttribute('aria-controls'), 'each tab controls a panel')
    await open(view, 'Music')
    assert.equal(window.location.search, '?tab=music')
    assert.equal(selectedTab(view), 'Music')
    assert.match(panel(view), /Spotify release sync/)
    assert.match(panel(view), /Apple Music release matching/)
    await open(view, 'System')
    assert.equal(window.location.search, '?tab=system')
    assert.match(panel(view), /Badge backfill/)
    assert.match(panel(view), /Import & Export/)
    await open(view, 'Overview')
    assert.equal(window.location.search, '', 'Overview is the default and has no parameter')
  })
  for (const [search, expected] of [['?tab=discord', 'Discord'], ['?tab=music', 'Music'], ['?tab=system', 'System'], ['?tab=bogus', 'Overview'], ['?tab=music&tab=discord', 'Music']]) {
    await mount(t, integrationsPage(search), table, async (view) => { assert.equal(selectedTab(view), expected, search) })
  }
})

test('tabs: the arrow keys move between the tabs, Home and End jump, and the tab follows into the address', async (t) => {
  const { table } = routes()
  await mount(t, integrationsPage(), table, async (view) => {
    const tab = (name) => [...view.container.querySelectorAll('[role="tab"]')].find((candidate) => candidate.textContent.trim() === name)
    const key = async (name, pressed) => {
      await act(async () => { tab(name).focus() })
      await act(async () => { tab(name).dispatchEvent(new view.window.KeyboardEvent('keydown', { key: pressed, bubbles: true, cancelable: true })) })
      await view.settle()
    }
    await key('Overview', 'ArrowRight')
    assert.equal(selectedTab(view), 'Music')
    await key('Music', 'ArrowRight')
    assert.equal(selectedTab(view), 'Discord')
    assert.equal(window.location.search, '?tab=discord')
    await key('Discord', 'ArrowLeft')
    assert.equal(selectedTab(view), 'Music')
    await key('Music', 'End')
    assert.equal(selectedTab(view), 'Alerts')
    await key('Alerts', 'Home')
    assert.equal(selectedTab(view), 'Overview')
    // Only the selected tab is in the tab order (roving tabindex).
    assert.deepEqual([...view.container.querySelectorAll('[role="tab"]')].map((candidate) => candidate.getAttribute('tabindex')), ['0', '-1', '-1', '-1', '-1'])
  })
})

test('Overview: one summary per tab, and what needs attention from counts, not from invented health', async (t) => {
  const { table } = routes()
  await mount(t, integrationsPage(), table, async (view) => {
    const text = panel(view)
    for (const heading of ['Needs attention', 'Music', 'Discord', 'System', 'Alerts']) assert.match(text, new RegExp(heading))
    assert.match(text, /1 Discord delivery has failed/)
    assert.match(text, /2 Discord deliveries are uncertain/)
    assert.match(text, /Server set · 2 of 4 announcement types have a channel · 3 waiting/, 'waiting is routine: it is in the row, not in what needs attention')
    assert.match(text, /Spotify last checked .* · matching on/)
    assert.match(text, /Notifications off, no run recorded/)
    // Red for the failure, amber for the warning, failures first, and nothing else on the page is colored.
    assert.deepEqual([...view.container.querySelectorAll('.integrations-rows li[data-tone]')].map((item) => item.dataset.tone), ['danger', 'warning'])
    assert.equal(view.container.querySelectorAll('[data-slot="badge"], .badge').length, 0)
    assert.equal(view.container.querySelectorAll('.disclosure').length, 0, 'the facts are on their tabs')
    assert.doesNotMatch(text, /healthy|online|connected/i)
    await view.click('Open Discord')
    assert.equal(selectedTab(view), 'Discord')
  })
  // Nothing set: the Overview says so, and nothing is reported as fine.
  await mount(t, integrationsPage(), routes({ discord: json(unset()) }).table, async (view) => {
    assert.match(panel(view), /No Discord server is set: no bot claims any work and nothing is announced/)
    assert.match(panel(view), /No server set · 0 of 4 announcement types have a channel/)
    assert.doesNotMatch(panel(view), /Presale announcements will not be posted/, 'one cause, one line')
  })
  await mount(t, integrationsPage(), routes({ discord: json(settings({ bots: { shows: bot(), presales: bot(), releases: bot() } })) }).table, async (view) => {
    assert.match(panel(view), /Nothing in Show Tracker’s records needs attention/)
    assert.doesNotMatch(panel(view), /healthy|online|connected/i)
  })
})

test('Overview and tabs: a failed Discord read does not hide the rest, and a failed facts read does not hide Discord', async (t) => {
  await mount(t, integrationsPage(), routes({ discord: failure() }).table, async (view) => {
    assert.match(panel(view), /The Discord settings could not be read/)
    assert.match(panel(view), /Spotify last checked/)
  })
  await mount(t, integrationsPage('?tab=discord'), routes({ factsBody: failure() }).table, async (view) => {
    assert.match(panel(view), /Authorized server/)
    assert.match(panel(view), /111111111111111111/)
    await open(view, 'Music')
    assert.match(view.container.querySelector('[role="alert"]')?.textContent ?? '', /Could not load integrations/)
  })
  let working = false
  await mount(t, integrationsPage('?tab=discord'), { ...routes().table, '/api/admin/discord': () => (working ? json(settings()) : failure()) }, async (view) => {
    assert.match(view.container.querySelector('[role="alert"]')?.textContent ?? '', /Could not load the Discord settings/)
    working = true
    await view.click('Try again')
    assert.match(panel(view), /Authorized server/)
  })
  await mount(t, integrationsPage('?tab=discord'), { ...routes().table, '/api/admin/discord': json({}) }, async (view) => {
    assert.match(view.container.querySelector('[role="alert"]')?.textContent ?? '', /Could not load the Discord settings/, 'a body without the settings is a failed load')
  })
  await mount(t, integrationsPage('?tab=discord'), { ...routes().table, '/api/admin/discord': pending }, async (view) => {
    assert.match(view.text(), /Loading Discord settings/)
  })
})

test('Discord tab: the effective value of each kind, the presale fallback, and a clear not-set state', async (t) => {
  await mount(t, integrationsPage('?tab=discord'), routes().table, async (view) => {
    const text = panel(view)
    assert.match(text, /Authorized server/)
    assert.match(text, /Server 111111111111111111 · America\/New_York/)
    assert.match(text, /Show announcements.*Channel 333333333333333331/)
    assert.match(text, /Presale announcements.*Uses the shows channel 333333333333333331/)
    assert.match(text, /Uses the shows channel/)
    assert.match(text, /Music releases.*No channel set, so nothing is announced/)
    assert.match(text, /Blank means today \(New York\) when a channel is first saved/)
    assert.match(text, /Birthdays.*Blank uses the server’s time zone \(America\/New_York\)/)
    assert.equal(view.container.querySelector('form[aria-label="Birthdays destination"] [id]')?.tagName, 'INPUT')
    assert.ok(!field(view, 'Birthdays destination', 'Channel id').closest('form').textContent.includes('Mention role id'), 'birthdays take no mention role')
    assert.ok(field(view, 'Music releases destination', 'Announce releases from'), 'releases carry a boundary date')
    assert.ok(field(view, 'Birthdays destination', 'Time zone'), 'birthdays carry their own time zone')
  })
  await mount(t, integrationsPage('?tab=discord'), routes({ discord: json(unset()) }).table, async (view) => {
    const text = panel(view)
    assert.match(text, /No server is authorized, so no bot picks up any work and nothing is announced/)
    assert.match(text, /Presale announcements.*No channel set \(uses the shows channel once it is set\)/)
    assert.equal([...view.container.querySelectorAll('.admin-card .badge, [data-slot="badge"]')].filter((badge) => badge.textContent === 'Not set').length, 5, 'the server and each kind say Not set')
  })
  // A channel saved while no server is set does nothing, and the page says so.
  const noServer = unset()
  noServer.destinations.shows = empty({ channel_id: SHOWS })
  await mount(t, integrationsPage('?tab=discord'), routes({ discord: json(noServer) }).table, async (view) => {
    assert.match(panel(view), /Channel 333333333333333331 · needs a server first/)
  })
})

test('Discord tab: labels only where something needs a look, and the retired web-to-Discord notice is gone', async (t) => {
  const labels = (view) => [...view.container.querySelectorAll('.disclosure-status')].map((label) => label.textContent.trim())
  await mount(t, integrationsPage('?tab=discord'), routes().table, async (view) => {
    assert.doesNotMatch(panel(view), /Retired|web-to-Discord/)
    assert.deepEqual(labels(view), ['Not set', 'Not set', 'Needs a look'], 'two kinds without a channel, and the failed delivery')
  })
  await mount(t, integrationsPage('?tab=discord'), routes({ discord: json(settings({ bots: { shows: bot({ pending: 4 }), presales: bot(), releases: bot() } })) }).table, async (view) => {
    assert.deepEqual(labels(view), ['Not set', 'Not set'], 'a waiting delivery is routine')
    assert.match(panel(view), /3 bots · 4 waiting/)
  })
})

test('Music and System: a healthy or unmonitored card has no label, a failing one does, and the honest status stays inside', async (t) => {
  const labels = (view) => [...view.container.querySelectorAll('.disclosure-status')].map((label) => label.textContent.trim())
  const run = (extra) => ({ id: 1, trigger: 'scheduled', started_at: '2026-12-17T11:55:00Z', finished_at: '2026-12-17T11:56:00Z', claimed: 2, linked: 2, unmatched: 0, ambiguous: 0, failed: 0, stale: 0, released: 0, requests: 2, stop_reason: 'done', ...extra })
  const matching = (extra = {}, failed = 0) => ({ ...facts().release_matching, scheduler_called_at: '2026-12-17T11:58:00Z', last_scheduled_run: run(extra), runs: [run(extra)], counts: { ...facts().release_matching.counts, failed } })
  const popularity = json({ year: 2026, years: [2026], tracked: 4, done: 4, unavailable: 0, stale: 0, refresh_since: null, attempted: 0, cap: 18, period_ends: null, last_retrieved: null, configured: false })
  const healthy = facts({ release_matching: matching(), notifications: { ...facts().notifications, scheduler: { told_active: true, readable: true, last_run: { status: 'succeeded', started_at: '2026-12-17T11:55:00Z', finished_at: '2026-12-17T11:55:05Z', error_code: null }, last_success_at: '2026-12-17T11:55:00Z' } } })
  await mount(t, integrationsPage('?tab=music'), { ...routes({ factsBody: json(healthy) }).table, '/api/admin/popularity': popularity }, async (view) => {
    assert.deepEqual(labels(view), [])
    assert.match(panel(view), /4 of 10 artists tracked · last checked/)
    assert.match(panel(view), /Status Not monitored: no run history is kept/)
    assert.match(panel(view), /Matching on, last run succeeded · 5 of 20 releases linked/)
    assert.match(panel(view), /Off, provider key not set/)
    await open(view, 'System')
    assert.deepEqual(labels(view), [])
    assert.match(panel(view), /Last succeeded 5 minutes ago/)
    assert.match(panel(view), /Job secret Set/)
  })
  const failing = facts({ release_matching: matching({ failed: 2 }, 2), notifications: { ...healthy.notifications, scheduler: { ...healthy.notifications.scheduler, last_run: { status: 'failed', started_at: '2026-12-17T11:59:00Z', finished_at: null, error_code: 'step_failed' } } } })
  await mount(t, integrationsPage('?tab=music'), { ...routes({ factsBody: json(failing) }).table, '/api/admin/popularity': popularity }, async (view) => {
    assert.deepEqual(labels(view), ['Last run had failures'])
    await open(view, 'System')
    assert.deepEqual(labels(view), ['Last run had failures'])
    await open(view, 'Overview')
    assert.deepEqual([...view.container.querySelectorAll('.integrations-rows li[data-tone="danger"] .integrations-row-text')].map((item) => item.textContent),
      ['2 Apple Music searches failed and can be retried.', 'The last scheduled notification run failed.', '1 Discord delivery has failed.'])
  })
})

test('System: both scheduled jobs in one list, with what a run did and the step that failed', async (t) => {
  const run = (over) => ({ job: 'notifications', status: 'succeeded', started_at: '2026-12-17T11:55:00Z', finished_at: '2026-12-17T11:55:05Z', error_code: null, counts: {}, failed_steps: [], ...over })
  const jobs = {
    last_day: { notifications: 288, 'apple-music-releases': 271 }, failed_last_day: 1, push_week: { sent: 4, failed: 1 },
    runs: [run({ counts: { reminders_created: 3 } }), run({ job: 'apple-music-releases', started_at: '2026-12-17T11:54:00Z' }), run({ status: 'failed', started_at: '2026-12-17T09:00:00Z', error_code: 'step_failed', failed_steps: ['plan'] })],
  }
  const body = facts({ notifications: { ...facts().notifications, push: { configured: true, readable: true, last_sent_at: '2026-12-17T11:55:05Z' }, jobs } })
  await mount(t, integrationsPage('?tab=system'), routes({ factsBody: json(body) }).table, async (view) => {
    assert.match(panel(view), /Last 24 hours: 288 notification runs, 271 Apple Music runs · 1 failed/)
    const rows = [...view.container.querySelectorAll('.admin-runs tbody tr')].map((tr) => [...tr.querySelectorAll('td')].slice(1).map((td) => td.textContent))
    assert.deepEqual(rows, [['Notifications', 'reminders created 3'], ['Apple Music', 'Nothing to do'], ['Notifications', 'Failed: plan']])
    assert.match(panel(view), /Last 7 days 4 sent, 1 failed/)
  })
  await mount(t, integrationsPage('?tab=system'), routes({ factsBody: json(facts({ notifications: { ...facts().notifications, jobs: null } })) }).table, async (view) => {
    assert.match(panel(view), /No list of runs to show/)
  })
})

test('matching controls: a batch, a retry and the switch use the one route; a switch that fails keeps its question open', async (t) => {
  const sent = []
  let allow = false
  let on = true
  const failing = facts({ release_matching: { ...facts().release_matching, scheduler_called_at: '2026-12-17T11:58:00Z', last_scheduled_run: null, counts: { ...facts().release_matching.counts, failed: 2 } } })
  const table = {
    ...routes({ factsBody: json(failing) }).table, '/api/admin/popularity': failure(),
    '/api/releases/apple-music/matching': (init) => {
      const method = init?.method ?? 'GET'
      if (method === 'GET') return json({ ...failing.release_matching, enabled: on })
      sent.push([method, JSON.parse(init.body)])
      if (method === 'PATCH') { if (allow) on = JSON.parse(init.body).enabled; return allow ? json({ enabled: on }) : failure() }
      return json(JSON.parse(init.body).action === 'run' ? { status: 'ok', linked: 3, unmatched: 1, ambiguous: 0, failed: 0 } : { retried: 2 })
    },
  }
  globalThis.routeStatesToasts = []
  await mount(t, integrationsPage('?tab=music'), table, async (view) => {
    await view.click('Run a batch now')
    assert.equal(toasts().at(-1)?.description, '4 searched: 3 linked, 1 without a match.')
    await view.click('Retry failed searches')
    assert.equal(toasts().at(-1)?.description, '2 releases are due at the next run.')
    await view.click('Turn off')
    await press(view, dialogButton(view, 'Turn off'))
    assert.ok(dialog(view), 'nothing was changed, so the question stays')
    assert.match(spaced(dialog(view)), /Internal server error/)
    allow = true
    await press(view, dialogButton(view, 'Turn off'))
    assert.equal(dialog(view), null)
    assert.match(panel(view), /Matching off/, 'the card follows what was read after the change')
    await view.click('Turn on automatic matching')
    assert.match(panel(view), /Matching on/)
    assert.deepEqual(sent, [['POST', { action: 'run' }], ['POST', { action: 'retry_failed' }], ['PATCH', { enabled: false }], ['PATCH', { enabled: false }], ['PATCH', { enabled: true }]])
  })
})

test('Discord tab: ids are validated before anything is sent, with clear errors', async (t) => {
  const { table, calls } = routes({ write: () => json(settings()) })
  await mount(t, integrationsPage('?tab=discord'), table, async (view) => {
    const server = 'Authorized server'
    await fill(view, server, 'Server id', '12ab')
    await save(view, server)
    assert.match(spaced(view.container.querySelector(`form[aria-label="${server}"]`)), /The server id must be digits only/)
    await fill(view, server, 'Server id', '12345')
    assert.match(spaced(view.container.querySelector(`form[aria-label="${server}"]`)), /The server id must be 15 to 25 digits long/)
    await fill(view, server, 'Server id', '')
    await save(view, server)
    assert.match(spaced(view.container.querySelector(`form[aria-label="${server}"]`)), /Enter the server id/)
    await fill(view, server, 'Server id', GUILD)
    await fill(view, server, 'Time zone', 'Mars/Phobos')
    await save(view, server)
    assert.match(spaced(view.container.querySelector(`form[aria-label="${server}"]`)), /Use a time zone name such as America\/New_York/)

    const shows = 'Show announcements destination'
    await fill(view, shows, 'Channel id', 'general')
    await fill(view, shows, 'Mention role id', '99')
    await save(view, shows)
    const text = spaced(view.container.querySelector(`form[aria-label="${shows}"]`))
    assert.match(text, /The channel id must be digits only/)
    assert.match(text, /The role id must be 15 to 25 digits long/)
    assert.equal(field(view, shows, 'Channel id').getAttribute('aria-invalid'), 'true')

    const releases = 'Music releases destination'
    await fill(view, releases, 'Channel id', OTHER)
    await fill(view, releases, 'Announce releases from', '2020-01-01')
    await save(view, releases)
    assert.match(spaced(view.container.querySelector(`form[aria-label="${releases}"]`)), /The boundary can be today or later/)

    const birthdays = 'Birthdays destination'
    await fill(view, birthdays, 'Time zone', 'Nowhere/Land')
    await save(view, birthdays)
    assert.match(spaced(view.container.querySelector(`form[aria-label="${birthdays}"]`)), /Use a time zone name/)
    assert.deepEqual(calls.put, [], 'an invalid value is never sent')
    assert.equal(doc(view).querySelector('[role="dialog"]'), null, 'and never reaches the confirmation')
  })
})

test('Discord tab: a change of the channel needs an explicit confirmation, and cancelling sends nothing', async (t) => {
  const { table, calls } = routes({ write: (kind, body) => {
    const next = settings()
    next.destinations.shows = empty({ channel_id: body.channel_id, resolved_channel_id: body.channel_id, role_id: body.role_id, updated_at: '2026-12-17T12:05:00Z' })
    return json(next)
  } })
  globalThis.routeStatesToasts = []
  await mount(t, integrationsPage('?tab=discord'), table, async (view) => {
    const shows = 'Show announcements destination'
    await fill(view, shows, 'Channel id', OTHER)
    await save(view, shows)
    assert.match(spaced(dialog(view)), /Change where announcements go\?/)
    assert.match(spaced(dialog(view)), new RegExp(`Show announcements will be announced in channel ${OTHER} instead of ${SHOWS}`))
    assert.match(spaced(dialog(view)), /recorded in the Audit Log/)
    assert.deepEqual(calls.put, [], 'nothing is sent before the confirmation')
    await press(view, dialogButton(view, 'Cancel'))
    assert.equal(dialog(view), null)
    assert.deepEqual(calls.put, [])
    assert.equal(field(view, shows, 'Channel id').value, OTHER, 'the entry is kept for another try')

    await save(view, shows)
    await press(view, dialogButton(view, 'Save change'))
    assert.deepEqual(calls.put, [['destination', { kind: 'shows', channel_id: OTHER, role_id: null, confirmed: true }]])
    assert.equal(dialog(view), null)
    assert.equal(toasts().at(-1)?.title, 'Show announcements saved')
    assert.match(panel(view), new RegExp(`Show announcements.*Channel ${OTHER}`), 'the page shows the saved value from the answer')
  })
})

test('Discord tab: a role-only change is saved without a confirmation; clearing a channel and the first channel do ask', async (t) => {
  const { table, calls } = routes({ write: () => json(settings()) })
  await mount(t, integrationsPage('?tab=discord'), table, async (view) => {
    const shows = 'Show announcements destination'
    await fill(view, shows, 'Mention role id', ROLE)
    await save(view, shows)
    assert.equal(dialog(view), null, 'no confirmation: where announcements go does not change')
    assert.deepEqual(calls.put, [['destination', { kind: 'shows', channel_id: SHOWS, role_id: ROLE }]])

    const releases = 'Music releases destination'
    await fill(view, releases, 'Channel id', OTHER)
    await save(view, releases)
    assert.match(spaced(dialog(view)), new RegExp(`Music releases will be announced in channel ${OTHER}\\.`), 'the first channel starts announcements')
    await press(view, dialogButton(view, 'Cancel'))

    const presales = 'Presale announcements destination'
    assert.equal(field(view, presales, 'Channel id').value, '')
    await fill(view, presales, 'Channel id', OTHER)
    await fill(view, presales, 'Channel id', '')
    assert.equal(view.container.querySelector(`form[aria-label="${presales}"] button[type="submit"]`).disabled, true, 'unchanged: nothing to save')
  })
  // Clearing an existing channel confirms what it means.
  await mount(t, integrationsPage('?tab=discord'), routes({ write: () => json(settings()) }).table, async (view) => {
    const shows = 'Show announcements destination'
    await fill(view, shows, 'Channel id', '')
    await save(view, shows)
    assert.match(spaced(dialog(view)), /Clearing the Shows channel stops Event Bot being handed show announcements\. It does not cancel announcements already queued, and there is no bulk cancel\. Presales has no channel of its own, so presale announcements will not be posted either/)
    await press(view, dialogButton(view, 'Cancel'))
    await fill(view, 'Music releases destination', 'Channel id', OTHER)
    await fill(view, 'Music releases destination', 'Channel id', '')
  })
})

test('Discord tab: the server asks before it is changed or first set, and sends the confirmation with the change', async (t) => {
  const { table, calls } = routes({ write: (kind, body) => json(settings({ server: { guild_id: body.guild_id, time_zone: body.time_zone ?? 'America/New_York', updated_at: '2026-12-17T12:10:00Z' } })) })
  await mount(t, integrationsPage('?tab=discord'), table, async (view) => {
    const server = 'Authorized server'
    await fill(view, server, 'Server id', OTHER_GUILD)
    await save(view, server)
    assert.match(spaced(dialog(view)), /Change the authorized server\?/)
    assert.match(spaced(dialog(view)), new RegExp(`server ${OTHER_GUILD} instead of ${GUILD}`))
    assert.deepEqual(calls.put, [])
    await press(view, dialogButton(view, 'Change server'))
    assert.deepEqual(calls.put, [['server', { guild_id: OTHER_GUILD, time_zone: 'America/New_York', confirmed: true }]])
    assert.match(panel(view), /Server 222222222222222222 · America\/New_York/)
    // The time zone alone does not move announcements: no confirmation.
    await fill(view, server, 'Time zone', 'Europe/London')
    await save(view, server)
    assert.equal(dialog(view), null)
    assert.deepEqual(calls.put.at(-1), ['server', { guild_id: OTHER_GUILD, time_zone: 'Europe/London' }])
  })
  const fresh = routes({ discord: json(unset()), write: (kind, body) => json(settings({ server: { guild_id: body.guild_id, time_zone: 'America/New_York', updated_at: null } })) })
  await mount(t, integrationsPage('?tab=discord'), fresh.table, async (view) => {
    await fill(view, 'Authorized server', 'Server id', GUILD)
    await save(view, 'Authorized server')
    assert.match(spaced(dialog(view)), /Set the authorized server\?/)
    await press(view, dialogButton(view, 'Set server'))
    assert.equal(fresh.calls.put[0][1].confirmed, true)
  })
})

test('Discord tab: a refused save keeps the entry and says why, and a failed save does not claim success', async (t) => {
  globalThis.routeStatesToasts = []
  const refusal = routes({ write: () => json({ error: 'That destination is not valid. Check the channel and role ids, the date and the time zone.' }, 400) })
  await mount(t, integrationsPage('?tab=discord'), refusal.table, async (view) => {
    const shows = 'Show announcements destination'
    await fill(view, shows, 'Mention role id', ROLE)
    await save(view, shows)
    assert.match(view.container.querySelector(`form[aria-label="${shows}"] [role="alert"]`)?.textContent ?? '', /That destination is not valid/)
    assert.equal(field(view, shows, 'Mention role id').value, ROLE)
    assert.equal(toasts().length, 0)
  })
  const down = routes({ write: () => failure() })
  await mount(t, integrationsPage('?tab=discord'), down.table, async (view) => {
    await fill(view, 'Authorized server', 'Time zone', 'Europe/London')
    await save(view, 'Authorized server')
    assert.match(view.container.querySelector('form[aria-label="Authorized server"] [role="alert"]')?.textContent ?? '', /Something went wrong/)
    assert.equal(toasts().length, 0)
  })
})

test('Discord tab: per bot, when it last asked for work and its pending, failed and uncertain counts, with no health claim', async (t) => {
  await mount(t, integrationsPage('?tab=discord'), routes().table, async (view) => {
    const cards = [...view.container.querySelectorAll('.admin-card')]
    const card = (name) => { const element = cards.find((candidate) => candidate.querySelector('h3')?.textContent === name); return element ? spaced(element) : '' }
    assert.match(card('Event Bot'), /Last asked for work Dec 17, 2026.*\((just now|\d+ (minutes?|hours?|days?) ago)\).*Pending 3.*Failed 1.*Uncertain 2/)
    assert.match(card('QueueAnon'), /Last asked for work .*Pending 0.*Failed 0.*Uncertain 0/)
    assert.match(card('Beep Boop'), /Music releases .*Last asked for work Not set up yet/)
    assert.match(card('Event Bot'), /never retried automatically/)
    assert.match(panel(view), /shows the bot asked for work, not that Discord received a message/)
    assert.doesNotMatch(panel(view), /healthy|online|connected/i)
  })
})

test('delivery history: rows with their statuses and errors, filters by kind and status, and paging', async (t) => {
  const rows = [
    delivery(1, { title: 'Aurora Vale', status: 'failed', attempts: 5, last_error: 'Discord rejected the message', sent_at: null, next_attempt_at: null }),
    delivery(2, { kind: 'releases', title: 'Afterglow Season', status: 'uncertain', last_error: 'claim expired; outcome uncertain', sent_at: null }),
    delivery(3, { kind: 'presales', title: 'Hollow Coast (announcement)', status: 'pending', scheduled_for: null, sent_at: null, next_attempt_at: '2026-12-18T10:00:00Z', attempts: 0 }),
  ]
  const { table, calls } = routes({ history: (url) => {
    const pageNumber = Number(url.searchParams.get('page'))
    if (url.searchParams.get('status') === 'cancelled') return json(deliveryPage([], 0))
    return json(deliveryPage(pageNumber === 2 ? [delivery(26, { title: 'Page two show' })] : rows, 26, pageNumber))
  } })
  await mount(t, integrationsPage('?tab=discord'), table, async (view) => {
    assert.deepEqual(calls.history[0], { page: '1' })
    const text = panel(view)
    assert.match(text, /Aurora Vale.*Show announcements.*Failed.*5.*Discord rejected the message/)
    assert.match(text, /Afterglow Season.*Music releases.*Uncertain.*claim expired; outcome uncertain/)
    assert.match(text, /Hollow Coast \(announcement\).*Presale announcements.*Pending.*Not scheduled.*Dec 18, 2026.*Not sent/)
    assert.match(text, /Page 1 of 2 · 26 deliveries/)
    const headers = [...view.container.querySelectorAll('.discord-deliveries th')].map((cell) => cell.textContent)
    assert.deepEqual(headers, ['Announcement', 'Status', 'Scheduled', 'Next attempt', 'Sent', 'Attempts', 'Last error'])

    await view.click('Next')
    assert.equal(calls.history.at(-1).page, '2')
    assert.match(panel(view), /Page two show/)
    assert.match(panel(view), /Page 2 of 2 · 26 deliveries/)
    assert.equal([...view.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Next').disabled, true)
    await view.click('Previous')
    assert.equal(calls.history.at(-1).page, '1')

    const select = (label) => doc(view).getElementById([...view.container.querySelectorAll('label')].find((candidate) => candidate.textContent.trim() === label).htmlFor)
    const choose = async (element, value) => {
      await act(async () => {
        Object.getOwnPropertyDescriptor(view.window.HTMLSelectElement.prototype, 'value').set.call(element, value)
        element.dispatchEvent(new view.window.Event('change', { bubbles: true }))
      })
      await view.settle()
    }
    await choose(select('Kind'), 'releases')
    assert.deepEqual(calls.history.at(-1), { page: '1', kind: 'releases' })
    await choose(select('Status'), 'failed')
    assert.deepEqual(calls.history.at(-1), { page: '1', kind: 'releases', status: 'failed' })
    await choose(select('Status'), 'cancelled')
    assert.match(panel(view), /No deliveries match these filters/)
    assert.deepEqual([...select('Status').options].map((option) => option.value), ['', 'pending', 'claiming', 'sent', 'failed', 'uncertain', 'cancelled'])
    assert.deepEqual([...select('Kind').options].map((option) => option.value), ['', 'shows', 'presales', 'releases'])
    assert.ok(!/retry|cancel|send now/i.test([...view.container.querySelectorAll('.discord-deliveries button')].map((button) => button.textContent).join(' ')), 'the history is read only')
  })
})

test('delivery history: an empty history, a failed read with retry, and a body without rows', async (t) => {
  await mount(t, integrationsPage('?tab=discord'), routes({ history: () => json(deliveryPage([], 0)) }).table, async (view) => {
    assert.match(panel(view), /No deliveries yet/)
  })
  let working = false
  await mount(t, integrationsPage('?tab=discord'), routes({ history: () => (working ? json(deliveryPage([delivery(1)], 1)) : failure()) }).table, async (view) => {
    assert.match(panel(view), /Could not load the delivery history/)
    assert.doesNotMatch(panel(view), /No deliveries yet/, 'a failed read is not an empty history')
    working = true
    const retry = [...view.container.querySelectorAll('[role="alert"] button')].find((button) => button.textContent.trim() === 'Try again')
    await press(view, retry)
    assert.match(panel(view), /Show 1/)
  })
  await mount(t, integrationsPage('?tab=discord'), routes({ history: () => json({}) }).table, async (view) => {
    assert.match(panel(view), /Could not load the delivery history/)
  })
})

test('Discord tab: outside production the page says the bots deliver only for the production database', async (t) => {
  await mount(t, integrationsPage('?tab=discord'), routes({ discord: json(settings({ environment: 'preview' })) }).table, async (view) => {
    assert.match(panel(view), /This is not production \(Preview deployment\)\. What you set here stays in this deployment’s own database, and the bots deliver only for production/)
  })
  await mount(t, integrationsPage('?tab=discord'), routes({ discord: json(settings({ environment: 'production' })) }).table, async (view) => {
    assert.doesNotMatch(panel(view), /not production/)
  })
})

test('no credential, token or secret is ever read into or shown by the Discord tab', async (t) => {
  await mount(t, integrationsPage('?tab=discord'), routes().table, async (view) => {
    assert.doesNotMatch(view.container.innerHTML, /type="password"/)
    assert.doesNotMatch(panel(view), /\btoken\b|\bsecret\b|webhook/i)
  })
})

// DEC-617 / DEC-618: Event Bot stays off until the owner chooses; QueueAnon and Beep Boop work meanwhile.
const nameOf = (candidate) => candidate.querySelector('.disclosure-title')?.textContent ?? candidate.querySelector('h3')?.textContent
const cardsOf = (view) => [...view.container.querySelectorAll('.admin-card, .disclosure')]
const cardText = (view, name) => { const element = cardsOf(view).find((candidate) => nameOf(candidate) === name); return element ? spaced(element) : '' }

test('Event Bot off: Shows unset is a normal, neutral state, and the other kinds save and show without it', async (t) => {
  // Presales and releases set and claiming, Shows unset: QueueAnon and Beep Boop read as having asked for work, Event Bot as not set up.
  const live = settings({
    destinations: { shows: empty(), presales: empty({ channel_id: OTHER, resolved_channel_id: OTHER, role_id: ROLE }), releases: empty({ channel_id: SHOWS, resolved_channel_id: SHOWS, announce_from: '2026-12-20' }), birthdays: empty() },
    bots: { shows: bot(), presales: bot({ last_claim_at: '2026-12-17T11:58:00Z', pending: 1 }), releases: bot({ last_claim_at: '2026-12-17T11:50:00Z' }) },
  })
  const { table, calls } = routes({ discord: json(live), write: () => json(live) })
  await mount(t, integrationsPage('?tab=discord'), table, async (view) => {
    assert.match(cardText(view, 'QueueAnon'), /Last asked for work Dec 17, 2026.*Pending 1/)
    assert.match(cardText(view, 'Beep Boop'), /Last asked for work Dec/)
    assert.match(cardText(view, 'Event Bot'), /Last asked for work Not set up yet Pending 0 Failed 0 Uncertain 0/)
    // Presales is shown and saved on its own: its channel and role stand alone, and there is no warning.
    assert.match(cardText(view, 'Presale announcements'), new RegExp(`Channel ${OTHER}`))
    assert.equal(field(view, 'Presale announcements destination', 'Mention role id').value, ROLE)
    assert.doesNotMatch(panel(view), /Presale announcements will not be posted/)
    assert.match(cardText(view, 'Show announcements'), /No channel set, so nothing is announced/)
    // Nothing on a bot says it is unhealthy, and the unset bot has no warning, danger or error badge.
    const eventBot = cardsOf(view).find((candidate) => nameOf(candidate) === 'Event Bot')
    assert.equal(eventBot.querySelectorAll('[class*="warning"], [class*="danger"]').length, 0, 'Event Bot unset is neutral')
    assert.doesNotMatch(panel(view), /healthy|unhealthy|online|connected|running/i)
    // Shows guidance, in plain words.
    const guidance = spaced(view.container.querySelector('[data-guidance="shows"]'))
    assert.match(guidance, /Event Bot is off while this channel is empty\. That is expected: leave it empty until you want show announcements/)
    assert.match(guidance, /noon, three New York days before the show\) is still ahead\. Nothing from the past is posted/)
    assert.match(guidance, /More than 12 hours late: cancelled when Event Bot first claims, never posted\. Less than 12 hours late: will post when Event Bot starts\./)
    assert.match(guidance, /delivery history for Show announcements still Pending/)
    // Saving Presales (a role change) works with Shows unset and sends only presales.
    await fill(view, 'Presale announcements destination', 'Mention role id', '444444444444444449')
    await save(view, 'Presale announcements destination')
    assert.deepEqual(calls.put, [['destination', { kind: 'presales', channel_id: OTHER, role_id: '444444444444444449' }]])
  })
  // The Overview has no needs-attention item for the unset bot; the times the bots asked for work are on the Discord tab.
  await mount(t, integrationsPage(), routes({ discord: json(live) }).table, async (view) => {
    const text = panel(view)
    assert.match(text, /Nothing in Show Tracker’s records needs attention/)
    assert.doesNotMatch(text, /Event Bot/)
    assert.doesNotMatch(text, /Presale announcements will not be posted/)
  })
  // A bot with a channel that has never asked for work is Not active, neutrally.
  const never = settings({ bots: { shows: bot(), presales: bot(), releases: bot() } })
  await mount(t, integrationsPage('?tab=discord'), routes({ discord: json(never) }).table, async (view) => {
    assert.match(cardText(view, 'Event Bot'), /Last asked for work Not active: it has not asked for work yet/)
  })
})

test('Event Bot off: Presales with no channel and Shows unset warns before saving, and clearing Shows says what it does', async (t) => {
  const quiet = unset()
  quiet.server = settings().server
  const { table, calls } = routes({ discord: json(quiet), write: () => json(quiet) })
  await mount(t, integrationsPage('?tab=discord'), table, async (view) => {
    assert.match(cardText(view, 'Presale announcements'), /Presale announcements will not be posted: Presales has no channel of its own and Shows is not set/)
    assert.match(panel(view), /Presale announcements will not be posted: Presales has no channel/, 'the Overview carries it too')
    await fill(view, 'Presale announcements destination', 'Channel id', OTHER)
    assert.doesNotMatch(cardText(view, 'Presale announcements'), /will not be posted/, 'the warning goes once Presales has a channel')
    // Setting Shows warns that it queues announcements for Event Bot, and asks first.
    await fill(view, 'Show announcements destination', 'Channel id', SHOWS)
    await save(view, 'Show announcements destination')
    const text = spaced(dialog(view))
    assert.match(text, /This queues show announcements for Event Bot, for shows whose announcement time is still ahead/)
    assert.match(text, /Nothing from the past is posted\. More than 12 hours late: cancelled when Event Bot first claims, never posted\. Less than 12 hours late: will post when Event Bot starts\./)
    assert.deepEqual(calls.put, [])
    await press(view, dialogButton(view, 'Cancel'))
  })
  const set = routes({ write: () => json(settings()) })
  await mount(t, integrationsPage('?tab=discord'), set.table, async (view) => {
    assert.match(spaced(view.container.querySelector('[data-guidance="shows"]')), /Event Bot is on because this channel is set\. Clear the channel and save to turn it off\..*Clearing the channel stops new announcements but does not cancel ones already queued, and there is no bulk cancel/)
  })
})

test('delivery history: a Shows announcement still Pending after its time is labelled Overdue, with the rule', async (t) => {
  const past = '2020-01-01T17:00:00Z'
  const future = '2099-01-01T17:00:00Z'
  const rows = [
    delivery(1, { title: 'Late show', status: 'pending', scheduled_for: past, sent_at: null }),
    delivery(2, { title: 'Later show', status: 'pending', scheduled_for: future, sent_at: null }),
    delivery(3, { title: 'Late release', kind: 'releases', status: 'pending', scheduled_for: past, sent_at: null }),
    delivery(4, { title: 'Sent show', status: 'sent', scheduled_for: past }),
  ]
  await mount(t, integrationsPage('?tab=discord'), routes({ history: () => json(deliveryPage(rows, 4)) }).table, async (view) => {
    const lines = [...view.container.querySelectorAll('table.discord-deliveries tbody tr')].map((row) => spaced(row))
    assert.match(lines[0], /Late show.*Pending Overdue/)
    assert.doesNotMatch(lines[1], /Overdue/)
    assert.doesNotMatch(lines[2], /Overdue/, 'only show announcements are overdue')
    assert.doesNotMatch(lines[3], /Overdue/)
    assert.match(spaced(view.container.querySelector('[data-guidance="overdue"]')), /More than 12 hours late: cancelled when Event Bot first claims, never posted\. Less than 12 hours late: will post when Event Bot starts\./)
  })
  await mount(t, integrationsPage('?tab=discord'), routes({ history: () => json(deliveryPage([rows[1]], 1)) }).table, async (view) => {
    assert.equal(view.container.querySelector('[data-guidance="overdue"]'), null, 'no note when nothing is overdue')
  })
})
