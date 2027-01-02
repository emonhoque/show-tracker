// Demo Mode (TD-01b) safety nets: how the demo is switched on (only by the server's exact configuration, never by a
// client value), the signed visitor state (workspace, journal, session tokens), the change journal, the outbound network
// guard and the demo accounts. A production deployment must never be able to enter Demo Mode by accident.
import assert from 'node:assert/strict'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const guard = await import('../../lib/supabase/project-guard.ts')
const session = await import('../../lib/demo/session.ts')
const journalModule = await import('../../lib/demo/journal.ts')
const network = await import('../../lib/demo/network-guard.ts')
const accounts = await import('../../lib/demo/accounts.ts')
const seed = await import('../../demo/seed.mjs')

const DEMO_ENV = {
  SHOW_TRACKER_DEMO: '1',
  NEXT_PUBLIC_SHOW_TRACKER_DEMO: '1',
  NEXT_PUBLIC_SUPABASE_URL: guard.DEMO_SUPABASE_URL,
  SUPABASE_URL: guard.DEMO_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: guard.DEMO_PUBLISHABLE_KEY,
  SUPABASE_SECRET_KEY: guard.DEMO_SECRET_KEY,
  DEMO_SESSION_SECRET: 'test-demo-session-secret-0123456789abcdef',
}
const NAMES = [...new Set([...Object.keys(DEMO_ENV), ...guard.DEMO_FORBIDDEN_VARIABLES])]

function withEnv(vars, fn) {
  const saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]))
  for (const n of NAMES) delete process.env[n]
  for (const [k, v] of Object.entries(vars)) if (v !== undefined) process.env[k] = v
  try { return fn() } finally {
    for (const n of NAMES) { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n] }
  }
}

// --- enablement ---------------------------------------------------------------------------------------------------

