// FT-0317: the Discord administration routes and model. Administrators only (signed out 401, a member 403, before anything is read
// or written), validated input, a confirmation before a change of where announcements go, no store caching, errors without
// internals, the audit wording, and no secret-key client anywhere in it. Nothing here reaches Supabase or Discord: the session and
// database are stubs (tests/helpers/app/administration-stubs.mjs). The database side is in tests/db/features/.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import { reset, t, root } from '../helpers/app/administration-stubs.mjs'
import '../helpers/app/load-app-typescript.mjs'

const model = await import('../../lib/discord-admin.ts')
const audit = await import('../../lib/audit.ts')
const tabs = await import('../../lib/admin-integrations-tabs.ts')
const settingsRoute = await import('../../app/api/admin/discord/route.ts')
const serverRoute = await import('../../app/api/admin/discord/server/route.ts')
const destinationsRoute = await import('../../app/api/admin/discord/destinations/route.ts')
const deliveriesRoute = await import('../../app/api/admin/discord/deliveries/route.ts')

const GUILD = '111111111111111111'
const OTHER_GUILD = '222222222222222222'
const CHANNEL = '333333333333333331'
const OTHER_CHANNEL = '333333333333333332'
const ROLE = '444444444444444441'
const source = (path) => readFileSync(new URL(path, root), 'utf8')

const dest = (extra = {}) => ({ channel_id: null, role_id: null, announce_from: null, time_zone: null, resolved_channel_id: null, updated_at: null, ...extra })
const bot = (extra = {}) => ({ last_claim_at: null, pending: 0, claiming: 0, sent: 0, failed: 0, uncertain: 0, cancelled: 0, ...extra })
const stored = (over = {}) => ({
  server: { guild_id: GUILD, time_zone: 'America/New_York', updated_at: '2026-12-10T12:00:00Z' },
  destinations: { shows: dest({ channel_id: CHANNEL, resolved_channel_id: CHANNEL }), presales: dest({ resolved_channel_id: CHANNEL }), releases: dest(), birthdays: dest() },
  bots: { shows: bot({ pending: 2, last_claim_at: '2026-12-17T11:00:00Z' }), presales: bot(), releases: bot({ failed: 1, uncertain: 1 }) },
  ...over,
})
const put = (url, body, method = 'PUT') => new NextRequest(`http://localhost${url}`, { method, headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) })
const get = (url) => new NextRequest(`http://localhost${url}`)
const names = () => t().rpcCalls.map(([name]) => name)

/** An rpc double: settings reads answer `current`, a write is recorded and changes nothing, deliveries answer `rows`. */
function database({ current = stored(), rows = [], fail = {} } = {}) {
  t().rpc = (name) => {
    if (fail[name]) return { data: null, error: fail[name] }
    if (name === 'admin_discord_settings') return { data: current, error: null }
    if (name === 'admin_discord_deliveries') return { data: rows, error: null }
    return { data: null, error: null }
  }
}

// ---- Who may call --------------------------------------------------------------------------------------------------------

const calls = [
  ['GET /api/admin/discord', () => settingsRoute.GET()],
  ['PUT /api/admin/discord/server', () => serverRoute.PUT(put('/api/admin/discord/server', { guild_id: GUILD, confirmed: true }))],
  ['PUT /api/admin/discord/destinations', () => destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'shows', channel_id: CHANNEL, confirmed: true }))],
  ['GET /api/admin/discord/deliveries', () => deliveriesRoute.GET(get('/api/admin/discord/deliveries'))],
]

