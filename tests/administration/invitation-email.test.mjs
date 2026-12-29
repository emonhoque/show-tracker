// B-122 (DEC-466): invitation email delivery, link regeneration and the email templates. Resend is never called: fetch is a
// test double, and the database is a recording double. Synthetic addresses only (example.test).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const ADMIN = 'a1220000-0000-4000-8000-0000000000ad'
const INV = 'b1220000-0000-4000-8000-000000000001'
const sha = (value) => createHash('sha256').update(value).digest('hex')

// -- Doubles ----------------------------------------------------------------------------------------------------------
const state = globalThis.b122 = {}
function reset() {
  Object.assign(state, {
    admin: { ok: true, userId: ADMIN },
    mode: 'invite_only',
    calls: [],
    rpc: {
      claim_invitation_email: () => ({ data: { ok: true, send_id: 11, attempt: 1, remaining: 39 }, error: null }),
      finish_invitation_email: () => ({ data: true, error: null }),
      invitation_email_state: () => ({ data: { allowance: { limit: 40, used: 1, remaining: 39, next_slot_at: null }, latest: [{ invitation_id: INV, attempt: 1, status: 'submitted', failure: null, requested_at: '2026-12-13T12:00:00Z', finished_at: '2026-12-13T12:00:01Z', current_link: true }] }, error: null }),
      regenerate_invitation_link: () => ({ data: { ok: true }, error: null }),
    },
    insertError: null,
    displayName: 'Jordan',
    fetch: [],
    respond: () => new Response(JSON.stringify({ id: 'msg_0001' }), { status: 200 }),
  })
  const row = { id: INV, email: 'new.member@example.test', created_at: '2026-12-13T12:00:00Z', token_issued_at: '2026-12-13T12:00:00Z', expires_at: '2026-12-20T12:00:00Z', revoked_at: null, used_at: null, note: 'PRIVATE-ADMIN-NOTE' }
  state.row = row
}
/** A PostgREST-shaped chain: records each call and resolves through `resolve(table, ops)`. */
function client() {
  const query = (table) => {
    const ops = []
    const chain = new Proxy({}, {
      get(_, key) {
        if (key === 'then') return (ok, ko) => Promise.resolve(resolve(table, ops)).then(ok, ko)
        return (...args) => { ops.push([key, ...args]); return chain }
      },
    })
    return chain
  }
  return {
    from: (table) => { state.calls.push(['from', table]); return query(table) },
    rpc: async (name, args) => { state.calls.push(['rpc', name, args]); return state.rpc[name](args) },
  }
}
function resolve(table, ops) {
  const names = ops.map(([name]) => name)
  if (table === 'profiles') return { data: { display_name: state.displayName }, error: null }
  if (names.includes('insert')) {
    state.calls.push(['insert', ops.find(([n]) => n === 'insert')[1]])
    return state.insertError ? { data: null, error: state.insertError } : { data: { ...state.row, email: ops.find(([n]) => n === 'insert')[1].email }, error: null }
  }
  if (names.includes('order')) return { data: [state.row], error: null }
  if (names.includes('is')) return { data: { id: INV, expires_at: '2026-12-01T00:00:00Z' }, error: null }
  return { data: state.row, error: null }
}

