// Operational alerts to the administrator (lib/admin-alerts): the list of categories, what becomes of a report, what Pushover is sent and how its answers
// are read, the keys, and the two routes. Pushover is a local double, the database a stand-in with the answers of MIG-190 (tests/db/features/admin-alerts-database.mjs
// covers the real one). No key here is real and nothing leaves the machine.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { z } from 'zod'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const TOKEN = 'FixtureTokenFixtureTokenFixtur', RECIPIENT = 'FixtureRecipientFixtureRecipie'
const web = globalThis.alertsTest = { demo: false, admin: { ok: true }, calls: [], server: [], answer: () => ({ data: null, error: null }) }
const rpc = (log) => `(name, args) => {
  const call = { name, args }; globalThis.alertsTest.${log}.push(call)
  const answer = Promise.resolve().then(() => globalThis.alertsTest.answer(call))
  return Object.assign(answer, { abortSignal: () => answer })
}`
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      'server-only': 'export {}',
      '@/lib/supabase/project-guard': 'export const isDemoMode = () => globalThis.alertsTest.demo; export const assertV2SupabaseEnv = () => {}',
      '@/lib/supabase/admin': `export const createSupabaseAdminClient = () => ({ rpc: ${rpc('server')} })`,
      '@/lib/admin-session.server': `export const adminReply = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
        export const adminSession = async () => { const { admin } = globalThis.alertsTest; return admin.ok ? { ok: true, userId: 'x', supabase: { rpc: ${rpc('calls')} } } : { ok: false, response: adminReply({ error: 'no' }, admin.status) } }`,
    }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { ADMIN_ALERTS } = await import('../../lib/admin-alerts/categories.ts')
const { defineAlert } = await import('../../lib/admin-alerts/define.ts')
const { createAdminAlerts, storedRule } = await import('../../lib/admin-alerts/alerts.ts')
const { alertMessage, lasting, MESSAGE_LIMITS, TITLE_PREFIX } = await import('../../lib/admin-alerts/message.ts')
const { readPushover } = await import('../../lib/admin-alerts/config.server.ts')
const { createPushoverSender } = await import('../../lib/admin-alerts/pushover.server.ts')
const { alertSettings } = await import('../../lib/admin-alerts/settings.ts')
const product = await import('../../lib/admin-alerts/index.server.ts')
const route = await import('../../app/api/admin/monitoring/route.ts')
const testRoute = await import('../../app/api/admin/monitoring/test/route.ts')

const realFetch = globalThis.fetch, realError = console.error
let logged, alive
beforeEach(() => {
  logged = []; console.error = (...line) => { logged.push(JSON.stringify(line)) }
  Object.assign(web, { demo: false, admin: { ok: true }, calls: [], server: [], answer: () => ({ data: null, error: null }) })
  alive = setInterval(() => {}, 1000)
})
afterEach(() => {
  globalThis.fetch = realFetch; console.error = realError; clearInterval(alive)
  for (const name of ['PUSHOVER_APP_TOKEN', 'PUSHOVER_USER_KEY', 'VERCEL_ENV', 'VERCEL_PROJECT_PRODUCTION_URL']) delete process.env[name]
  for (const line of logged) assert.ok(!line.includes(TOKEN) && !line.includes(RECIPIENT), 'no key in the log')
})
const setUp = (environment = 'production') => Object.assign(process.env, { PUSHOVER_APP_TOKEN: TOKEN, PUSHOVER_USER_KEY: RECIPIENT, VERCEL_ENV: environment, VERCEL_PROJECT_PRODUCTION_URL: 'tracker.example.org' })

// ---- The list ---------------------------------------------------------------------------------------------------------------