for (const [label, call] of calls) {
  test(`${label}: signed out is refused 401 and a member 403, before the database is touched, never cached`, async () => {
    for (const [who, status] of [['anonymous', 401], ['member', 403]]) {
      reset(who)
      database()
      const response = await call()
      assert.equal(response.status, status, `${who}`)
      assert.equal(response.headers.get('cache-control'), 'private, no-store')
      assert.deepEqual(t().rpcCalls, [], `${who}: nothing was read or written`)
    }
  })
  test(`${label}: an administrator the database refuses is answered 403, and a database failure 500 without its text`, async () => {
    reset()
    database({ fail: { admin_discord_settings: { code: '42501', message: 'Only administrators can manage Discord' }, admin_discord_deliveries: { code: '42501', message: 'x' } } })
    assert.equal((await call()).status, 403)
    reset()
    const secret = 'connection to host db.internal.example failed at /srv/app/secret.sql'
    database({ fail: { admin_discord_settings: { code: 'XX000', message: secret }, admin_discord_deliveries: { code: 'XX000', message: secret } } })
    const response = await call()
    assert.equal(response.status, 500)
    const text = await response.text()
    assert.ok(!text.includes('internal') && !text.includes('secret.sql'), 'no internal text leaves the route')
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
  })
}

// ---- GET /api/admin/discord ------------------------------------------------------------------------------------------------

test('settings: the administrator reads the server, each destination and each bot, shaped by the model, with the environment', async () => {
  reset()
  database()
  const response = await settingsRoute.GET()
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  const body = await response.json()
  assert.deepEqual(Object.keys(body).sort(), ['bots', 'destinations', 'environment', 'server'])
  assert.deepEqual(Object.keys(body.destinations), ['shows', 'presales', 'releases', 'birthdays'])
  assert.deepEqual(Object.keys(body.bots), ['shows', 'presales', 'releases'])
  assert.equal(body.destinations.shows.channel_id, CHANNEL)
  assert.equal(body.bots.releases.failed, 1)
  assert.equal(body.environment, 'local')
  assert.deepEqual(names(), ['admin_discord_settings'], 'one read, nothing written')
})

test('settings: a database answer the model cannot read is a failure, and a missing part reads as not set', async () => {
  reset()
  t().rpc = () => ({ data: 'not an object', error: null })
  assert.equal((await settingsRoute.GET()).status, 500)
  reset()
  t().rpc = () => ({ data: { server: null, destinations: { shows: { channel_id: CHANNEL, junk: 1 } }, bots: {} }, error: null })
  const body = await (await settingsRoute.GET()).json()
  assert.equal(body.server, null)
  assert.equal(body.destinations.presales.channel_id, null)
  assert.equal(body.destinations.shows.channel_id, CHANNEL)
  assert.equal('junk' in body.destinations.shows, false, 'only the known fields are passed on')
  assert.equal(body.bots.shows.pending, 0)
})

// ---- PUT /api/admin/discord/server -----------------------------------------------------------------------------------------

test('server: invalid bodies are refused 400 before anything is read or written', async () => {
  for (const body of ['{not json', '', 'null', '[]', '"x"', { guild_id: 'abc' }, { guild_id: '12345' }, { guild_id: `${GUILD}${GUILD}` }, { guild_id: GUILD, time_zone: 'Mars/Phobos' },
    { guild_id: GUILD, extra: true }, { guild_id: GUILD, confirmed: 'yes' }, {}, { time_zone: 'UTC' }, { guild_id: 111111111111111111 }]) {
    reset()
    database()
    const response = await serverRoute.PUT(put('/api/admin/discord/server', body))
    assert.equal(response.status, 400, JSON.stringify(body))
    assert.equal(typeof (await response.json()).error, 'string')
    assert.deepEqual(t().rpcCalls, [], `${JSON.stringify(body)} reached the database`)
  }
})