registerHooks({
  resolve(specifier, context, next) {
    const stubbed = stubResolution({
      'server-only': '',
      '@/lib/admin': 'export const requireAdmin = async () => globalThis.b122.admin, requirePermission = requireAdmin',
      '@/lib/supabase/admin': 'export const createSupabaseAdminClient = (options) => { globalThis.b122.calls.push(["client", options ?? null]); return globalThis.b122.client() }',
      '@/lib/auth/registration.server': 'export const getRegistrationMode = async () => globalThis.b122.mode',
    }, specifier)
    if (stubbed) return stubbed
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
state.client = client

const { NextRequest } = await import('next/server')
const create = await import('../../app/api/invitations/admin/route.ts')
const link = await import('../../app/api/invitations/admin/[id]/link/route.ts')
const { buildInvitationEmail, inviterLabel, formatInvitationExpiry, INVITATION_SUBJECT } = await import('../../lib/email/invitation.ts')
const { readEmailSettings, emailBlockedReason, emailLinkOrigin } = await import('../../lib/email/config.server.ts')
const { sendWithResend } = await import('../../lib/email/resend.server.ts')
const { describeEmailResult, lastEmailLabel, allowanceLabel } = await import('../../lib/invitation-email.ts')
const { AUTH_TEMPLATES } = await import('../../lib/email/auth-templates.ts')

const ENV_KEYS = ['VERCEL_ENV', 'RESEND_API_KEY', 'EMAIL_TEST_RECIPIENTS', 'INVITATION_EMAIL_DAILY_LIMIT', 'VERCEL_PROJECT_PRODUCTION_URL']
const KEY = 're_fixture_not_a_real_key'
function env(values) { for (const key of ENV_KEYS) delete process.env[key]; Object.assign(process.env, values) }
const production = () => env({ VERCEL_ENV: 'production', RESEND_API_KEY: KEY, VERCEL_PROJECT_PRODUCTION_URL: 'edmadoptionclinic.org' })

const logs = []
for (const level of ['log', 'warn', 'error', 'info']) {
  const original = console[level]
  console[level] = (...args) => { logs.push(args.map(String).join(' ')); if (process.env.B122_DEBUG) original(...args) }
}
globalThis.fetch = async (url, init) => {
  state.fetch.push({ url: String(url), init, body: JSON.parse(init.body) })
  return state.respond(state.fetch.length, init)
}

beforeEach(() => { reset(); production() })

const post = (url, body) => new NextRequest(`https://preview-host.example.test${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const ctx = (id) => ({ params: Promise.resolve({ id }) })
const rpcCalls = (name) => state.calls.filter((c) => c[0] === 'rpc' && c[1] === name)
const tokenOf = (signupUrl) => new URL(signupUrl, 'https://x.test').searchParams.get('token')

// -- Creating and emailing ----------------------------------------------------------------------------------------------

test('create: emails the invitation by default from no-reply, with the signup link and never the note; reports "accepted", not "delivered"', async () => {
  const response = await create.POST(post('/api/invitations/admin', { email: 'New.Member@example.test', note: 'PRIVATE-ADMIN-NOTE' }))
  assert.equal(response.status, 201)
  const data = await response.json()
  const token = tokenOf(data.signupUrl)
  assert.match(token, /^[0-9a-f]{64}$/)
  assert.equal(state.calls.find((c) => c[0] === 'insert')[1].token_hash, sha(token), 'only the hash is stored')
  assert.equal(data.token, undefined, 'the bare token is no longer returned separately')
  assert.deepEqual(data.email, { state: 'accepted' })
  assert.equal(data.emailAllowance.remaining, 39)
  assert.equal(data.invitation.last_email.status, 'submitted')

  assert.equal(state.fetch.length, 1)
  const sent = state.fetch[0]
  assert.equal(sent.url, 'https://api.resend.com/emails')
  assert.equal(sent.init.headers.Authorization, `Bearer ${KEY}`)
  assert.equal(sent.init.headers['Idempotency-Key'], 'show-tracker-invitation-send-11')
  assert.equal(sent.body.from, 'Show Tracker <no-reply@edmadoptionclinic.org>')
  assert.deepEqual(sent.body.to, ['new.member@example.test'])
  assert.equal(sent.body.subject, INVITATION_SUBJECT)
  assert.equal(Object.keys(sent.body).sort().join(), 'from,html,subject,text,to', 'no tracking or extra fields')
  const href = `https://edmadoptionclinic.org/auth/signup?token=${token}`
  assert.ok(sent.body.html.includes(href) && sent.body.text.includes(href), 'production links use the production domain')
  for (const part of [sent.body.html, sent.body.text]) {
    assert.ok(!part.includes('PRIVATE-ADMIN-NOTE'), 'the private note never reaches the email')
    assert.ok(part.includes('Jordan'))
  }
  const claim = rpcCalls('claim_invitation_email')[0][2]
  assert.deepEqual(claim, { p_invitation: INV, p_token_issued_at: state.row.token_issued_at, p_limit: 40, p_cooldown_seconds: 60 })
  assert.deepEqual(rpcCalls('finish_invitation_email')[0][2], { p_send_id: 11, p_status: 'submitted', p_failure: null, p_message_id: 'msg_0001' })
  assert.ok(state.calls.some((c) => c[0] === 'client' && c[1]?.auditActorId === ADMIN), 'the administrator is the audited actor')
})

test('create: "Email the invitation" off creates the invitation and its link without any claim or email', async () => {
  const response = await create.POST(post('/api/invitations/admin', { email: 'quiet@example.test', sendEmail: false }))
  assert.equal(response.status, 201)
  const data = await response.json()
  assert.deepEqual(data.email, { state: 'not_requested' })
  assert.match(data.signupUrl, /^\/auth\/signup\?token=[0-9a-f]{64}$/)
  assert.equal(state.fetch.length, 0)
  assert.equal(rpcCalls('claim_invitation_email').length, 0)
})

test('create: only 1, 3, 7, 14 or 30 days, and a boolean email choice, are accepted', async () => {
  for (const body of [{ email: 'a@example.test', expiresInDays: 5 }, { email: 'a@example.test', expiresInDays: 31 }, { email: 'a@example.test', sendEmail: 'yes' }]) {
    assert.equal((await create.POST(post('/api/invitations/admin', body))).status, 400, JSON.stringify(body))
  }
  for (const days of [1, 3, 7, 14, 30]) {
    reset(); production()
    const response = await create.POST(post('/api/invitations/admin', { email: 'a@example.test', expiresInDays: days, sendEmail: false }))
    assert.equal(response.status, 201)
    const expires = Date.parse(state.calls.find((c) => c[0] === 'insert')[1].expires_at)
    assert.ok(Math.abs(expires - Date.now() - days * 86_400_000) < 60_000, `${days} days`)
  }
})

test('create: an existing open invitation is a 409 that names it, and nothing is emailed', async () => {
  state.insertError = { code: '23505', message: 'duplicate' }
  const response = await create.POST(post('/api/invitations/admin', { email: 'dupe@example.test' }))
  assert.equal(response.status, 409)
  assert.deepEqual((await response.json()).existingInvitation, { id: INV, status: 'expired' })
  assert.equal(state.fetch.length, 0)
})

test('create: outside production only listed test addresses are emailed, with links to the deployment that was asked', async () => {
  env({ VERCEL_ENV: 'preview', RESEND_API_KEY: KEY, EMAIL_TEST_RECIPIENTS: 'tester@example.test, other@example.test', VERCEL_PROJECT_PRODUCTION_URL: 'edmadoptionclinic.org' })
  let data = await (await create.POST(post('/api/invitations/admin', { email: 'real.member@example.test' }))).json()
  assert.deepEqual(data.email, { state: 'skipped', reason: 'not_allowed_here' })
  assert.equal(state.fetch.length, 0)
  assert.equal(rpcCalls('claim_invitation_email').length, 0, 'a refused address never takes from the allowance')

  data = await (await create.POST(post('/api/invitations/admin', { email: 'Tester@example.test' }))).json()
  assert.deepEqual(data.email, { state: 'accepted' })
  assert.ok(state.fetch[0].body.html.includes(`https://preview-host.example.test/auth/signup?token=${tokenOf(data.signupUrl)}`))
  assert.match(allowanceLabel(data.emailAllowance), /Test site: only listed test addresses receive email/)
})

test('create: without a sending key, or while registration is closed, nothing is sent and the link is still returned', async () => {
  env({ VERCEL_ENV: 'production' })
  let data = await (await create.POST(post('/api/invitations/admin', { email: 'a@example.test' }))).json()
  assert.deepEqual(data.email, { state: 'skipped', reason: 'not_configured' })
  assert.match(data.signupUrl, /token=/)
  production(); state.mode = 'closed'
  data = await (await create.POST(post('/api/invitations/admin', { email: 'b@example.test' }))).json()
  assert.deepEqual(data.email, { state: 'skipped', reason: 'registration_closed' })
  assert.equal(state.fetch.length, 0)
})

test('create: a claim refused by the database (cooldown, daily limit, in flight) sends nothing and says why', async () => {
  for (const [claim, expected] of [
    [{ ok: false, reason: 'cooldown', retry_after: 42 }, { state: 'skipped', reason: 'cooldown', retryAfter: 42 }],
    [{ ok: false, reason: 'daily_limit', remaining: 0 }, { state: 'skipped', reason: 'daily_limit' }],
    [{ ok: false, reason: 'in_progress' }, { state: 'skipped', reason: 'in_progress' }],
    [{ ok: false, reason: 'superseded' }, { state: 'skipped', reason: 'not_sendable' }],
  ]) {
    reset(); production()
    state.rpc.claim_invitation_email = () => ({ data: claim, error: null })
    const data = await (await create.POST(post('/api/invitations/admin', { email: 'a@example.test' }))).json()
    assert.deepEqual(data.email, expected)
    assert.equal(state.fetch.length, 0)
  }
})

test('create: a refused or unclear email keeps the invitation and its link, and records the result', async () => {
  state.respond = () => new Response(JSON.stringify({ name: 'validation_error', message: 'Invalid `to` field' }), { status: 422 })
  let response = await create.POST(post('/api/invitations/admin', { email: 'a@example.test' }))
  assert.equal(response.status, 201)
  let data = await response.json()
  assert.deepEqual(data.email, { state: 'failed', failure: 'rejected' })
  assert.match(data.signupUrl, /token=[0-9a-f]{64}/)
  assert.equal(rpcCalls('finish_invitation_email')[0][2].p_status, 'failed')

  reset(); production()
  state.respond = () => { throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }) }
  data = await (await create.POST(post('/api/invitations/admin', { email: 'b@example.test' }))).json()
  assert.deepEqual(data.email, { state: 'unknown', failure: 'timeout' })
  assert.equal(state.fetch.length, 2, 'one retry')
  assert.equal(state.fetch[0].init.headers['Idempotency-Key'], state.fetch[1].init.headers['Idempotency-Key'], 'the retry reuses the key, so it cannot send twice')
  assert.equal(rpcCalls('finish_invitation_email')[0][2].p_status, 'unknown')
})

