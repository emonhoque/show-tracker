// What reports to the administrator's alerts (lib/admin-alerts/README.md, "Who reports what"): the outside services, corrections, who may administer, the maintenance steps of
// the notification job, and that job's last step, which sends what was held back. The services, Pushover and the database are local doubles; no key is real.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { afterEach, beforeEach, test } from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'
import { fakeSender, memoryStore } from '../helpers/fixtures/notification-store.mjs'

const lab = globalThis.connectionsTest = {}
process.env.SPOTIFY_CLIENT_ID = 'fixture-id'; process.env.SPOTIFY_CLIENT_SECRET = 'fixture-secret'
const client = (log) => `({ rpc: (name, args) => { globalThis.connectionsTest.${log}.push([name, args]); const answer = Promise.resolve(globalThis.connectionsTest.answer(name, args)); return Object.assign(answer, { abortSignal: () => answer }) },
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: globalThis.connectionsTest.administrator ? { user_id: 'x' } : null, error: null }) }) }) }) })`
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      'server-only': 'export {}',
      '@/lib/supabase/project-guard': 'export const isDemoMode = () => false; export const assertV2SupabaseEnv = () => {}; export const isProductionDeployment = () => true',
      '@/lib/supabase/admin': `export const createSupabaseAdminClient = () => ${client('server')}`,
      '@/lib/supabase/server': `const supabase = ${client('member')}
        export const getAuthenticatedUser = async () => ({ user: { id: 'admin' }, supabase })
        export const readAsMember = async () => null; export const createClient = async () => supabase`,
      '@/lib/after-answer': 'export const afterAnswer = (label, work) => { globalThis.connectionsTest.after.push(work) }',
      '@/lib/feature-gate.server': 'export const whileOn = (feature, handler) => handler',
      '@/lib/auth/refusal': 'export const signInNotChecked = () => null',
      '@/lib/auth/page-member.server': "export const PAGE_NOT_NAMED = ''; export const pageNames = async () => true",
      '@/lib/accounts/records.server': 'export const copyAccountRecordsSoon = () => {}',
      '@/lib/profile-photo.server': 'export const deleteOwnedBlob = async () => true',
      '@/app/profile/settings/registration/members.server': "export const getMemberPage = async () => null; export const memberOrder = { parse: () => 'joined' }",
      '@/lib/feature-admin.server': 'export const readFeatures = async () => null',
      '@/lib/admin-session.server': `import { getAuthenticatedUser } from '@/lib/supabase/server'
        export const adminReply = (body, status = 200) => Response.json(body, { status })
        export const adminSession = async () => (globalThis.connectionsTest.administrator ? { ok: true, userId: 'admin', ...(await getAuthenticatedUser()) } : { ok: false, response: adminReply({}, 403) })`,
      'web-push': `export default { sendNotification: async () => { const { push } = globalThis.connectionsTest; if (push) throw Object.assign(new Error('x'), push) } }`,
    }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { answerOf, answerOfStatus, serviceAnswered } = await import('../../lib/admin-alerts/services.server.ts')
const { sendHeldAdminAlerts } = await import('../../lib/admin-alerts/index.server.ts')
const { maintenanceEnded } = await import('../../lib/monitoring/scheduled-runs.server.ts')
const { runNotificationJob } = await import('../../lib/notifications/job.ts')
const { NextRequest } = await import('next/server.js')

const realFetch = globalThis.fetch, realError = console.error, realWarn = console.warn
beforeEach(() => {
  console.error = console.warn = () => {}
  Object.assign(lab, { administrator: true, server: [], member: [], after: [], push: null, answer: () => ({ data: { status: 'nothing' }, error: null }) })
  Object.assign(process.env, { PUSHOVER_APP_TOKEN: 'FixtureTokenFixtureTokenFixtur', PUSHOVER_USER_KEY: 'FixtureRecipientFixtureRecipie', VERCEL_ENV: 'production' })
})
afterEach(() => {
  globalThis.fetch = realFetch; console.error = realError; console.warn = realWarn
  for (const name of ['PUSHOVER_APP_TOKEN', 'PUSHOVER_USER_KEY', 'VERCEL_ENV', 'PIRATE_WEATHER_API_KEY', 'OPENROUTESERVICE_API_KEY']) delete process.env[name]
})
/** What was reported to the database: "subject kind problem". */
async function told() {
  await new Promise((resolve) => { setTimeout(resolve, 5) }) // the engine is loaded with the first answer
  for (const work of lab.after.splice(0)) await work()
  return lab.server.splice(0).filter(([name]) => name === 'report_admin_alert').map(([, { p_category, p_subject, p_kind, p_facts }]) => [p_category, p_subject, p_kind, ...Object.values(p_facts)].join(' '))
}
let clock = Date.now()
const later = (minutes) => (clock += minutes * 60_000)