test('server: changing it, or setting it the first time, needs the confirmation, and then writes through the administrator function', async () => {
  reset()
  database()
  const refused = await serverRoute.PUT(put('/api/admin/discord/server', { guild_id: OTHER_GUILD }))
  assert.equal(refused.status, 409)
  assert.equal((await refused.json()).confirmation_required, true)
  assert.deepEqual(names(), ['admin_discord_settings'], 'only the current value was read')

  reset()
  database()
  const done = await serverRoute.PUT(put('/api/admin/discord/server', { guild_id: ` ${OTHER_GUILD} `, time_zone: ' Europe/London ', confirmed: true }))
  assert.equal(done.status, 200)
  assert.deepEqual(t().rpcCalls, [['admin_discord_settings', undefined], ['admin_set_discord_server', { p_guild_id: OTHER_GUILD, p_time_zone: 'Europe/London' }], ['admin_discord_settings', undefined]])
  assert.deepEqual(Object.keys(await done.json()).sort(), ['bots', 'destinations', 'environment', 'server'], 'it answers with the settings as they are afterwards')

  reset()
  database({ current: stored({ server: null }) })
  assert.equal((await serverRoute.PUT(put('/api/admin/discord/server', { guild_id: GUILD }))).status, 409, 'the first server decides where announcements go too')
})

test('server: the same server with another time zone needs no confirmation; a blank zone keeps the current one', async () => {
  reset()
  database()
  assert.equal((await serverRoute.PUT(put('/api/admin/discord/server', { guild_id: GUILD, time_zone: 'Europe/London' }))).status, 200)
  assert.deepEqual(t().rpcCalls[1], ['admin_set_discord_server', { p_guild_id: GUILD, p_time_zone: 'Europe/London' }])
  reset()
  database()
  assert.equal((await serverRoute.PUT(put('/api/admin/discord/server', { guild_id: GUILD, time_zone: '  ' }))).status, 200)
  assert.deepEqual(t().rpcCalls[1], ['admin_set_discord_server', { p_guild_id: GUILD, p_time_zone: null }])
})

test('server: the database’s validation answers 400 with a fixed message, never its own text; other failures are 500', async () => {
  reset()
  database({ fail: { admin_set_discord_server: { code: '22023', message: 'Invalid time zone' } } })
  const refused = await serverRoute.PUT(put('/api/admin/discord/server', { guild_id: GUILD, time_zone: 'Europe/London' }))
  assert.equal(refused.status, 400)
  assert.match((await refused.json()).error, /time zone is not recognised/)
  reset()
  database({ fail: { admin_set_discord_server: { code: '22023', message: 'relation private.discord_server at /var/lib/x' } } })
  const unknown = await serverRoute.PUT(put('/api/admin/discord/server', { guild_id: GUILD, time_zone: 'Europe/London' }))
  assert.equal(unknown.status, 400)
  assert.ok(!(await unknown.text()).includes('/var/lib'), 'an unrecognised message is not repeated')
  reset()
  database({ fail: { admin_set_discord_server: { code: '40001', message: 'could not serialize' } } })
  assert.equal((await serverRoute.PUT(put('/api/admin/discord/server', { guild_id: GUILD, time_zone: 'Europe/London' }))).status, 500)
})

// ---- PUT /api/admin/discord/destinations -----------------------------------------------------------------------------------

test('destinations: invalid bodies are refused 400 before anything is read or written', async () => {
  const bad = [
    '{not json', 'null', {}, { kind: 'weather', channel_id: CHANNEL }, { kind: 'shows' }, { kind: 'shows', channel_id: 'general' }, { kind: 'shows', channel_id: '123' },
    { kind: 'shows', channel_id: CHANNEL, role_id: 'abc' }, { kind: 'shows', channel_id: CHANNEL, extra: 1 },
    { kind: 'birthdays', channel_id: CHANNEL, role_id: ROLE }, { kind: 'shows', channel_id: CHANNEL, time_zone: 'UTC' },
    { kind: 'shows', channel_id: CHANNEL, announce_from: '2026-12-31' }, { kind: 'releases', channel_id: CHANNEL, announce_from: '2026-02-30' },
    { kind: 'releases', channel_id: CHANNEL, announce_from: 'tomorrow' }, { kind: 'birthdays', channel_id: CHANNEL, time_zone: 'Nowhere/Land' },
    { kind: 'shows', channel_id: CHANNEL, confirmed: 1 }, { kind: 'shows', channel_id: 333333333333333331 },
  ]
  for (const body of bad) {
    reset()
    database()
    const response = await destinationsRoute.PUT(put('/api/admin/discord/destinations', body))
    assert.equal(response.status, 400, JSON.stringify(body))
    assert.deepEqual(t().rpcCalls, [], `${JSON.stringify(body)} reached the database`)
  }
})