// -- New links ----------------------------------------------------------------------------------------------------------

test('new link: stores only the new hash with the chosen period, emails it, and returns the link once', async () => {
  const response = await link.POST(post(`/api/invitations/admin/${INV}/link`, { expiresInDays: 14 }), ctx(INV))
  assert.equal(response.status, 200)
  const data = await response.json()
  const token = tokenOf(data.signupUrl)
  const args = rpcCalls('regenerate_invitation_link')[0][2]
  assert.deepEqual(args, { p_invitation: INV, p_token_hash: sha(token), p_days: 14 })
  assert.deepEqual(data.email, { state: 'accepted' })
  assert.ok(state.fetch[0].body.html.includes(token))
  assert.ok(!state.fetch[0].body.html.includes('PRIVATE-ADMIN-NOTE'))
  assert.ok(state.calls.some((c) => c[0] === 'client' && c[1]?.auditActorId === ADMIN), 'regeneration is audited as the administrator')
})

test('new link: can be issued without email; used, revoked and unknown invitations are refused; input is checked', async () => {
  let data = await (await link.POST(post(`/api/invitations/admin/${INV}/link`, { sendEmail: false }), ctx(INV))).json()
  assert.deepEqual(data.email, { state: 'not_requested' })
  assert.equal(state.fetch.length, 0)
  for (const [reason, status] of [['used', 409], ['revoked', 409], ['in_progress', 409], ['not_found', 404]]) {
    reset(); production()
    state.rpc.regenerate_invitation_link = () => ({ data: { ok: false, reason }, error: null })
    const response = await link.POST(post(`/api/invitations/admin/${INV}/link`, {}), ctx(INV))
    assert.equal(response.status, status, reason)
    data = await response.json()
    assert.equal(data.signupUrl, undefined, `${reason}: no link is returned`)
    assert.equal(state.fetch.length, 0)
  }
  assert.equal((await link.POST(post('/api/invitations/admin/not-a-uuid/link', {}), ctx('not-a-uuid'))).status, 400)
  assert.equal((await link.POST(post(`/api/invitations/admin/${INV}/link`, { expiresInDays: 2 }), ctx(INV))).status, 400)
  state.admin = { ok: false, response: new Response(null, { status: 403 }) }
  assert.equal((await link.POST(post(`/api/invitations/admin/${INV}/link`, {}), ctx(INV))).status, 403)
})