/** The facts of a category, one of each value a schema allows; fails on anything that could hold free text. */
function sampleFacts(schema, category) {
  assert.ok(schema instanceof z.ZodObject, `${category}: facts are an object`)
  assert.equal(schema.safeParse({ ...Object.fromEntries(Object.keys(schema.shape).map((key) => [key, undefined])), note: 'x' }).success, false, `${category}: nothing beside its facts`)
  const values = Object.entries(schema.shape).map(([key, field]) => {
    const inner = field instanceof z.ZodOptional ? field.unwrap() : field
    if (inner instanceof z.ZodEnum) return inner.options.map((value) => [key, value])
    assert.ok(inner instanceof z.ZodNumber, `${category}.${key} is a number or a word from a list, never free text`)
    return [[key, 1], [key, 100]]
  })
  return values.reduce((all, options) => all.flatMap((facts) => options.map(([key, value]) => ({ ...facts, [key]: value }))), [{}])
}

// The owner's decision of 2026-12-29. Another category that starts on needs a decision of its own, here and in the list.
const START_ON = ['correction_requests', 'scheduled_jobs', 'integrations', 'administrator_access', 'operations']

test('a category starts on only by the decision named here, takes only fixed words and numbers, and says something that fits and leads into Administration', () => {
  for (const [category, definition] of Object.entries(ADMIN_ALERTS)) {
    assert.match(category, /^[a-z][a-z_]{1,39}$/)
    assert.deepEqual(definition.onByDefault, START_ON.includes(category) ? { decision: 'owner 2026-12-29' } : false, `${category}: starts on without the owner's decision, or against it`)
    assert.ok(definition.label && definition.description)
    const rule = storedRule(definition.rule)
    assert.ok(rule.cooldown >= 5 && rule.forget >= 60 && rule.reports >= 1 && (rule.remind === null || rule.remind >= 60), `${category}: the database accepts its rule`)
    for (const subject of Object.keys(definition.subjects)) {
      assert.match(subject, /^[a-z][a-z0-9_-]{0,39}$/)
      for (const facts of sampleFacts(definition.facts, category)) for (const [stage, reports] of [['alert', 1], ['reminder', 12], ['recovery', 4]]) {
        const message = alertMessage(definition, { stage, subject, reports, minutes: 95, facts }, 'https://tracker.example.org')
        assert.ok(message.title.length > 5 && message.title.length <= MESSAGE_LIMITS.title && message.message.length > 5 && message.message.length <= MESSAGE_LIMITS.message, category)
        assert.ok(message.title.startsWith('Show Tracker · '), `${category}: the phone also hears about other things`)
        assert.doesNotMatch(message.title + message.message, /undefined|null|NaN|\[object/, category)
        assert.match(message.link.url, /^https:\/\/tracker\.example\.org\/profile\/settings\/admin/, category)
      }
    }
  }
})

// Turned active with the code that reports it (tests/administration/alert-connections.test.mjs). The other two wait for the owner's decision.
const CONNECTED = ['correction_requests', 'scheduled_jobs', 'integrations', 'administrator_access', 'operations']

test('nothing in the list is about Pushover itself, and only what is reported is active', () => {
  for (const [category, { subjects, status }] of Object.entries(ADMIN_ALERTS)) {
    assert.ok(!/pushover/i.test(category + Object.keys(subjects)), category)
    assert.equal(status, CONNECTED.includes(category) ? 'active' : 'reserved', category)
  }
})

test('the sending side does not know the reporting side, so a failure to send cannot become an alert', () => {
  const folder = new URL('../../lib/admin-alerts/', import.meta.url)
  const users = readdirSync(folder).filter((name) => name.endsWith('.ts') && /admin-alerts\/index\.server/.test(readFileSync(new URL(name, folder), 'utf8')))
  // What the answers of outside services say is told from beside the engine. Pushover's own requests are not among them: the guarded request tells nobody.
  assert.deepEqual(users, ['services.server.ts'])
  for (const file of ['../integrations/request.server.ts', 'pushover.server.ts', '../monitoring/heartbeat.server.ts']) assert.doesNotMatch(readFileSync(new URL(file, folder), 'utf8'), /services\.server/, file)
  assert.doesNotMatch(readFileSync(new URL('pushover.server.ts', folder), 'utf8') + readFileSync(new URL('supabase-store.server.ts', folder), 'utf8'), /createAdminAlerts|reportAdminAlert/)
})

// ---- What becomes of a report -------------------------------------------------------------------------------------------------

// The example of lib/admin-alerts/README.md, and a failure beside it.
const example = {
  show_imports: defineAlert({
    label: 'Imports', description: 'An import of shows stops halfway.', status: 'active', onByDefault: false, severity: 'warning',
    rule: { kind: 'news', cooldownMinutes: 60, forgetAfterHours: 24 }, subjects: { shows: 'Import of shows' }, facts: z.strictObject({ saved: z.number().int().min(0) }),
    path: '/profile/settings/admin/bulk-importer',
    words: ({ count, facts }) => ({ title: count === 1 ? 'An import stopped' : `${count} imports stopped`, message: `The last one had saved ${facts.saved} shows.` }),
  }),
  jobs: defineAlert({
    label: 'Jobs', description: 'A job fails.', status: 'active', onByDefault: { decision: 'DEC-0' }, severity: 'critical',
    rule: { kind: 'failure', after: { reports: 3, orMinutes: 60 }, cooldownMinutes: 60, remindAfterHours: 24, tellRecovery: true, forgetAfterHours: 72 },
    subjects: { nightly: 'Nightly job' }, facts: z.strictObject({}), path: '/profile/settings/admin', words: ({ subject }) => ({ title: `${subject} is failing`, message: 'It fails.' }),
  }),
  later: defineAlert({
    label: 'Later', description: 'Nothing yet.', status: 'reserved', onByDefault: false, severity: 'info', rule: { kind: 'news', cooldownMinutes: 5, forgetAfterHours: 1 }, subjects: { x: 'X' },
    facts: z.strictObject({}), path: '/profile/settings/admin', words: () => ({ title: 'X', message: 'X' }),
  }),
}
const send = (over = {}) => ({ status: 'send', delivery: 7, category: 'show_imports', subject: 'shows', stage: 'alert', reports: 1, minutes: 0, facts: { saved: 4 }, ...over })
function engine({ claims = [], waiting = [], sender = async () => ({ status: 'sent', request: 'r' }), finish = async () => {}, off } = {}) {
  const seen = { reports: [], claims: [], messages: [], finished: [], channel: 0 }
  const next = (list) => { const one = list.length ? list.shift() : { status: 'nothing' }; if (one instanceof Error) throw one; return one }
  const alerts = createAdminAlerts({ registry: example, channel: () => {
    seen.channel += 1
    if (off) return { off }
    return {
      origin: 'https://tracker.example.org', sender: async (message) => { seen.messages.push(message); return sender(message) },
      store: {
        report: async (input) => { seen.reports.push(input); return next(claims) }, claim: async (...args) => { seen.claims.push(args); return next(waiting) },
        finish: async (...args) => { seen.finished.push(args); return finish() },
      },
    }
  } })
  return { alerts, seen }
}
const imported = { category: 'show_imports', subject: 'shows', facts: { saved: 4 }, event: 'import-1' }

test('a report that is due is sent with its words and its link, and the attempt is closed with what Pushover said', async () => {
  const { alerts, seen } = engine({ claims: [send()] })
  assert.deepEqual(await alerts.report(imported), { status: 'delivered' })
  assert.deepEqual(seen.reports, [{ category: 'show_imports', subject: 'shows', kind: 'news', event: 'import-1', facts: { saved: 4 }, onByDefault: false,
    rule: { reports: 1, minutes: null, cooldown: 60, remind: null, forget: 1440, recovery: false } }])
  assert.deepEqual(seen.messages, [{ title: `${TITLE_PREFIX}An import stopped`, message: 'The last one had saved 4 shows.', severity: 'warning', link: { url: 'https://tracker.example.org/profile/settings/admin/bulk-importer', title: 'Open Administration' } }])
  assert.deepEqual(seen.finished, [[7, { status: 'sent', request: 'r' }]])
  assert.deepEqual(seen.claims, [[['show_imports', 'jobs'], ['jobs']]], 'then what else is waiting, for active categories only')
})

test('delivered, failed, disabled and quiet are different answers', async () => {
  const outcome = async (options) => (await engine(options).alerts.report(imported))
  assert.deepEqual(await outcome({ claims: [{ status: 'held', reason: 'cooldown' }] }), { status: 'quiet', reason: 'cooldown' })
  assert.deepEqual(await outcome({ claims: [{ status: 'known' }] }), { status: 'quiet', reason: 'known' })
  assert.deepEqual(await outcome({ claims: [{ status: 'off', reason: 'category' }] }), { status: 'disabled', reason: 'category' })
  for (const off of ['demo', 'not_configured', 'unusable', 'tests_only']) {
    const { alerts, seen } = engine({ off })
    assert.deepEqual(await alerts.report(imported), { status: 'disabled', reason: off })
    assert.deepEqual([seen.reports, seen.messages, await alerts.sendHeld()], [[], [], { sent: 0, failed: 0 }], 'nothing is recorded or sent')
  }
  assert.deepEqual(await outcome({ claims: [send()], sender: async () => ({ status: 'failed', failure: 'rejected' }) }), { status: 'failed', failure: 'rejected' })
  const reserved = engine()
  assert.deepEqual(await reserved.alerts.report({ category: 'later', subject: 'x', facts: {}, event: 'e' }), { status: 'disabled', reason: 'reserved' })
  assert.equal(reserved.seen.channel, 0, 'a reserved category does not even ask for the keys')
})

test('nothing that breaks reaches the caller: the database, the sender, the record of the outcome, the words, the keys', async () => {
  const boom = () => { throw Object.assign(new Error('secret detail'), { code: '57014' }) }
  assert.deepEqual(await engine({ claims: [Object.assign(new Error('x'), { code: 'PGRST202' })] }).alerts.report(imported), { status: 'failed', failure: 'store' })
  assert.deepEqual(await engine({ claims: [send()], sender: boom }).alerts.report(imported), { status: 'failed', failure: 'unavailable' })
  assert.deepEqual(await engine({ claims: [send()], finish: boom }).alerts.report(imported), { status: 'delivered' })
  const odd = engine({ claims: [send({ facts: { saved: 'four' } })] })
  assert.deepEqual(await odd.alerts.report(imported), { status: 'failed', failure: 'not_understood' })
  assert.deepEqual([odd.seen.messages, odd.seen.finished], [[], [[7, { status: 'failed', failure: 'not_understood' }]]], 'a stored report that no longer fits is closed, never sent')
  const broken = createAdminAlerts({ registry: example, channel: boom })
  assert.deepEqual([await broken.report(imported), await broken.over({ category: 'jobs', subject: 'nightly' }), await broken.sendHeld()],
    [{ status: 'failed', failure: 'store' }, { status: 'failed', failure: 'store' }, { sent: 0, failed: 1 }])
  assert.ok(logged.length > 0 && logged.every((line) => !line.includes('secret detail')), 'the log has the code, not the text')
})

test('a report that does not fit its category is a mistake in the code: refused before anything is asked', async () => {
  const { alerts, seen } = engine()
  for (const bad of [{ ...imported, category: 'pushover' }, { ...imported, category: 'toString' }, { ...imported, subject: 'constructor' }, { ...imported, facts: { saved: 4, email: 'mia@example.test' } }, { ...imported, facts: { saved: 'mia@example.test' } },
    { ...imported, event: undefined }, { ...imported, event: 'mia@example.test' }, { category: 'jobs', subject: 'nightly', facts: {}, event: 'e' }]) assert.deepEqual(await alerts.report(bad), { status: 'invalid' }, JSON.stringify(bad))
  assert.deepEqual(await alerts.over({ category: 'show_imports', subject: 'shows' }), { status: 'invalid' }, 'news has no end')
  assert.equal(seen.channel, 0)
  assert.ok(logged.every((line) => !line.includes('mia@')))
})

test('a failure, its reminder and its end read differently, and the end is only information', async () => {
  const failing = (over) => engine({ claims: [send({ category: 'jobs', subject: 'nightly', facts: {}, minutes: 190, ...over })] })
  for (const [stage, title, severity] of [['alert', 'Nightly job is failing', 'critical'], ['reminder', 'Still: Nightly job is failing', 'critical'], ['recovery', 'Nightly job: working again', 'info']]) {
    const { alerts, seen } = failing({ stage })
    await (stage === 'recovery' ? alerts.over({ category: 'jobs', subject: 'nightly' }) : alerts.report({ category: 'jobs', subject: 'nightly', facts: {} }))
    assert.deepEqual([seen.messages[0].title, seen.messages[0].severity, seen.reports[0].kind], [`Show Tracker · ${title}`, severity, stage === 'recovery' ? 'over' : 'failing'])
    if (stage === 'recovery') assert.equal(seen.messages[0].message, 'The problem lasted about 3 hours.')
  }
  const urgency = (rule, stage) => alertMessage({ ...example.jobs, severity: 'warning', rule: { ...example.jobs.rule, ...rule } }, { stage, subject: 'nightly', reports: 4, minutes: 1500, facts: {} }, null).severity
  assert.deepEqual(['alert', 'reminder', 'recovery'].map((stage) => [urgency({ escalate: true }, stage), urgency({}, stage)]), [['warning', 'warning'], ['critical', 'warning'], ['info', 'info']], 'only a reminder escalates, and only where the category says so')
  assert.deepEqual([0, 7, 61, 60 * 30, 60 * 72].map(lasting), ['a few minutes', 'about 5 minutes', 'about 1 hour', 'about 30 hours', 'about 3 days'])
})

test('what was held back goes one after the other, stops at the first that fails, and never more than five at once', async () => {
  const many = engine({ waiting: Array.from({ length: 9 }, () => send()) })
  assert.deepEqual([await many.alerts.sendHeld(), many.seen.messages.length], [{ sent: 5, failed: 0 }, 5])
  let count = 0
  const stops = engine({ waiting: Array.from({ length: 9 }, () => send()), sender: async () => (++count === 2 ? { status: 'unknown', failure: 'timeout' } : { status: 'sent', request: null }) })
  assert.deepEqual([await stops.alerts.sendHeld(), stops.seen.messages.length], [{ sent: 1, failed: 1 }, 2])
  const failed = engine({ claims: [send()], waiting: [send()], sender: async () => ({ status: 'failed', failure: 'unavailable' }) })
  await failed.alerts.report(imported)
  assert.equal(failed.seen.messages.length, 1, 'after a failure nothing else is tried')
})

// ---- Pushover -------------------------------------------------------------------------------------------------------------------

const message = { title: 'T', message: 'M', severity: 'warning', link: { url: 'https://tracker.example.org/profile/settings/admin', title: 'Open Administration' } }
const sending = (answer) => {
  const requests = []
  return { requests, sender: createPushoverSender({ token: TOKEN, recipient: RECIPIENT }, { fetch: async (url, init) => { requests.push({ url, init, body: JSON.parse(init.body) }); return answer(url, init) } }) }
}
const accepted = () => Response.json({ status: 1, request: '647d2300-702c-4b38-8b2f-d56326ae460b' })

test('one POST to Pushover, the keys in its body and never in the address, no redirect followed, and no emergency priority', async () => {
  const { requests, sender } = sending(accepted)
  assert.deepEqual(await sender(message), { status: 'sent', request: '647d2300-702c-4b38-8b2f-d56326ae460b' })
  const [{ url, init, body }] = requests
  assert.equal(url, 'https://api.pushover.net/1/messages.json')
  assert.deepEqual([init.method, init.redirect, init.cache, init.signal instanceof AbortSignal], ['POST', 'error', 'no-store', true])
  assert.deepEqual(body, { token: TOKEN, user: RECIPIENT, title: 'T', message: 'M', priority: 0, url: message.link.url, url_title: 'Open Administration' })
  for (const [severity, priority] of [['info', -1], ['critical', 1]]) {
    await sender({ ...message, severity, link: null })
    assert.deepEqual(requests.at(-1).body, { token: TOKEN, user: RECIPIENT, title: 'T', message: 'M', priority })
  }
})

test('each answer has its own outcome: refused, used up, away, or perhaps arrived; nothing is repeated', async () => {
  const cases = [
    [() => Response.json({ status: 0, errors: ['application token is invalid'], token: 'invalid' }, { status: 400 }), { status: 'failed', failure: 'rejected' }],
    [() => new Response('x', { status: 404 }), { status: 'failed', failure: 'rejected' }],
    [() => new Response('x', { status: 429 }), { status: 'failed', failure: 'quota' }],
    [() => new Response('x', { status: 503 }), { status: 'failed', failure: 'unavailable' }],
    [() => { throw new TypeError(`fetch failed ${TOKEN}`) }, { status: 'unknown', failure: 'unavailable' }],
    [() => { throw new DOMException('x', 'TimeoutError') }, { status: 'unknown', failure: 'unavailable' }],
    [() => new Response('<html>'), { status: 'unknown', failure: 'bad_response' }],
    [() => Response.json({ status: 0 }), { status: 'unknown', failure: 'bad_response' }],
    [() => Response.json({ status: 1, request: 'not <b>an id' }), { status: 'sent', request: null }],
  ]
  for (const [answer, outcome] of cases) {
    const { requests, sender } = sending(answer)
    assert.deepEqual(await sender(message), outcome)
    assert.equal(requests.length, 1)
  }
  assert.ok(logged.every((line) => /Pushover request failed/.test(line) && !/application token|TimeoutError/.test(line)), logged.join('\n'))
})

test('a Pushover that never answers ends after its limit', async (t) => {
  t.mock.method(AbortSignal, 'timeout', (ms) => { assert.equal(ms, 8000); const c = new AbortController(); setTimeout(() => c.abort(new DOMException('x', 'TimeoutError')), 5); return c.signal })
  const { sender } = sending((url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))))
  assert.deepEqual(await sender(message), { status: 'unknown', failure: 'timeout' })
})