test('destinations: a change of the channel needs the confirmation, a role or date change does not, and the arguments reach the function as given', async () => {
  reset()
  database()
  const refused = await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'shows', channel_id: OTHER_CHANNEL }))
  assert.equal(refused.status, 409)
  assert.equal((await refused.json()).confirmation_required, true)
  assert.deepEqual(names(), ['admin_discord_settings'])

  reset()
  database()
  assert.equal((await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'shows', channel_id: OTHER_CHANNEL, role_id: ROLE, confirmed: true }))).status, 200)
  assert.deepEqual(t().rpcCalls[1], ['admin_set_discord_destination', { p_kind: 'shows', p_channel_id: OTHER_CHANNEL, p_role_id: ROLE, p_announce_from: null, p_time_zone: null }])

  // Same channel, a role added: no confirmation.
  reset()
  database()
  assert.equal((await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'shows', channel_id: CHANNEL, role_id: ROLE }))).status, 200)
  // Clearing the channel changes where announcements go.
  reset()
  database()
  assert.equal((await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'shows', channel_id: null }))).status, 409)
  assert.equal((await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'shows', channel_id: '', confirmed: true }))).status, 200)
  assert.deepEqual(t().rpcCalls.at(-2), ['admin_set_discord_destination', { p_kind: 'shows', p_channel_id: null, p_role_id: null, p_announce_from: null, p_time_zone: null }])
})

test('destinations: releases carry the boundary date, birthdays their time zone and no role, presales may clear the channel to use the shows channel', async () => {
  reset()
  database({ current: stored({ destinations: { shows: dest({ channel_id: CHANNEL }), presales: dest(), releases: dest({ channel_id: CHANNEL }), birthdays: dest({ channel_id: CHANNEL }) } }) })
  await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'releases', channel_id: CHANNEL, announce_from: '2027-01-15' }))
  assert.deepEqual(t().rpcCalls[1], ['admin_set_discord_destination', { p_kind: 'releases', p_channel_id: CHANNEL, p_role_id: null, p_announce_from: '2027-01-15', p_time_zone: null }])
  await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'birthdays', channel_id: CHANNEL, time_zone: 'Asia/Tokyo' }))
  assert.deepEqual(t().rpcCalls.at(-2), ['admin_set_discord_destination', { p_kind: 'birthdays', p_channel_id: CHANNEL, p_role_id: null, p_announce_from: null, p_time_zone: 'Asia/Tokyo' }])
  reset()
  database()
  assert.equal((await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'presales', channel_id: null, role_id: ROLE }))).status, 200, 'no channel of its own: nothing changes where it goes')
})

test('destinations: a database refusal is a fixed 400, and the confirmation never bypasses the administrator check', async () => {
  reset()
  database({ fail: { admin_set_discord_destination: { code: '22023', message: 'Releases are announced from today or later' } } })
  const refused = await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'releases', channel_id: CHANNEL, announce_from: '2027-01-01', confirmed: true }))
  assert.equal(refused.status, 400)
  assert.match((await refused.json()).error, /today or later/)
  reset()
  database({ fail: { admin_set_discord_destination: { code: '42501', message: 'Only administrators can manage Discord' } } })
  assert.equal((await destinationsRoute.PUT(put('/api/admin/discord/destinations', { kind: 'shows', channel_id: OTHER_CHANNEL, confirmed: true }))).status, 403)
})

// ---- GET /api/admin/discord/deliveries -------------------------------------------------------------------------------------