test('list: each invitation carries its latest email and the page gets the allowance', async () => {
  const data = await (await create.GET()).json()
  assert.equal(data.invitations[0].last_email.status, 'submitted')
  assert.equal(data.invitations[0].last_email.current_link, true)
  assert.equal(data.emailAllowance.remaining, 39)
  state.rpc.invitation_email_state = () => ({ data: null, error: { code: '42883' } })
  const fallback = await (await create.GET()).json()
  assert.equal(fallback.invitations.length, 1, 'the list still loads without the email state')
  assert.equal(fallback.emailAllowance, null)
})

test('logs never contain the sending key, a token, a link or an address', async () => {
  logs.length = 0
  state.respond = (n) => n === 1 ? new Response(JSON.stringify({ name: 'rate_limit_exceeded' }), { status: 429 }) : new Response(JSON.stringify({ name: 'internal_server_error' }), { status: 500 })
  const data = await (await create.POST(post('/api/invitations/admin', { email: 'private.person@example.test' }))).json()
  assert.deepEqual(data.email, { state: 'unknown', failure: 'provider_error' })
  const token = tokenOf(data.signupUrl)
  assert.ok(logs.length > 0, 'the provider status was logged')
  for (const line of logs) {
    for (const secret of [KEY, token, 'private.person', 'example.test', 'signup?token']) assert.ok(!line.includes(secret), `log line leaks ${secret}: ${line}`)
  }
})