test('the keys count only together and well formed; only production sends alerts, and the demo has none', () => {
  const both = { PUSHOVER_APP_TOKEN: ` ${TOKEN} `, PUSHOVER_USER_KEY: RECIPIENT }
  const setup = (env) => readPushover(env).setup
  assert.deepEqual(readPushover({ ...both, VERCEL_ENV: 'production' }), { setup: 'ready', credentials: { token: TOKEN, recipient: RECIPIENT } })
  assert.deepEqual([setup({}), setup({ ...both, PUSHOVER_USER_KEY: '' }), setup({ ...both, PUSHOVER_APP_TOKEN: 'short' }), setup({ ...both, PUSHOVER_USER_KEY: `${RECIPIENT},${RECIPIENT}` })], ['not_configured', 'unusable', 'unusable', 'unusable'])
  for (const VERCEL_ENV of ['preview', 'development', undefined, 'Production']) assert.equal(setup({ ...both, VERCEL_ENV }), 'tests_only')
  web.demo = true
  assert.deepEqual(readPushover({ ...both, VERCEL_ENV: 'production' }), { setup: 'demo', credentials: null })
})

test('in the application a report asks neither the database nor Pushover until the keys are there, and sends nothing until the channel is on', async () => {
  globalThis.fetch = () => assert.fail('no request')
  const failing = () => product.reportAdminAlert({ category: 'scheduled_jobs', subject: 'notifications', facts: {} })
  for (const [environment, reason] of [[null, 'not_configured'], ['preview', 'tests_only']]) {
    if (environment) setUp(environment)
    assert.deepEqual([await failing(), await product.adminAlertOver({ category: 'scheduled_jobs', subject: 'notifications' })], [{ status: 'disabled', reason }, { status: 'disabled', reason }])
    assert.deepEqual(await product.sendHeldAdminAlerts(), { sent: 0, failed: 0 })
  }
  setUp()
  assert.deepEqual(await product.reportAdminAlert({ category: 'usage_limits', subject: 'uploads', facts: { percent: 90 } }), { status: 'disabled', reason: 'reserved' })
  assert.deepEqual(web.server, [])
  web.answer = () => ({ data: { status: 'off', reason: 'channel' }, error: null })
  assert.deepEqual(await failing(), { status: 'disabled', reason: 'channel' })
  assert.deepEqual(web.server.map(({ name, args }) => [name, args.p_category, args.p_default]), [['report_admin_alert', 'scheduled_jobs', true]])
})