const row = (n, extra = {}) => ({ kind: 'shows', title: `Show ${n}`, status: 'sent', scheduled_for: '2026-12-10T17:00:00Z', next_attempt_at: null, sent_at: '2026-12-10T17:01:00Z',
  attempts: 1, last_error: null, channel_id: CHANNEL, message_id: '555555555555555555', total: 61, ...extra })

test('deliveries: bad filters are refused 400 before the database, an unknown parameter too', async () => {
  for (const query of ['kind=birthdays', 'kind=Shows', 'status=healthy', 'status=', 'page=0', 'page=-1', 'page=abc', 'page=1.5', 'page=10001', 'limit=500', 'offset=3', 'kind=shows&kind=releases']) {
    reset()
    database()
    const response = await deliveriesRoute.GET(get(`/api/admin/discord/deliveries?${query}`))
    assert.equal(response.status, 400, query)
    assert.deepEqual(t().rpcCalls, [], query)
  }
})

test('deliveries: 25 to a page, the offset follows the page, kind and status are passed, and the answer holds no channel or message id', async () => {
  reset()
  database({ rows: [row(1), row(2, { last_error: 'x'.repeat(900), status: 'failed', attempts: 5 })] })
  const first = await deliveriesRoute.GET(get('/api/admin/discord/deliveries'))
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual(t().rpcCalls, [['admin_discord_deliveries', { p_limit: 25, p_offset: 0 }]])
  const body = await first.json()
  assert.equal(body.total, 61)
  assert.equal(body.page, 1)
  assert.equal(body.page_size, 25)
  assert.equal(body.rows.length, 2)
  assert.equal(body.rows[1].last_error.length, 500, 'a long error is cut')
  assert.ok(body.rows.every((r) => !('channel_id' in r) && !('message_id' in r) && !('total' in r)))

  reset()
  database({ rows: [] })
  const third = await deliveriesRoute.GET(get('/api/admin/discord/deliveries?kind=releases&status=failed&page=3'))
  assert.deepEqual(t().rpcCalls, [['admin_discord_deliveries', { p_kind: 'releases', p_status: 'failed', p_limit: 25, p_offset: 50 }]])
  assert.deepEqual((await third.json()).rows, [])
})

test('deliveries: a row the model does not know is left out, never shown half read', () => {
  const page = model.parseDeliveries([row(1), { ...row(2), status: 'healthy' }, { ...row(3), kind: 'birthdays' }, 'junk', null, row(4)], 2)
  assert.deepEqual(page.rows.map((r) => r.title), ['Show 1', 'Show 4'])
  assert.equal(page.page, 2)
  assert.deepEqual(model.parseDeliveries('nope', 1), { rows: [], total: 0, page: 1, page_size: 25 })
})

// ---- The model --------------------------------------------------------------------------------------------------------------

test('validation: ids are Discord snowflakes (digits, 15 to 25), time zones are real names, dates are calendar days', () => {
  assert.equal(model.snowflakeError('', 'The id'), null, 'blank is allowed: the caller decides')
  assert.equal(model.snowflakeError(CHANNEL, 'The id'), null)
  assert.match(model.snowflakeError('12ab', 'The channel id'), /The channel id must be digits only/)
  assert.match(model.snowflakeError('123', 'The channel id'), /15 to 25 digits long/)
  assert.match(model.snowflakeError('1'.repeat(26), 'The channel id'), /15 to 25 digits long/)
  assert.match(model.snowflakeError('１２３４５６７８９０１２３４５６', 'The id'), /digits only/, 'full-width digits are not digits')
  for (const zone of ['America/New_York', 'UTC', 'Europe/London', 'Asia/Kolkata']) assert.equal(model.isTimeZone(zone), true, zone)
  for (const zone of ['', 'Mars/Phobos', 'new york', '../etc', 'a'.repeat(65), 'America//New_York']) assert.equal(model.isTimeZone(zone), false, zone)
  assert.equal(model.isCalendarDay('2026-02-28'), true)
  assert.equal(model.isCalendarDay('2026-02-29'), false)
  assert.equal(model.isCalendarDay('2026-2-1'), false)
  assert.equal(model.todayInNewYork(new Date('2026-12-17T03:00:00Z')), '2026-12-16', 'a New York evening is still yesterday in UTC')
})