// -- Units --------------------------------------------------------------------------------------------------------------

test('Resend outcomes: accepted, refused, key, quota and rate limit are told apart; a rate limit is retried once', async () => {
  const run = async (...responses) => {
    let i = 0
    const fetchImpl = async () => { const r = responses[i++]; if (r instanceof Error) throw r; return r }
    const result = await sendWithResend({ apiKey: KEY, to: 'a@example.test', subject: 's', html: 'h', text: 't', idempotencyKey: 'k' }, { fetchImpl, retryDelayMs: 0 })
    return { result, calls: i }
  }
  const json = (status, body) => new Response(JSON.stringify(body), { status })
  assert.deepEqual(await run(json(200, { id: 'abc-123' })), { result: { status: 'submitted', messageId: 'abc-123' }, calls: 1 })
  assert.deepEqual(await run(json(200, { id: '<bad id>' })), { result: { status: 'submitted', messageId: null }, calls: 1 })
  assert.deepEqual(await run(json(401, { name: 'missing_api_key' })), { result: { status: 'failed', failure: 'provider_auth' }, calls: 1 })
  assert.deepEqual(await run(json(403, { name: 'invalid_from_address' })), { result: { status: 'failed', failure: 'provider_auth' }, calls: 1 })
  assert.deepEqual(await run(json(422, { name: 'validation_error' })), { result: { status: 'failed', failure: 'rejected' }, calls: 1 })
  assert.deepEqual(await run(json(429, { name: 'daily_quota_exceeded' })), { result: { status: 'failed', failure: 'provider_quota' }, calls: 1 })
  assert.deepEqual(await run(json(429, { name: 'rate_limit_exceeded' }), json(429, { name: 'rate_limit_exceeded' })), { result: { status: 'failed', failure: 'rate_limited' }, calls: 2 })
  assert.deepEqual(await run(json(429, { name: 'rate_limit_exceeded' }), json(200, { id: 'x1' })), { result: { status: 'submitted', messageId: 'x1' }, calls: 2 })
  assert.deepEqual(await run(json(409, { name: 'concurrent_idempotent_requests' })), { result: { status: 'unknown', failure: 'provider_error' }, calls: 1 })
  assert.deepEqual(await run(new TypeError('fetch failed'), new TypeError('fetch failed')), { result: { status: 'unknown', failure: 'network' }, calls: 2 })
})

