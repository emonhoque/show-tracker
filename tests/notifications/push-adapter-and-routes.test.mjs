// Notifications: the Web Push adapter and the routes (FT-0226, FT-0227). The library that talks to a push service is replaced by
// a recorder, the Supabase session by a recording stub and the scheduled job's collaborators by a fake: nothing reaches a
// network, a database or a member. Verified: what the adapter sends and how each answer from a push service is classified
// (a 401 is our credentials, never the member's device); that push is off unless fully configured and never in Demo Mode; that
// the cron route fails closed without its secret; that a device registration is validated and the member's own; and what the
// Center's list and mark routes ask of the database and refuse.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const USER = 'c0000000-0000-4000-8000-000000000001'
const NOTE = 'c0000000-0000-4000-8000-0000000000a1'
const PUBLIC_KEY = 'B'.repeat(87)
const PRIVATE_KEY = 'C'.repeat(43)
const KEYS = { p256dh: 'D'.repeat(87), auth: 'e'.repeat(22) }
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/synthetic'

globalThis.notificationRoutes = { user: { id: USER }, calls: [], answer: () => ({ data: null, error: null }), push: [], pushAnswer: null, job: [], demo: false }
const stubs = {
  'server-only': '',
  'web-push': `export default { sendNotification: async (...args) => { const t = globalThis.notificationRoutes; t.push.push(args); if (t.pushAnswer) throw t.pushAnswer; return { statusCode: 201 } } }`,
  '@/lib/supabase/server': `export async function getAuthenticatedUser() {
    const t = globalThis.notificationRoutes
    const supabase = {
      rpc(name, args) { const call = { rpc: name, args }; t.calls.push(call); return Promise.resolve(t.answer(call)) },
      from(table) {
        const call = { table, ops: [] }
        t.calls.push(call)
        const builder = new Proxy({}, { get(_, key) {
          if (key === 'then') return (resolve, reject) => Promise.resolve(t.answer(call)).then(resolve, reject)
          return (...args) => { call.ops.push([key, ...args]); return builder }
        } })
        return builder
      },
    }
    return { user: t.user, supabase }
  }`,
  '@/lib/active-member.server': `export const getActiveMember = async () => ({ user: globalThis.notificationRoutes.user })`,
  '@/lib/notifications/runtime.server': `export const notificationRuntime = () => globalThis.notificationRoutes.runtime()`,
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const tap = globalThis.notificationRoutes
const push = await import('../../lib/notifications/push.server.ts')
const cron = await import('../../app/api/cron/notifications/route.ts')
const devices = await import('../../app/api/notifications/push/route.ts')
const selfTestRoute = await import('../../app/api/notifications/push/test/route.ts')
const feed = await import('../../app/api/notifications/route.ts')
const preferences = await import('../../app/api/notifications/preferences/route.ts')

const reset = () => { tap.calls = []; tap.answer = () => ({ data: null, error: null }); tap.push = []; tap.pushAnswer = null; tap.user = { id: USER } }
const withEnv = async (values, fn) => {
  const before = Object.fromEntries(Object.keys(values).map((name) => [name, process.env[name]]))
  for (const [name, value] of Object.entries(values)) { if (value === undefined) delete process.env[name]; else process.env[name] = value }
  try { return await fn() } finally { for (const [name, value] of Object.entries(before)) { if (value === undefined) delete process.env[name]; else process.env[name] = value } }
}
const configured = { VAPID_PUBLIC_KEY: PUBLIC_KEY, VAPID_PRIVATE_KEY: PRIVATE_KEY, VAPID_SUBJECT: 'mailto:operator@example.test' }
const json = (body, method = 'POST') => new Request('https://tracker.example.test/api', { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const target = { endpoint: ENDPOINT, ...KEYS }
const message = { title: 'Fixture Fest moved', body: 'Starts later.', url: '/shows/1', tag: 'abcdef0123456789abcdef01', urgent: false, ttl: 21600 }

// ---- The adapter -----------------------------------------------------------------------------------------------------

test('push is configured only by a complete, well-formed set of keys, and never in Demo Mode', () => {
  assert.deepEqual(push.readVapidConfig({ ...configured }), { publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY, subject: 'mailto:operator@example.test' })
  assert.notEqual(push.readVapidConfig({ ...configured, VAPID_SUBJECT: 'https://tracker.example.test/contact' }), null)
  for (const broken of [{}, { ...configured, VAPID_PRIVATE_KEY: undefined }, { ...configured, VAPID_PUBLIC_KEY: 'short' }, { ...configured, VAPID_PRIVATE_KEY: 'C'.repeat(44) },
    { ...configured, VAPID_PUBLIC_KEY: 'B'.repeat(86) + '+' }, { ...configured, VAPID_SUBJECT: 'operator@example.test' }, { ...configured, VAPID_SUBJECT: 'http://insecure.example.test' }])
    assert.equal(push.readVapidConfig(broken), null, JSON.stringify(broken).slice(0, 60))
})

test('the adapter sends the decided text and a link, nothing else, with the urgency, lifetime and topic the engine chose', async () => {
  reset()
  const sender = push.createWebPushSender({ publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY, subject: 'mailto:operator@example.test' })
  assert.deepEqual(await sender.send(target, message), { status: 'sent' })
  const [subscription, payload, options] = tap.push[0]
  assert.deepEqual(subscription, { endpoint: ENDPOINT, keys: KEYS })
  assert.deepEqual(JSON.parse(payload), { v: 1, title: message.title, body: message.body, url: message.url, tag: message.tag })
  assert.deepEqual([options.TTL, options.urgency, options.topic, options.timeout], [21600, 'normal', message.tag, 10_000])
  assert.equal(options.vapidDetails.subject, 'mailto:operator@example.test')
  await sender.send(target, { ...message, urgent: true, ttl: 3600 })
  assert.deepEqual([tap.push[1][2].urgency, tap.push[1][2].TTL], ['high', 3600])
})

test('each answer of a push service is classified: gone, retry with its wait, our credentials, permanent refusal, network', async () => {
  const sender = push.createWebPushSender({ publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY, subject: 'mailto:operator@example.test' })
  const answer = async (failure) => { reset(); tap.pushAnswer = failure; return sender.send(target, message) }
  assert.deepEqual(await answer({ statusCode: 410 }), { status: 'gone' })
  assert.deepEqual(await answer({ statusCode: 404 }), { status: 'gone' })
  assert.deepEqual(await answer({ statusCode: 429, headers: { 'retry-after': '90' } }), { status: 'retry', code: 'http_429', retryAfterSeconds: 90 })
  assert.deepEqual(await answer({ statusCode: 503, headers: {} }), { status: 'retry', code: 'http_503', retryAfterSeconds: undefined })
  // The push service refusing OUR keys must not delete a member's device.
  assert.deepEqual(await answer({ statusCode: 401 }), { status: 'retry', code: 'vapid_rejected' })
  assert.deepEqual(await answer({ statusCode: 403 }), { status: 'retry', code: 'vapid_rejected' })
  assert.deepEqual(await answer({ statusCode: 400 }), { status: 'failed', code: 'http_400' })
  assert.deepEqual(await answer(Object.assign(new Error('ECONNRESET'), { code: 'ECONNRESET' })), { status: 'retry', code: 'network' })
})

test('a redirect from a push service is never followed: the library does not, and the adapter treats it as a permanent refusal', async () => {
  const sender = push.createWebPushSender({ publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY, subject: 'mailto:operator@example.test' })
  for (const statusCode of [301, 302, 307, 308]) {
    reset(); tap.pushAnswer = { statusCode, headers: { location: 'https://169.254.169.254/latest/meta-data' } }
    assert.deepEqual(await sender.send(target, message), { status: 'failed', code: `http_${statusCode}` })
    assert.equal(tap.push.length, 1, 'one request only: the Location header is never requested')
  }
  // The real library: no redirect handling and no proxy or agent option is passed by the adapter.
  const { readFileSync } = await import('node:fs')
  const library = readFileSync(new URL('../../node_modules/web-push/src/web-push-lib.js', import.meta.url), 'utf8')
  assert.doesNotMatch(library, /redirect|[\s.]location\b/i)
  const options = tap.push[0][2]
  assert.equal('agent' in options || 'proxy' in options, false)
})

test('the adapter never calls an address outside the known push services, even if the database held one', async () => {
  reset()
  const sender = push.createWebPushSender({ publicKey: PUBLIC_KEY, privateKey: PRIVATE_KEY, subject: 'mailto:operator@example.test' })
  for (const endpoint of ['https://internal.example.test/hook', 'http://fcm.googleapis.com/x', 'https://169.254.169.254/latest/meta-data'])
    assert.deepEqual(await sender.send({ ...target, endpoint }, message), { status: 'gone' })
  assert.equal(tap.push.length, 0)
})

// ---- The scheduled job's route ---------------------------------------------------------------------------------------

const cronRequest = (header) => new NextRequest('https://tracker.example.test/api/cron/notifications', { method: 'POST', headers: header ? { authorization: header } : {} })

test('the job route fails closed: no secret configured, no header or a wrong header run nothing', async () => {
  tap.runtime = () => { tap.job.push('built'); return { store: null, sender: null } }
  tap.job = []
  await withEnv({ CRON_SECRET: undefined }, async () => assert.equal((await cron.POST(cronRequest('Bearer anything'))).status, 401))
  await withEnv({ CRON_SECRET: 'the-secret-for-the-test-1234567890' }, async () => {
    for (const header of [undefined, 'Bearer wrong', 'the-secret-for-the-test-1234567890', 'Bearer the-secret-for-the-test-12345678901'])
      assert.equal((await cron.POST(cronRequest(header))).status, 401, String(header))
  })
  assert.deepEqual(tap.job, [], 'the service-role client is never built before the secret is verified')
})

test('with the secret the route runs the job once and reports counts only; a crash is a generic 500', async (t) => {
  // Not in the first minutes of an hour, when the job also looks after accounts: that step has its own tests.
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2027-07-09T10:32:00Z') })
  const calls = []
  tap.runtime = () => ({
    sender: null,
    store: { async startRun() { calls.push('start'); return 'run-1' }, async readEvents() { return [] }, async reminderCandidates() { return [] }, async reviewCandidates() { return [] }, async festivalCandidates() { return [] }, async presaleCandidates() { return [] }, async bucketListCandidates() { return [] }, async newShows() { return [] }, async scheduledReminders() { return [] }, async unplanned() { return [] },
      async finishRun(id, status, summary) { calls.push(['finish', status, Object.values(summary).every((v) => typeof v === 'number')]) }, async maintenance() { return {} } },
  })
  await withEnv({ CRON_SECRET: 'the-secret-for-the-test-1234567890' }, async () => {
    const response = await cron.POST(cronRequest('Bearer the-secret-for-the-test-1234567890'))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.json()
    assert.equal(body.status, 'succeeded')
    assert.deepEqual(calls, ['start', ['finish', 'succeeded', true]])
    tap.runtime = () => { throw new Error('the admin client is not configured: secret detail') }
    const failed = await cron.GET(cronRequest('Bearer the-secret-for-the-test-1234567890'))
    assert.deepEqual([failed.status, await failed.json()], [500, { status: 'error' }])
  })
})

// ---- Devices ---------------------------------------------------------------------------------------------------------

test('listing devices says whether push is available and shows each device without its address or keys', async () => {
  reset()
  tap.answer = () => ({ data: [{ id: 'd1', label: 'Chrome on Windows', endpoint_digest: 'f'.repeat(64), created_at: '2027-07-09T00:00:00Z', last_success_at: null }], error: null })
  const response = await withEnv(configured, () => devices.GET())
  const body = await response.json()
  assert.deepEqual([body.configured, body.publicKey, body.devices.length], [true, PUBLIC_KEY, 1])
  assert.equal(JSON.stringify(body).includes('endpoint"'), false)
  const [call] = tap.calls
  assert.equal(call.ops.find(([op]) => op === 'select')[1], 'id, label, endpoint_digest, created_at, last_success_at')
  const off = await withEnv({ ...configured, VAPID_PRIVATE_KEY: undefined }, async () => (await devices.GET()).json())
  assert.deepEqual([off.configured, off.publicKey], [false, null])
  tap.user = null
  assert.equal((await devices.GET()).status, 401)
})

test('registering a device validates the address and keys, needs push to be configured, and writes through the member\'s own function', async () => {
  reset()
  await withEnv(configured, async () => {
    for (const body of [{}, { endpoint: 'https://example.test/x', keys: KEYS }, { endpoint: ENDPOINT, keys: { p256dh: 'x', auth: KEYS.auth } }, { endpoint: ENDPOINT, keys: KEYS, extra: 1 }, { endpoint: 'http://fcm.googleapis.com/x', keys: KEYS }])
      assert.equal((await devices.POST(json(body))).status, 400, JSON.stringify(body).slice(0, 60))
    assert.equal(tap.calls.length, 0)

    tap.answer = () => ({ data: 'device-1', error: null })
    const created = await devices.POST(json({ endpoint: ENDPOINT, keys: KEYS, label: ' Chrome on Windows ' }))
    assert.deepEqual([created.status, await created.json()], [201, { id: 'device-1' }])
    assert.deepEqual(tap.calls[0], { rpc: 'register_push_subscription', args: { p_endpoint: ENDPOINT, p_p256dh: KEYS.p256dh, p_auth: KEYS.auth, p_label: 'Chrome on Windows' } })

    tap.answer = () => ({ data: null, error: { code: '22023', hint: 'notifications', message: 'You can turn notifications on for up to 10 devices. Remove one first.' } })
    const full = await devices.POST(json({ endpoint: ENDPOINT, keys: KEYS }))
    assert.deepEqual([full.status, (await full.json()).error], [409, 'You can turn notifications on for up to 10 devices. Remove one first.'])
    tap.answer = () => ({ data: null, error: { code: 'XX000', message: 'internal detail' } })
    const broken = await devices.POST(json({ endpoint: ENDPOINT, keys: KEYS }))
    assert.deepEqual([broken.status, JSON.stringify(await broken.json()).includes('internal')], [503, false])
  })
  await withEnv({ VAPID_PUBLIC_KEY: undefined, VAPID_PRIVATE_KEY: undefined, VAPID_SUBJECT: undefined }, async () => assert.equal((await devices.POST(json({ endpoint: ENDPOINT, keys: KEYS }))).status, 409))
  tap.user = null
  assert.equal((await devices.POST(json({}))).status, 401)
})

test('removing a device names it by id or by the digest of its address, and nothing else', async () => {
  reset()
  tap.answer = () => ({ data: [{ id: 'd1' }], error: null })
  for (const body of [{}, { id: 'not-a-uuid' }, { digest: 'xyz' }, { id: NOTE, digest: 'f'.repeat(64) }, { endpoint: ENDPOINT }])
    assert.equal((await devices.DELETE(json(body, 'DELETE'))).status, 400, JSON.stringify(body).slice(0, 50))
  const byId = await devices.DELETE(json({ id: NOTE }, 'DELETE'))
  assert.deepEqual([byId.status, await byId.json()], [200, { removed: 1 }])
  assert.deepEqual(tap.calls[0].ops.find(([op]) => op === 'eq'), ['eq', 'id', NOTE])
  await devices.DELETE(json({ digest: 'f'.repeat(64) }, 'DELETE'))
  assert.deepEqual(tap.calls[1].ops.find(([op]) => op === 'eq'), ['eq', 'endpoint_digest', 'f'.repeat(64)])
})

test('the member\'s own test is refused without an active member, without push configured, and reports no devices and rate limits plainly', async () => {
  reset()
  tap.user = null
  assert.equal((await selfTestRoute.POST()).status, 401)
  tap.user = { id: USER }
  tap.runtime = () => ({ store: null, sender: null })
  assert.equal((await selfTestRoute.POST()).status, 409)
  const noDevices = { async insertNotifications() { return 1 }, async ownDevices() { return [] }, async members() { return new Map() }, async removeDevices() {} }
  tap.runtime = () => ({ store: noDevices, sender: { send: async () => ({ status: 'sent' }) } })
  assert.equal((await selfTestRoute.POST()).status, 409)
  tap.runtime = () => ({ store: { ...noDevices, insertNotifications: async () => 0 }, sender: { send: async () => ({ status: 'sent' }) } })
  assert.equal((await selfTestRoute.POST()).status, 429)
})

// ---- The Center's list and marks -------------------------------------------------------------------------------------

const get = (query = '') => feed.GET(new NextRequest(`https://tracker.example.test/api/notifications${query}`))
const patch = (body) => feed.PATCH(json(body, 'PATCH'))
const row = (over = {}) => ({ id: NOTE, category: 'show_changes', kind: 'show.changed', title: 'Fixture Fest moved', body: 'Starts later.', url: '/shows/1', reason: 'You are going to this show.', visible_at: '2027-07-09T10:00:00Z', read_at: null, dismissed_at: null, ...over })

test('the list is the member\'s own page, newest first, with the unread count and a cursor, and refuses unknown filters', async () => {
  reset()
  tap.answer = (call) => (call.ops.some(([op, , opts]) => op === 'select' && opts?.head) ? { count: 4, data: null, error: null } : { data: [row({ id: 'a' }), row({ id: 'b' }), row({ id: 'c' })], error: null })
  const response = await get('?limit=2&filter=unread&category=show_changes')
  const body = await response.json()
  assert.deepEqual([response.status, body.items.length, body.unread, body.nextBefore], [200, 2, 4, '2027-07-09T10:00:00Z'])
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.equal(body.items[0].read, false)
  const list = tap.calls.find((call) => call.ops.some(([op]) => op === 'limit'))
  assert.deepEqual(list.ops.find(([op]) => op === 'limit'), ['limit', 3])
  assert.ok(list.ops.some(([op, column]) => op === 'is' && column === 'read_at'))
  for (const bad of ['?filter=everything', '?category=marketing', '?limit=500', '?before=yesterday', '?extra=1']) assert.equal((await get(bad)).status, 400, bad)
  tap.user = null
  assert.equal((await get()).status, 401)
})

test('marking is limited to the member\'s own notifications, to named ids or "all", and to the actions that make sense', async () => {
  reset()
  tap.answer = (call) => (call.ops.some(([op, , opts]) => op === 'select' && opts?.head) ? { count: 1, data: null, error: null } : { data: [{ id: NOTE }], error: null })
  for (const body of [{}, { action: 'read' }, { action: 'erase', ids: [NOTE] }, { action: 'read', ids: ['nope'] }, { action: 'read', ids: [NOTE], all: true }, { action: 'unread', all: true }, { action: 'read', ids: [] }, { action: 'read', all: false }])
    assert.equal((await patch(body)).status, 400, JSON.stringify(body))
  const read = await patch({ action: 'read', ids: [NOTE] })
  const readBody = await read.json()
  assert.deepEqual([read.status, readBody.updated, readBody.unread, readBody.ids], [200, 1, 1, [NOTE]])
  assert.ok(!Number.isNaN(Date.parse(readBody.at)), 'the change answers with the instant it stamped, which Undo names')
  const update = tap.calls.find((call) => call.table === 'notifications' && call.ops.some(([op]) => op === 'update'))
  assert.equal(update.ops.find(([op]) => op === 'update')[1].dismissed_at, undefined)
  assert.ok(update.ops.some(([op, column]) => op === 'in' && column === 'id'))
  await patch({ action: 'dismiss', all: true })
  const dismiss = tap.calls.filter((call) => call.ops.some(([op]) => op === 'update')).at(-1).ops.find(([op]) => op === 'update')[1]
  assert.ok(dismiss.dismissed_at && dismiss.read_at, 'dismissing also marks it seen, so a waiting push is cancelled')
  const restore = await patch({ action: 'restore', ids: [NOTE] })
  assert.equal(restore.status, 200)
  tap.user = null
  assert.equal((await patch({ action: 'read', ids: [NOTE] })).status, 401)
})

test('Undo is a guarded change: it names the stamp and rows of what it undoes, and cannot clear anything else', async () => {
  reset()
  tap.answer = (call) => (call.ops.some(([op, , opts]) => op === 'select' && opts?.head) ? { count: 2, data: null, error: null } : { data: [{ id: NOTE }], error: null })
  const AT = '2027-07-09T10:00:00.123Z'
  const updates = () => tap.calls.filter((call) => call.ops.some(([op]) => op === 'update'))
  // The guards only go with the changes they undo, and "all" needs its guard (an unguarded "unread all" would clear every read mark).
  for (const body of [
    { action: 'read', ids: [NOTE], if_read_at: AT }, { action: 'dismiss', ids: [NOTE], if_dismissed_at: AT }, { action: 'unread', ids: [NOTE], if_dismissed_at: AT },
    { action: 'unread', ids: [NOTE], unread: true }, { action: 'restore', ids: [NOTE], unread: true }, { action: 'unread', all: true }, { action: 'restore', all: true },
    { action: 'unread', ids: [NOTE], if_read_at: 'yesterday' }, { action: 'restore', all: true, unread: true, if_dismissed_at: AT },
  ]) assert.equal((await patch(body)).status, 400, JSON.stringify(body))
  assert.equal(updates().length, 0, 'a refused request changes nothing')

  // Undo of "mark read": only rows still carrying that stamp, by id or (for Mark all read) as a batch without a list.
  assert.equal((await patch({ action: 'unread', ids: [NOTE], if_read_at: AT })).status, 200)
  assert.deepEqual(updates().at(-1).ops.filter(([op]) => op === 'eq'), [['eq', 'read_at', AT]])
  assert.equal((await patch({ action: 'unread', all: true, if_read_at: AT })).status, 200)
  const batch = updates().at(-1)
  assert.deepEqual([batch.ops.some(([op]) => op === 'in'), batch.ops.find(([op]) => op === 'eq')], [false, ['eq', 'read_at', AT]])
  assert.deepEqual(batch.ops.find(([op]) => op === 'update')[1], { read_at: null })

  // Undo of "dismiss": back into the list; a notification that was unread also loses the read mark the dismissal set, a read one keeps it.
  await patch({ action: 'restore', ids: [NOTE], if_dismissed_at: AT })
  assert.deepEqual(updates().at(-1).ops.find(([op]) => op === 'update')[1], { dismissed_at: null })
  await patch({ action: 'restore', ids: [NOTE], if_dismissed_at: AT, if_read_at: AT, unread: true })
  const restored = updates().at(-1)
  assert.deepEqual(restored.ops.find(([op]) => op === 'update')[1], { dismissed_at: null, read_at: null })
  assert.deepEqual(restored.ops.filter(([op]) => op === 'eq'), [['eq', 'read_at', AT], ['eq', 'dismissed_at', AT]])
})

test('saving choices goes through the member\'s own function and reports a refusal as a plain message', async () => {
  reset()
  const settings = { quietEnabled: true, quietStart: '22:00', quietEnd: '08:00', timezone: 'America/Chicago', reminderLead: 'morning_of', lockScreenDetails: false }
  tap.answer = (call) => (call.rpc ? { data: null, error: null } : call.table === 'notification_preferences' ? { data: [{ category: 'show_changes', in_app: true, push: false }], error: null } : { data: null, error: null })
  const saved = await preferences.PUT(json({ categories: [{ id: 'show_changes', inApp: true, push: false }], settings }, 'PUT'))
  assert.equal(saved.status, 200)
  assert.deepEqual(tap.calls[0], { rpc: 'save_my_notification_settings', args: {
    p_categories: [{ category: 'show_changes', in_app: true, push: false }],
    p_settings: { quiet_enabled: true, quiet_start: '22:00', quiet_end: '08:00', timezone: 'America/Chicago', reminder_lead: 'morning_of', lock_screen_details: false },
  } })
  const body = await saved.json()
  assert.equal(body.categories.find((c) => c.id === 'show_changes').push, false)
  assert.equal(body.categories.some((c) => c.id === 'bucket_list'), true, 'the bucket list category is offered (WS-G)')
  assert.equal(body.settings.lockScreenDetails, true, 'unread settings row falls back to the default in the answer')
  for (const bad of [{}, { settings: { ...settings, quietEnd: '22:00' } }, { categories: [{ id: 'nonsense', inApp: true, push: true }] }])
    assert.equal((await preferences.PUT(json(bad, 'PUT'))).status, 400)
})