test('in effect: a presale with no channel of its own uses the shows channel; nothing is announced without a server or a channel', () => {
  const read = (over) => model.parseDiscordSettings(stored(over), 'local')
  const settings = read()
  assert.deepEqual(model.effectiveChannel('shows', settings), { state: 'own', channel: CHANNEL })
  assert.deepEqual(model.effectiveChannel('presales', settings), { state: 'fallback', channel: CHANNEL })
  assert.deepEqual(model.effectiveChannel('releases', settings), { state: 'not_set' })
  assert.match(model.effectiveChannelText('releases', settings), /^Not set: nothing is announced\.$/)
  assert.match(model.effectiveChannelText('presales', settings), /the shows channel/)
  const none = read({ server: null })
  assert.deepEqual(model.effectiveChannel('shows', none), { state: 'no_server', channel: CHANNEL })
  assert.match(model.effectiveChannelText('shows', none), /no server is set: nothing is announced/)
  const bare = read({ destinations: {} })
  assert.match(model.effectiveChannelText('presales', bare), /Not set: nothing is announced/)
  assert.deepEqual(model.attentionCounts(settings), { pending: 2, failed: 1, uncertain: 1 })
  assert.equal(model.changesChannel(null, null), false)
  assert.equal(model.changesChannel(CHANNEL, null), true)
  assert.equal(model.changesServer(null, GUILD), true)
  assert.equal(model.changesServer({ guild_id: GUILD }, GUILD), false)
  assert.equal(model.agoText('2026-12-17T11:57:00Z', '2026-12-17T12:00:00Z'), '3 minutes ago')
  assert.equal(model.agoText('2026-12-17T11:59:50Z', '2026-12-17T12:00:00Z'), 'just now')
  assert.equal(model.agoText(null, '2026-12-17T12:00:00Z'), null)
})

test('tabs: the address names the tab; anything else is Overview; other parameters are kept', () => {
  assert.deepEqual(tabs.INTEGRATION_TABS, ['overview', 'music', 'discord', 'system'])
  assert.equal(tabs.integrationTabFromSearch('discord'), 'discord')
  for (const value of [null, undefined, '', 'Discord', 'bogus', 'discord ']) assert.equal(tabs.integrationTabFromSearch(value), 'overview')
  assert.equal(tabs.integrationTabHref('discord', new URLSearchParams('')), '/profile/settings/admin/integrations?tab=discord')
  assert.equal(tabs.integrationTabHref('overview', new URLSearchParams('tab=music&x=1')), '/profile/settings/admin/integrations?x=1')
  assert.equal(tabs.integrationTabHref('overview', new URLSearchParams('tab=music')), '/profile/settings/admin/integrations')
})

// ---- Audit wording ----------------------------------------------------------------------------------------------------------