test('email settings: production is decided by VERCEL_ENV only; the allowlist applies elsewhere; the daily limit is bounded', () => {
  let s = readEmailSettings({ VERCEL_ENV: 'production', RESEND_API_KEY: ' key ', EMAIL_TEST_RECIPIENTS: 'x@example.test', VERCEL_PROJECT_PRODUCTION_URL: 'edmadoptionclinic.org' })
  assert.equal(s.apiKey, 'key')
  assert.equal(s.testRecipients.size, 0, 'production ignores the test list')
  assert.equal(emailBlockedReason(s, 'anyone@example.test'), null)
  assert.equal(emailLinkOrigin(s, 'https://other.example.test'), 'https://edmadoptionclinic.org')
  s = readEmailSettings({ VERCEL_ENV: 'preview', RESEND_API_KEY: 'key', EMAIL_TEST_RECIPIENTS: 'X@example.test,not-an-address', VERCEL_PROJECT_PRODUCTION_URL: 'edmadoptionclinic.org' })
  assert.deepEqual([...s.testRecipients], ['x@example.test'])
  assert.equal(emailBlockedReason(s, 'x@example.test'), null)
  assert.equal(emailBlockedReason(s, 'y@example.test'), 'not_allowed_here')
  assert.equal(emailLinkOrigin(s, 'https://preview.example.test'), 'https://preview.example.test')
  assert.equal(emailBlockedReason(readEmailSettings({}), 'x@example.test'), 'not_configured')
  for (const [raw, limit] of [[undefined, 40], ['25', 25], ['0', 0], ['100', 100], ['101', 40], ['-1', 40], ['ten', 40], ['1e2', 40]]) {
    assert.equal(readEmailSettings({ INVITATION_EMAIL_DAILY_LIMIT: raw }).dailyLimit, limit, String(raw))
  }
})

// The one image in every email: the Tally mark before the text wordmark (DEC-500 D-6), at its permanent production address.
const LOGO_TAG = /<img src="https:\/\/edmadoptionclinic\.org\/assets\/brand\/v1\/email-logo-56\.png" width="28" height="28" alt="" style="[^"<>]*">/g
const withoutLogo = (html) => {
  assert.equal(html.match(LOGO_TAG)?.length, 1, 'exactly one logo image, in the top bar')
  assert.match(html, /<td class="st-bar st-band"[^>]*><img [^>]*>Show Tracker<\/td>/, 'the logo precedes the text wordmark')
  return html.replace(LOGO_TAG, '')
}