// ---- Outside services -----------------------------------------------------------------------------------------------------------

test('what an answer says about the service: a missing artist is a good answer, a question it cannot use says nothing, a refused key is the key', () => {
  const failed = (kind, status) => answerOf({ ok: false, failure: { kind, status } })
  assert.deepEqual([answerOf({ ok: true }), failed('not_found', 404), failed('rejected', 400), failed('rejected', 422), failed('rejected', 401), failed('rejected', 403), failed('rejected', 418), failed('timeout'), failed('unavailable', 503), failed('rate_limited', 429)],
    ['works', 'works', null, null, 'credentials', 'credentials', 'rejected', 'timeout', 'unavailable', 'rate_limited'])
  assert.deepEqual([200, 404, 400, 401, 429, 500].map(answerOfStatus), ['works', 'works', null, 'credentials', 'rate_limited', 'unavailable'])
})

test('nothing is recorded or loaded without the key or outside production', async () => {
  for (const change of [() => { delete process.env.PUSHOVER_APP_TOKEN }, () => { process.env.PUSHOVER_APP_TOKEN = 'x'; process.env.VERCEL_ENV = 'preview' }]) {
    change()
    serviceAnswered('songstats', 'timeout', later(60)); serviceAnswered('songstats', 'works', later(60))
    assert.deepEqual([await told(), lab.server], [[], []])
  }
})

test('a success is told every five minutes at most and a failure every minute, a change at once: five failures in a row are minutes and not one page', async () => {
  const say = async (answer, minutes = 0) => { serviceAnswered('discord', answer, later(minutes)); return (await told()).length }
  assert.deepEqual([await say('works'), await say('works', 4), await say('works', 1.1)], [1, 0, 1])
  assert.deepEqual([await say('timeout'), await say('timeout'), await say('unavailable', 0.5), await say('timeout', 0.6)], [1, 0, 0, 1], 'a failure at once, then once a minute, whatever its kind')
  assert.deepEqual([await say('works'), await say(null, 60)], [1, 0], 'working again at once; an answer that says nothing is not told')
})

test('each place that talks to a service tells how it answered', async () => {
  const { getArtist, searchArtists } = await import('../../lib/spotify.ts')
  const { fetchForecast } = await import('../../lib/weather/service.server.ts')
  const { fetchForecastAbroad } = await import('../../lib/weather/abroad.server.ts')
  const { findNearby } = await import('../../lib/nearby/openrouteservice.server.ts')
  const { createAppleMusicClient } = await import('../../lib/apple-music.server.ts')
  const { fetchSongstatsPopularity } = await import('../../lib/popularity/songstats.ts')
  const { sendWithResend } = await import('../../lib/email/resend.server.ts')
  const { createWebPushSender } = await import('../../lib/notifications/push.server.ts')
  const { withinStoreLimit } = await import('../../lib/blob-store.server.ts')
  Object.assign(process.env, { PIRATE_WEATHER_API_KEY: 'k', OPENROUTESERVICE_API_KEY: 'k' })
  const answering = (status, body = {}) => async () => Response.json(body, { status })
  const place = { lat: 42.36, lon: -71.06 }, email = { apiKey: 'k', to: 'mia@example.test', subject: 's', html: 'h', text: 't', idempotencyKey: 'i' }
  const target = { endpoint: 'https://fcm.googleapis.com/fcm/send/x', p256dh: 'a', auth: 'b' }, message = { title: 't', body: 'b', url: '/', tag: 't', ttl: 60, urgent: false }
  const push = createWebPushSender({ publicKey: 'p', privateKey: 'k', subject: 'mailto:o@example.test' })
  const settled = async (work) => { try { await work() } catch { /* the caller's own answer is tested with it */ } return told() }

  globalThis.fetch = answering(400, { error: 'invalid_client' })
  assert.deepEqual(await settled(() => getArtist('a')), ['integrations spotify failing credentials'], 'a refused token is the key')
  globalThis.fetch = async (url) => (String(url).includes('accounts.') ? Response.json({ access_token: 't', expires_in: 3600 }) : Response.json({}, { status: 404 }))
  assert.deepEqual(await settled(() => getArtist('a')), ['integrations spotify over'], 'no such artist')
  const gaveUp = AbortSignal.abort()
  assert.deepEqual(await settled(() => searchArtists('x', 1, gaveUp)), [], 'somebody typed another letter')

  globalThis.fetch = answering(503)
  assert.deepEqual(await settled(() => fetchForecast(place)), ['integrations weather failing unavailable'])
  globalThis.fetch = answering(403)
  assert.deepEqual(await settled(() => fetchForecastAbroad(place)), ['integrations weather_abroad failing credentials'], 'apart from the other weather service, which has no key')
  assert.deepEqual(await settled(() => findNearby({ latitude: 42, longitude: -71 }, { fetch: answering(403) })), ['integrations nearby_places failing rejected'], 'the limit of the day or the key: no cause is named')
  const apple = createAppleMusicClient({ fetch: answering(500), sleep: async () => {} })
  assert.deepEqual(await settled(() => apple.searchArtists('x', 'interactive', async () => 30)), [], 'our own budget is used up, Apple was not asked')
  assert.deepEqual(await settled(() => apple.searchArtists('x', 'interactive', async () => 0)), ['integrations apple_music failing unavailable'])
  assert.deepEqual(await settled(() => fetchSongstatsPopularity('x', 'k', answering(401))), ['integrations songstats failing credentials'])
  assert.deepEqual(await settled(() => sendWithResend(email, { fetchImpl: answering(422) })), [], 'an address Resend does not take')
  assert.deepEqual(await settled(() => sendWithResend(email, { fetchImpl: answering(401) })), ['integrations invitation_email failing credentials'])
  lab.push = { statusCode: 410 }
  assert.deepEqual(await settled(() => push.send(target, message)), [], 'a device that is gone')
  lab.push = { statusCode: 403 }
  assert.deepEqual(await settled(() => push.send(target, message)), ['integrations web_push failing credentials'])
  lab.push = null
  assert.deepEqual(await settled(() => push.send(target, message)), ['integrations web_push over'])
  assert.deepEqual(await settled(() => withinStoreLimit(() => new Promise(() => {}), 5)), ['integrations picture_storage failing timeout'])
  assert.deepEqual(await settled(() => withinStoreLimit(async () => 'url')), ['integrations picture_storage over'])
})