test('Demo Mode is off unless configured, and on only with the complete demo configuration', () => {
  withEnv({}, () => assert.equal(guard.isDemoMode(), false))
  withEnv({ NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co', SUPABASE_URL: 'https://example.supabase.co' }, () => assert.equal(guard.isDemoMode(), false))
  withEnv(DEMO_ENV, () => assert.equal(guard.isDemoMode(), true))
  withEnv(DEMO_ENV, () => assert.doesNotThrow(() => guard.assertV2SupabaseEnv('all')))
})

test('a client-side flag can never enable Demo Mode: it is refused without the server flag', () => {
  withEnv({ NEXT_PUBLIC_SHOW_TRACKER_DEMO: '1' }, () => assert.throws(() => guard.isDemoMode(), /SHOW_TRACKER_DEMO/))
  withEnv({ ...DEMO_ENV, SHOW_TRACKER_DEMO: undefined }, () => assert.throws(() => guard.isDemoMode()))
})

test('incomplete or conflicting demo configuration fails closed', () => {
  withEnv({ ...DEMO_ENV, SHOW_TRACKER_DEMO: undefined, NEXT_PUBLIC_SHOW_TRACKER_DEMO: undefined }, () =>
    assert.throws(() => guard.isDemoMode(), /Demo Mode Supabase address/))
  withEnv({ ...DEMO_ENV, SHOW_TRACKER_DEMO: 'true' }, () => assert.throws(() => guard.isDemoMode(), /must be 1/))
  withEnv({ ...DEMO_ENV, NEXT_PUBLIC_SHOW_TRACKER_DEMO: undefined }, () => assert.throws(() => guard.isDemoMode(), /must be 1/))
  withEnv({ ...DEMO_ENV, NEXT_PUBLIC_SUPABASE_URL: 'https://example.supabase.co' }, () => assert.throws(() => guard.isDemoMode(), /placeholder/))
  withEnv({ ...DEMO_ENV, SUPABASE_URL: 'https://example.supabase.co' }, () => assert.throws(() => guard.isDemoMode(), /placeholder/))
  withEnv({ ...DEMO_ENV, SUPABASE_SECRET_KEY: 'sb_secret_' + 'b'.repeat(24) }, () => assert.throws(() => guard.isDemoMode(), /placeholder/))
  withEnv({ ...DEMO_ENV, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + 'a'.repeat(24) }, () => assert.throws(() => guard.isDemoMode(), /placeholder/))
  withEnv({ ...DEMO_ENV, DEMO_SESSION_SECRET: 'short' }, () => assert.throws(() => guard.isDemoMode(), /DEMO_SESSION_SECRET/))
  withEnv({ ...DEMO_ENV, DEMO_SESSION_SECRET: undefined }, () => assert.throws(() => guard.isDemoMode(), /DEMO_SESSION_SECRET/))
})

test('no integration credential, database address or production pin may be present in Demo Mode', () => {
  for (const name of guard.DEMO_FORBIDDEN_VARIABLES) {
    withEnv({ ...DEMO_ENV, [name]: 'present' }, () => assert.throws(() => guard.isDemoMode(), new RegExp(name)), name)
  }
  for (const name of ['BLOB_READ_WRITE_TOKEN', 'BLOB_STORE_ID', 'RESEND_API_KEY', 'SPOTIFY_CLIENT_SECRET', 'SONGSTATS_API_KEY', 'PIRATE_WEATHER_API_KEY', 'OPENROUTESERVICE_API_KEY', 'PUSHOVER_APP_TOKEN', 'PUSHOVER_USER_KEY', 'HEALTHCHECKS_PING_KEY', 'DISCORD_BOT_API_URL', 'SUPABASE_PRODUCTION_PROJECT_REF_SHA256']) {
    assert.ok(guard.DEMO_FORBIDDEN_VARIABLES.includes(name), `${name} is forbidden`)
  }
})

test('the demo placeholder address can never reach a network: reserved .invalid top-level domain', () => {
  assert.match(guard.DEMO_SUPABASE_URL, /^https:\/\/[a-z0-9.-]+\.invalid$/)
})

// --- signed visitor state -----------------------------------------------------------------------------------------

const inDemo = (fn) => () => withEnv(DEMO_ENV, fn)

test('workspace cookies verify only unaltered, unexpired and in date', inDemo(() => {
  const now = Date.now()
  const workspace = session.newWorkspace(now)
  const value = session.encodeWorkspace(workspace)
  assert.deepEqual(session.decodeWorkspace(value, now), workspace)
  const [data, signature] = value.split('.')
  const forged = Buffer.from(JSON.stringify({ ...workspace, gen: 5 })).toString('base64url')
  assert.equal(session.decodeWorkspace(`${forged}.${signature}`, now), null, 'edited contents')
  assert.equal(session.decodeWorkspace(`${data}.${signature.slice(1)}x`, now), null, 'edited signature')
  assert.equal(session.decodeWorkspace(`${data}`, now), null, 'missing signature')
  assert.equal(session.decodeWorkspace(value, now + session.WORKSPACE_TTL_MS + 1), null, 'expired')
  assert.equal(session.WORKSPACE_TTL_MS, 24 * 60 * 60 * 1000, 'visitor state is kept for 24 hours (D-01)')
  // A workspace issued under the earlier seven-day lifetime, two days ago, no longer verifies.
  const older = session.encodeWorkspace(session.newWorkspace(now - 2 * 24 * 60 * 60 * 1000))
  assert.equal(session.decodeWorkspace(older, now), null, 'a two-day-old workspace has expired')
  const withLast = { ...workspace, last: accounts.DEMO_ROLES.member.id }
  assert.deepEqual(session.decodeWorkspace(session.encodeWorkspace(withLast), now), withLast, 'records the last demo account')
  assert.equal(session.decodeWorkspace(session.encodeWorkspace({ ...workspace, last: 'x' }), now), null, 'malformed last account')
  assert.equal(session.decodeWorkspace(value, now - 120_000), null, 'from the future')
  withEnv({ ...DEMO_ENV, DEMO_SESSION_SECRET: 'another-demo-session-secret-0123456789abcd' }, () =>
    assert.equal(session.decodeWorkspace(value, now), null, 'signed by another deployment'))
}))

test('a journal is bound to its workspace and its signature', inDemo(() => {
  const mine = session.newWorkspace()
  const theirs = session.newWorkspace()
  const journal = { v: 1, n: 1, e: [{ t: 'public.rsvps', k: { id: 1 }, r: { status: 'going' }, f: false, b: false, s: 0 }] }
  const chunks = session.encodeJournal(mine, journal)
  assert.deepEqual(session.decodeJournal(mine, chunks), journal)
  assert.deepEqual(session.decodeJournal(theirs, chunks), journalModule.emptyJournal(), 'another visitor\'s journal is ignored')
  const tampered = [chunks[0].slice(0, -3) + (chunks[0].endsWith('AAA') ? 'BBB' : 'AAA'), ...chunks.slice(1)]
  assert.deepEqual(session.decodeJournal(mine, tampered), journalModule.emptyJournal(), 'an edited journal is ignored')
  assert.deepEqual(session.decodeJournal(mine, []), journalModule.emptyJournal())
}))

test('a journal over the cookie budget is not encoded', inDemo(() => {
  const workspace = session.newWorkspace()
  const big = { v: 1, n: 4000, e: Array.from({ length: 4000 }, (_, i) => ({ t: 'public.costs', k: { id: crypto.randomUUID() }, r: { note: crypto.randomUUID() + i }, f: true, b: true, s: i })) }
  assert.equal(session.encodeJournal(workspace, big), null)
  assert.equal(session.journalFits(workspace, big), false)
}))

test('access tokens are valid only for their workspace and sign-in generation, and expire', inDemo(() => {
  const now = Date.now()
  const workspace = session.newWorkspace(now)
  const user = session.userObject({ id: accounts.DEMO_ROLES.member.id, email: 'jordan@example.test', email_confirmed_at: null, last_sign_in_at: null,
    created_at: null, updated_at: null, raw_app_meta_data: null, raw_user_meta_data: null })
  const issued = session.issueSession(workspace, user, guard.DEMO_SUPABASE_URL, now)
  const claims = session.verifyAccessToken(issued.access_token, workspace, now)
  assert.equal(claims?.sub, accounts.DEMO_ROLES.member.id)
  assert.equal(claims?.role, 'authenticated')
  assert.deepEqual(claims?.amr.map((m) => m.method), ['password'], 'an ordinary sign-in, as the primary-credential rule expects')
  assert.equal(session.verifyAccessToken(issued.access_token, { ...workspace, gen: workspace.gen + 1 }, now), null, 'signed out')
  assert.equal(session.verifyAccessToken(issued.access_token, session.newWorkspace(now), now), null, 'another visitor')
  assert.equal(session.verifyAccessToken(issued.access_token, workspace, now + (session.ACCESS_TOKEN_TTL_S + 1) * 1000), null, 'expired')
  const [header, body] = issued.access_token.split('.')
  const promoted = Buffer.from(JSON.stringify({ ...claims, sub: accounts.DEMO_ROLES.admin.id })).toString('base64url')
  assert.equal(session.verifyAccessToken(`${header}.${promoted}.${issued.access_token.split('.')[2]}`, workspace, now), null, 'edited claims')
  const none = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')
  assert.equal(session.verifyAccessToken(`${none}.${body}.`, workspace, now), null, 'unsigned token')
  assert.deepEqual(session.verifyRefreshToken(issued.refresh_token, workspace, now)?.userId, accounts.DEMO_ROLES.member.id)
  assert.equal(session.verifyRefreshToken(issued.refresh_token, { ...workspace, gen: 1 }, now), null)
  assert.equal(session.verifyRefreshToken(issued.refresh_token.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')), workspace, now), null)
}))

test('no session lives longer than its workspace', inDemo(() => {
  const created = Date.now() - session.WORKSPACE_TTL_MS + 60_000
  const workspace = session.newWorkspace(created)
  const user = session.userObject({ id: accounts.DEMO_ROLES.admin.id, email: null, email_confirmed_at: null, last_sign_in_at: null,
    created_at: null, updated_at: null, raw_app_meta_data: null, raw_user_meta_data: null })
  const issued = session.issueSession(workspace, user, guard.DEMO_SUPABASE_URL)
  assert.ok(issued.expires_in <= 60)
}))

test('signing fails closed without a configured secret', () => {
  withEnv({}, () => assert.throws(() => session.encodeWorkspace(session.newWorkspace()), /DEMO_SESSION_SECRET/))
})

// --- journal semantics --------------------------------------------------------------------------------------------

const PK = { 'public.rsvps': ['id'], 'public.costs': ['id'], 'private.audit_events': ['id'] }
const change = (table, op, oldRow, newRow) => ({ schema: table.split('.')[0], table: table.split('.')[1], op, old: oldRow, new: newRow })

test('the journal keeps net changes: inserts, patches of baseline rows, and deletions', () => {
  let j = journalModule.emptyJournal()
  j = journalModule.mergeChanges(j, [change('public.rsvps', 'U', { id: 1, status: 'maybe', note: 'x' }, { id: 1, status: 'going', note: 'x' })], PK)
  assert.deepEqual(j.e.map(({ t, k, r, f, b }) => ({ t, k, r, f, b })), [{ t: 'public.rsvps', k: { id: 1 }, r: { status: 'going' }, f: false, b: false }])
  j = journalModule.mergeChanges(j, [change('public.costs', 'I', null, { id: 'c1', amount: 5 })], PK)
  j = journalModule.mergeChanges(j, [change('public.costs', 'D', { id: 'c1', amount: 5 }, null)], PK)
  assert.equal(j.e.some((e) => e.t === 'public.costs'), false, 'a row born and deleted in the journal is forgotten')
  j = journalModule.mergeChanges(j, [change('public.rsvps', 'D', { id: 1, status: 'going', note: 'x' }, null)], PK)
  assert.deepEqual(j.e.find((e) => e.t === 'public.rsvps')?.r, null, 'a deleted baseline row is recorded as deleted')
})

test('when the budget is reached, only evictable history is dropped, oldest first; otherwise the change is refused', () => {
  let j = journalModule.emptyJournal()
  for (let i = 0; i < 5; i++) j = journalModule.mergeChanges(j, [change('private.audit_events', 'I', null, { id: i })], PK)
  j = journalModule.mergeChanges(j, [change('public.costs', 'I', null, { id: 'keep' })], PK)
  const fitted = journalModule.fitJournal(j, new Set(['private.audit_events']), (x) => x.e.length <= 3)
  assert.deepEqual(fitted.e.map((e) => e.k.id), [3, 4, 'keep'])
  assert.equal(journalModule.fitJournal(j, new Set(), (x) => x.e.length <= 3), null)
})

// --- network guard ------------------------------------------------------------------------------------------------

test('the demo server refuses every outbound request', async () => {
  const target = { fetch: async () => new Response('reached') }
  network.installDemoNetworkGuard(target)
  for (const url of ['https://api.resend.com/emails', 'https://itunes.apple.com/search?term=x', 'https://example.supabase.co/rest/v1/x', 'http://localhost:1234/']) {
    await assert.rejects(target.fetch(url), new RegExp(network.DEMO_NETWORK_DISABLED), url)
  }
  await assert.rejects(target.fetch(new Request('https://accounts.spotify.com/api/token')), /disabled/)
  assert.equal(await (await target.fetch('data:text/plain,ok')).text(), 'reached')
  network.installDemoNetworkGuard(target)
  await assert.rejects(target.fetch('https://example.com'), /disabled/, 'installing twice keeps one guard')
})

test('a server action redirect is answered without the network, so Next sends the redirect to the browser (PRA-008)', async () => {
  let reached = 0
  const target = { fetch: async () => { reached++; return new Response('reached') } }
  network.installDemoNetworkGuard(target)
  // What Next sends after redirect('/auth/login') in a server action (Sign out): a GET for the page, with its RSC header.
  const redirect = await target.fetch(new URL('https://show-tracker.example/auth/login?_rsc=abc'), { method: 'GET', headers: new Headers({ rsc: '1' }), next: { internal: 1 } })
  assert.equal(redirect.status, 204)
  assert.equal(redirect.headers.get('content-type'), null, 'not the RSC payload Next would stream')
  assert.equal(reached, 0, 'nothing leaves the process')
  // Only that shape: a page fetch without the RSC header, an action call or any other method is still refused.
  await assert.rejects(target.fetch('https://show-tracker.example/auth/login'), /disabled/)
  await assert.rejects(target.fetch('https://example.com/', { method: 'POST', headers: { rsc: '1' } }), /disabled/)
  await assert.rejects(target.fetch('https://example.com/', { headers: { rsc: '1', 'next-action': 'x' } }), /disabled/)
  await assert.rejects(target.fetch(new Request('https://example.com/', { method: 'PUT', headers: { rsc: '1' } })), /disabled/)
  assert.equal(reached, 0)
})

// --- accounts ------------------------------------------------------------------------------------------------------

test('the chooser\'s accounts are the seed\'s member and administrator', () => {
  assert.equal(accounts.DEMO_ROLES.member.id, seed.DEMO_ACCOUNTS.member)
  assert.equal(accounts.DEMO_ROLES.admin.id, seed.DEMO_ACCOUNTS.admin)
  assert.equal(accounts.isDemoRole('member'), true)
  assert.equal(accounts.isDemoRole('admin'), true)
  for (const value of ['superuser', 'service_role', '', null, undefined, ['admin']]) assert.equal(accounts.isDemoRole(value), false)
})