test('audit: a configuration change reads as a sentence with before and after, and the record type can be filtered', () => {
  const event = (changes) => ({ id: 1, occurred_at: '2026-12-17T12:00:00Z', actor_kind: 'member', actor_id: 'a', actor_name: 'Ada', actor_username: 'ada', actor_is_admin: true, summary: null, changes })
  const change = (operation, label, changes) => ({ entity_type: 'discord_configuration', entity_id: '00000000-0000-4000-8000-000000003171', entity_label: label, entity_detail: null, operation, changes, replaced: null })
  const created = audit.auditHeadline(event([change('created', 'Discord shows destination', { channel_id: { to: CHANNEL } })]))
  assert.equal(created.title, 'Set the Discord shows destination')
  assert.equal(created.detail, 'Channel id')
  const changed = change('updated', 'Discord server', { guild_id: { from: GUILD, to: OTHER_GUILD }, time_zone: { from: 'America/New_York', to: 'Europe/London' } })
  assert.equal(audit.auditHeadline(event([changed])).title, 'Changed the Discord server')
  assert.deepEqual(audit.auditFieldRows(changed).map((r) => [r.label, r.before?.text, r.after?.text]),
    [['Server id', GUILD, OTHER_GUILD], ['Time zone', 'America/New_York', 'Europe/London']])
  const cleared = audit.auditFieldRows(change('updated', 'Discord shows destination', { channel_id: { from: CHANNEL } }))
  assert.deepEqual([cleared[0].before?.text, cleared[0].after], [CHANNEL, null])
  assert.ok(audit.AUDIT_RECORDS.some(([value, label]) => value === 'discord_configuration' && label === 'Discord configuration'))
  assert.equal(audit.auditQuerySchema.safeParse({ record: 'discord_configuration' }).success, true)
})

// ---- Source scans -----------------------------------------------------------------------------------------------------------

const files = (dir) => readdirSync(join(fileURLToPath(new URL('../../', import.meta.url)), dir), { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])

test('scan: the Discord routes use the administrator gate and the session client only, answer through the no-store reply, and name no credential', () => {
  const routes = files('app/api/admin/discord').filter((file) => file.endsWith('route.ts'))
  assert.equal(routes.length, 4)
  const all = [...routes, 'lib/discord-admin.ts', 'lib/discord-admin.server.ts', 'components/admin/DiscordAdmin.tsx', 'components/admin/IntegrationsOverview.tsx']
  for (const file of routes) {
    const code = source(file)
    assert.match(code, /await adminSession\(\)/, `${file} checks the administrator first`)
    assert.doesNotMatch(code, /createSupabaseAdminClient|supabase\/admin|SERVICE_ROLE|SUPABASE_SECRET/, `${file} never reaches for the secret-key client`)
    assert.doesNotMatch(code, /NextResponse\.json/, `${file} answers through adminReply (private, no-store)`)
    assert.match(code, /export const dynamic = 'force-dynamic'/)
    assert.doesNotMatch(code, /console\.(log|info|debug)/)
  }
  for (const file of all) {
    const code = source(file)
    assert.doesNotMatch(code, /DISCORD_BOT_TOKEN|DISCORD_BOT_API_URL|process\.env\.DISCORD|authorization|Bearer |webhook/i, `${file} holds no Discord credential or address`)
    assert.doesNotMatch(code, /\bhealthy\b|\bonline\b|\bconnected\b/i, `${file} claims no health the records cannot show`)
  }
  assert.doesNotMatch(source('lib/discord-admin.server.ts'), /createSupabaseAdminClient/)
})

test('scan: the Discord tab can read and set the configuration only through its four routes, never the old notice path or a retry, cancel or send-now', () => {
  const code = source('components/admin/DiscordAdmin.tsx')
  const urls = [...code.matchAll(/['`](\/api\/[^'`?$]+)/g)].map((m) => m[1])
  assert.deepEqual([...new Set(urls)].sort(), ['/api/admin/discord/deliveries', '/api/admin/discord/destinations', '/api/admin/discord/server'])
  assert.doesNotMatch(code, /method: '(POST|PATCH|DELETE)'/)
  assert.doesNotMatch(code, /\bRetry\b|Cancel delivery|Send now|Resend/)
  const shell = source('components/admin/IntegrationsJobs.tsx')
  assert.match(shell, /fetch\('\/api\/admin\/discord'/)
  assert.doesNotMatch(shell + code, /DiscordCard|retired/i, 'the retired web-to-Discord notice is gone from the page (V2.2 UI audit)')
  assert.match(source('lib/discord.ts'), /DISCORD_BOT_API_URL/, 'the retired web-to-Discord notice code is untouched')
})