// ---- Corrections and who may administer ---------------------------------------------------------------------------------------------

const ID = '0d220000-0000-4000-8000-00000000c001', MIA = '40000000-0000-4000-8000-000000000004'
const post = (path, method, body) => new NextRequest(`https://show-tracker.test${path}`, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })

test('a correction is told after it was saved, by its kind alone; one that was refused is not', async () => {
  const { POST } = await import('../../app/api/corrections/route.ts')
  const send = () => POST(post('/api/corrections', 'POST', { kind: 'artist', id: ID, topic: 'name', proposed: { value: 'A private wish' }, note: 'Mia says so' }))
  lab.answer = (name) => ({ data: name === 'send_correction' ? { status: 'sent', id: ID } : { status: 'nothing' }, error: null })
  assert.equal((await send()).status, 201)
  assert.deepEqual(lab.server, [], 'not before the answer')
  for (const work of lab.after.splice(0)) await work()
  const [, args] = lab.server.splice(0)[0]
  assert.deepEqual([args.p_category, args.p_subject, args.p_kind, args.p_event, args.p_facts], ['correction_requests', 'requests', 'news', ID, { record: 'artist' }])
  assert.doesNotMatch(JSON.stringify(args), /private|Mia/)
  lab.answer = () => ({ data: { status: 'already_yours' }, error: null })
  assert.equal((await send()).status, 409)
  assert.deepEqual(await told(), [])
})

test('permissions that changed are told, a save that changed nothing and a change of features are not, and nobody is named', async () => {
  const { PATCH } = await import('../../app/api/admin/access/route.ts')
  const save = async (status, body = { change: 'permissions', member: MIA, permissions: ['shows.manage'], expected: [] }) => {
    lab.answer = (name) => ({ data: name === 'report_admin_alert' ? { status: 'nothing' } : { status }, error: null })
    assert.equal((await PATCH(post('/api/admin/access', 'PATCH', body))).status, 200)
    const reports = lab.after.length; for (const work of lab.after.splice(0)) await work()
    assert.doesNotMatch(JSON.stringify(lab.server), new RegExp(MIA))
    return [reports, lab.server.splice(0).map(([, { p_category, p_subject }]) => `${p_category} ${p_subject}`)]
  }
  assert.deepEqual(await save('updated'), [1, ['administrator_access permissions']])
  assert.deepEqual(await save('unchanged'), [0, []])
  assert.deepEqual(await save('updated', { change: 'features', revision: '1', changes: [{ feature: 'recap', audience: 'everyone' }] }), [0, []])
  lab.administrator = false
  assert.equal((await PATCH(post('/api/admin/access', 'PATCH', {}))).status, 403)
})