// ---- The settings and the routes ------------------------------------------------------------------------------------------------

const stored = { switches: { pushover: true, show_imports: true, gone: true }, last_sent_at: '2026-12-29T10:00:00Z', last_day: { sent: 2, failed: 1, sending: 1 }, waiting: 3, paused_until: null, token: TOKEN,
  deliveries: [{ category: 'jobs', subject: 'nightly', stage: 'alert', status: 'failed', failure: 'quota', requested_at: '2026-12-29T10:00:00Z', finished_at: null, facts: { a: 1 } },
    { category: 'gone', subject: 'x', stage: 'alert', status: 'sent', failure: null, requested_at: '2026-12-28T10:00:00Z', finished_at: null }, { category: null, subject: null, stage: 'test', status: 'sent', requested_at: '2026-12-28T10:00:00Z' }, { stage: '?' }] }

test('the settings list the active categories by themselves, with the choice or the default, and only known fields', () => {
  const shown = alertSettings('ready', stored, example)
  assert.deepEqual(shown.categories.map(({ id, enabled, severity, tells_recovery }) => [id, enabled, severity, tells_recovery]), [['show_imports', true, 'warning', false], ['jobs', true, 'critical', true]])
  assert.deepEqual([shown.enabled, shown.waiting, shown.last_day], [true, 3, { sent: 2, failed: 1, unknown: 0 }])
  assert.deepEqual(shown.attempts.map(({ subject }) => subject), ['Jobs: Nightly job', 'An earlier category', 'Test'])
  assert.ok(!JSON.stringify(shown).includes(TOKEN) && !JSON.stringify(shown).includes('facts'))
  const empty = alertSettings('not_configured', null)
  assert.deepEqual([empty.enabled, empty.categories.map(({ id, enabled }) => [id, enabled]), empty.attempts], [false, CONNECTED.map((id) => [id, true]), []], 'reserved ones are not offered')
})