test('invitation email: values are escaped, the display name is cleaned or replaced by the fallback, and the expiry is in Eastern time', () => {
  const base = { email: 'alex@example.test', expiresAt: new Date('2026-12-20T02:15:00Z'), signupUrl: 'https://edmadoptionclinic.org/auth/signup?token=abc&x=<y>', siteOrigin: 'https://edmadoptionclinic.org' }
  const hostile = buildInvitationEmail({ ...base, inviterName: '<img src=x onerror=alert(1)>Jo' })
  assert.ok(!withoutLogo(hostile.html).includes('<img'), 'no markup from a display name')
  assert.ok(hostile.html.includes('&lt;img src=x onerror=alert(1)&gt;Jo'))
  assert.ok(hostile.html.includes('token=abc&amp;x=&lt;y&gt;'))
  assert.equal(formatInvitationExpiry(base.expiresAt), 'Saturday, December 19, 2026, 9:15 PM EST')
  const anonymous = buildInvitationEmail({ ...base, inviterName: '   ' })
  assert.match(anonymous.text, /Hi there! A Show Tracker administrator invited you/)
  assert.match(anonymous.text, /because a Show Tracker administrator for EDM Adoption Clinic invited this address/)
  assert.equal(inviterLabel('Jo‮Dan\nSmith'), 'Jo Dan Smith')
  assert.equal(inviterLabel('x'.repeat(80)).length, 60)
  assert.match(anonymous.text, /^You're invited to join us on Show Tracker\n/)
  assert.match(anonymous.text, /Accept the invitation:\nhttps:\/\/edmadoptionclinic\.org\/auth\/signup\?token=abc&x=<y>\n/)
  assert.match(anonymous.text, /replies aren't read/)
  assert.match(anonymous.html, /<meta name="color-scheme" content="light dark">/)
  assert.doesNotMatch(withoutLogo(anonymous.html), /<img|<script|@import|fonts\.googleapis|<link /i, 'no other images, no scripts or web fonts')
})

test('wording: the page says "accepted for delivery", never "delivered", and always offers the link', () => {
  const results = [{ state: 'accepted' }, { state: 'not_requested' }, { state: 'failed', failure: 'rejected' }, { state: 'unknown', failure: 'timeout' },
    ...['not_configured', 'not_allowed_here', 'registration_closed', 'daily_limit', 'cooldown', 'in_progress', 'not_sendable', 'unavailable'].map((reason) => ({ state: 'skipped', reason }))]
  for (const result of results) {
    const message = describeEmailResult(result, 'a@example.test')
    assert.doesNotMatch(`${message.title} ${message.detail}`, /\bdelivered\b|!/i, JSON.stringify(result))
    assert.match(message.detail, /link/, JSON.stringify(result))
  }
  assert.equal(lastEmailLabel({ status: 'submitted', current_link: true }), 'Email accepted for delivery')
  assert.equal(lastEmailLabel({ status: 'unknown', current_link: false }), 'Email status unknown (an earlier link)')
})

test('Supabase templates: existing link handling, the right variables for each template, no placeholders, no unsupported paths', () => {
  const byFile = Object.fromEntries(AUTH_TEMPLATES.map((t) => [t.file, t]))
  const link = (type) => `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=${type}`
  assert.ok(byFile['confirm-signup.html'].html.includes(link('signup')))
  assert.ok(byFile['reset-password.html'].html.includes(link('recovery')))
  assert.ok(byFile['change-email.html'].html.includes(link('email_change')))
  for (const t of AUTH_TEMPLATES) {
    const text = t.subject + t.html
    assert.doesNotMatch(text, /ConfirmationURL|RedirectTo|\[ADMIN|ADMIN_CONTACT|mailto:/, `${t.file}: no confirmation-URL shortcut or contact placeholder`)
    assert.doesNotMatch(text, /in your account settings|remove any you don't recognise from|open your account settings/, `${t.file}: no account-settings unlink V2 does not have`)
    assert.doesNotMatch(withoutLogo(t.html), /<img|<script|@import|fonts\.googleapis/i, t.file)
    for (const href of t.html.matchAll(/href="([^"]+)"/g)) assert.match(href[1], /^\{\{ \.SiteURL \}\}\//, `${t.file}: ${href[1]}`)
    if (t.file !== 'change-email.html') assert.ok(!text.includes('.NewEmail'), t.file)
    if (t.file !== 'email-changed.html') assert.ok(!text.includes('.OldEmail'), t.file)
    if (!t.file.startsWith('identity-')) assert.ok(!text.includes('.Provider'), t.file)
    const codes = { 'reauthentication.html': 1, 'confirm-signup.html': 3, 'reset-password.html': 1 } // confirming: the subject, the title and the body
    assert.equal((text.match(/\{\{ \.Token \}\}/g) ?? []).length, codes[t.file] ?? 0, t.file)
    assert.match(t.html, /Discord server/, `${t.file}: support goes to the community Discord (D-10)`)
  }
  assert.match(byFile['identity-linked.html'].subject, /^\{\{ if eq \.Provider "google" \}\}Google\{\{ else if eq \.Provider "discord" \}\}Discord/)
})

test('the committed Supabase template files match lib/email/auth-templates.ts (run node scripts/email-templates.mjs)', async () => {
  const { templateFiles } = await import('../../scripts/lib/email-template-files.mjs')
  const files = await templateFiles()
  for (const [name, content] of files) {
    const path = new URL(`supabase/templates/${name}`, root)
    assert.ok(existsSync(path), `missing supabase/templates/${name}`)
    assert.equal(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'), content, `supabase/templates/${name} is out of date`)
  }
  const readme = readFileSync(new URL('supabase/templates/README.md', root), 'utf8')
  for (const t of AUTH_TEMPLATES) assert.ok(readme.includes(t.file) && readme.includes(t.dashboard), `README lists ${t.file}`)
})

test('the privacy policy says Resend delivers invitations, that tracking is off and what an invitation email shows', () => {
  const privacy = readFileSync(new URL('app/(legal)/privacy/page.tsx', root), 'utf8')
  assert.match(privacy, /<strong>Resend<\/strong>: delivery of invitations and account emails/)
  assert.match(privacy, /Open and click tracking is not used/)
  assert.match(privacy, /never their email address or any private note/)
})