test('a full administrator who is removed is told, another member is not', async () => {
  const { removeMember } = await import('../../app/profile/settings/registration/actions.ts')
  lab.answer = (name) => ({ data: name === 'admin_remove_member' ? { status: 'removed', profile_photo_url: null } : { status: 'nothing' }, error: null })
  const remove = () => removeMember({ userId: MIA, confirm: 'mia', digest: 'a'.repeat(64) })
  assert.deepEqual([await remove(), await told()], [{ removed: true }, ['administrator_access full_administrators news']])
  lab.administrator = false
  assert.deepEqual([await remove(), await told()], [{ removed: true }, []])
  lab.administrator = true; lab.answer = () => ({ data: null, error: { code: '23503', hint: 'last_admin' } })
  assert.match((await remove()).error, /last administrator/)
  assert.deepEqual(await told(), [], 'refused, so nothing changed')
})

// ---- The notification job -------------------------------------------------------------------------------------------------------------

test('of the steps that look after the application each one that ran is told, working or not; the others are no news', async () => {
  const said = [], monitors = { report: async ({ category, subject }) => said.push(`${category} ${subject} failing`), over: async ({ category, subject }) => said.push(`${category} ${subject} works`) }
  await maintenanceEnded({ ran: ['plan', 'send', 'alerts'], failedSteps: ['plan'] }, monitors)
  assert.deepEqual(said, [])
  await maintenanceEnded({ ran: ['maintenance', 'journal', 'accounts', 'counting'], failedSteps: ['journal', 'accounts'] }, monitors)
  assert.deepEqual(said, ['operations retention works', 'operations journal_files failing', 'operations usage_counting works', 'operations account_deletion failing'])
  for (const [counts, state] of [[{ accounts_failed: 0, accounts_deleted: 1 }, 'works'], [{ accounts_failed: 1 }, 'failing'], [{ accounts_records_ahead: 2 }, 'failing'], [{ accounts_records_not_set_up: 1 }, 'works']]) {
    said.length = 0
    await maintenanceEnded({ ran: ['accounts'], failedSteps: [], counts }, monitors)
    assert.deepEqual(said, [`operations account_deletion ${state}`], JSON.stringify(counts))
  }
  await maintenanceEnded({ ran: ['maintenance'], failedSteps: ['maintenance'] })
  assert.deepEqual(await told(), ['operations retention failing'], 'the same through the application')
})

test('held messages are the last step of the run: counted, never a failed run, and not begun when its time is over', async () => {
  const at = new Date('2027-07-09T16:20:00Z'), seen = []
  const run = (held) => runNotificationJob(memoryStore({ members: {} }), fakeSender(), at, undefined, undefined, undefined, held)
  const good = await run(async (latest) => { seen.push(latest - Date.now()); return { sent: 2, failed: 1 } })
  assert.deepEqual([good.status, good.counts.alerts_sent, good.counts.alerts_failed, good.ran.at(-1), good.failedSteps], ['succeeded', 2, 1, 'alerts', []])
  assert.ok(seen[0] > 30_000 && seen[0] <= 40_000, 'no message is begun after the run has used its time')
  assert.ok(!(await run()).ran.includes('alerts'))
  const now = Date.now
  try {
    const store = memoryStore({ members: {} }), plan = store.startRun
    store.startRun = async (...args) => { const id = await plan(...args); return id }
    let calls = 0
    Date.now = () => now() + (calls++ > 0 ? 41_000 : 0)
    assert.ok(!(await runNotificationJob(store, null, at, undefined, undefined, undefined, async () => assert.fail('no time is left'))).ran.includes('alerts'))
  } finally { Date.now = now }
})

test('through the application: what waits is claimed and sent, in one short call when nothing does, and in none while alerts are not set up', async () => {
  const waiting = [{ status: 'send', delivery: 1, category: 'operations', subject: 'retention', stage: 'alert', reports: 2, minutes: 360, facts: {} }], sent = []
  lab.answer = (name) => ({ data: name === 'claim_admin_alert' ? waiting.shift() ?? { status: 'nothing' } : null, error: null })
  globalThis.fetch = async (url, init) => { sent.push(JSON.parse(init.body).title); return Response.json({ status: 1, request: 'r' }) }
  assert.deepEqual([await sendHeldAdminAlerts(Date.now() + 1000), sent], [{ sent: 1, failed: 0 }, ['Show Tracker · Clean-up of old records is failing']])
  assert.deepEqual(lab.server.splice(0).map(([name]) => name), ['claim_admin_alert', 'finish_admin_alert', 'claim_admin_alert'])
  assert.deepEqual([await sendHeldAdminAlerts(), lab.server.splice(0).length], [{ sent: 0, failed: 0 }, 1])
  assert.deepEqual([await sendHeldAdminAlerts(Date.now() - 1), lab.server.length], [{ sent: 0, failed: 0 }, 0], 'too late for this run')
  delete process.env.PUSHOVER_APP_TOKEN; delete process.env.PUSHOVER_USER_KEY
  assert.deepEqual([await sendHeldAdminAlerts(), lab.server.length], [{ sent: 0, failed: 0 }, 0])
})