const patch = (body) => route.PATCH(new Request('http://localhost/api/admin/monitoring', { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body) }))

test('the routes answer full administrators only, on their own session, and never with a key', async () => {
  setUp()
  web.answer = ({ name }) => ({ data: name === 'admin_alert_status' ? stored : null, error: null })
  const answer = await route.GET(), body = await answer.text()
  assert.equal(answer.status, 200)
  assert.equal(answer.headers.get('cache-control'), 'private, no-store')
  assert.deepEqual([JSON.parse(body).alerts.setup, JSON.parse(body).heartbeats, JSON.parse(body).health_checks], ['ready', false, false])
  assert.ok(!body.includes(TOKEN) && !body.includes(RECIPIENT))
  assert.deepEqual([web.calls.map(({ name }) => name), web.server], [['admin_alert_status'], []])
  web.calls = []
  for (const status of [401, 403, 503]) {
    web.admin = { ok: false, status }
    for (const call of [() => route.GET(), () => patch({ enabled: true }), () => testRoute.POST()]) assert.equal((await call()).status, status)
  }
  assert.deepEqual(web.calls, [])
  web.admin = { ok: true }
  web.answer = () => ({ data: null, error: { code: '42501', message: 'private detail' } })
  for (const call of [() => route.GET(), () => patch({ enabled: false }), () => testRoute.POST()]) assert.equal((await call()).status, 403, 'the database has the last word')
})

test('a switch takes on or off for the channel or a known kind of alert, and the channel cannot go on without its keys', async () => {
  web.answer = ({ name }) => ({ data: name === 'admin_alert_status' ? {} : null, error: null })
  assert.equal((await patch({ enabled: true })).status, 409)
  assert.equal((await patch({ enabled: false })).status, 200, 'off is always possible')
  setUp()
  assert.equal((await patch({ enabled: true })).status, 200)
  for (const bad of ['', '{', {}, { enabled: 'yes' }, { enabled: true, category: 'nope' }, { enabled: true, category: 'pushover' }, { enabled: true, category: 'usage_limits' }, { enabled: true, token: TOKEN }]) assert.equal((await patch(bad)).status, 400, JSON.stringify(bad))
  assert.equal((await patch({ enabled: false, category: 'scheduled_jobs' })).status, 200)
  assert.deepEqual(web.calls.filter(({ name }) => name === 'set_admin_alert_switch').map(({ args }) => args), [{ p_name: 'pushover', p_enabled: false }, { p_name: 'pushover', p_enabled: true }, { p_name: 'scheduled_jobs', p_enabled: false }])
})

test('the test goes to the one recipient with fixed words, once it was claimed, also from a Preview, and its failure is told in words', async () => {
  setUp('preview')
  const sent = []
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body)); return accepted() }
  web.answer = ({ name }) => ({ data: name === 'claim_admin_alert_test' ? { status: 'send', delivery: 3 } : true, error: null })
  assert.deepEqual(await (await testRoute.POST()).json(), { status: 'sent' })
  assert.deepEqual([sent.length, sent[0].user, sent[0].title, sent[0].message, 'url' in sent[0]], [1, RECIPIENT, 'Show Tracker · Test', 'Alerts to this device work. Sent from the preview deployment.', false])
  assert.deepEqual(web.server, [{ name: 'finish_admin_alert', args: { p_delivery: 3, p_status: 'sent', p_failure: null, p_request: '647d2300-702c-4b38-8b2f-d56326ae460b' } }])
  globalThis.fetch = async () => Response.json({ status: 0 }, { status: 400 })
  const refused = await testRoute.POST()
  assert.deepEqual([refused.status, (await refused.json()).error], [502, 'Pushover refused the message. Check the two keys.'])
  web.answer = () => ({ data: { status: 'held', retry_after: 41 }, error: null })
  globalThis.fetch = () => assert.fail('no request')
  assert.equal((await testRoute.POST()).status, 429)
  delete process.env.PUSHOVER_APP_TOKEN
  assert.equal((await testRoute.POST()).status, 409)
})

test('in the demo every route refuses before it looks at a session, and nothing is asked', async () => {
  web.demo = true
  setUp()
  globalThis.fetch = () => assert.fail('no request')
  for (const call of [() => route.GET(), () => patch({ enabled: true }), () => testRoute.POST()]) {
    const answer = await call()
    assert.deepEqual([answer.status, (await answer.json()).demo], [403, true])
  }
  assert.deepEqual([web.calls, web.server], [[], []])
})

test('no browser code reaches the keys or the sender, and no variable of theirs is public', () => {
  const root = new URL('../../', import.meta.url)
  const read = (path) => readFileSync(new URL(path, root), 'utf8')
  for (const name of ['config.server.ts', 'pushover.server.ts', 'supabase-store.server.ts', 'index.server.ts']) assert.match(read(`lib/admin-alerts/${name}`), /^import 'server-only'/m, name)
  for (const name of ['define.ts', 'categories.ts', 'message.ts', 'settings.ts', 'alerts.ts']) assert.doesNotMatch(read(`lib/admin-alerts/${name}`), /process\.env|^import (?!type)[^\n]*\.server'/m, name)
  assert.doesNotMatch(read('env.example'), /NEXT_PUBLIC_PUSHOVER|PUSHOVER_(?:APP_TOKEN|USER_KEY)=\S|HEALTHCHECKS_PING_KEY=\S/)
})
