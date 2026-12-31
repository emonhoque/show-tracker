// Renewing an expired session (SEC-050): only an answer from Auth signs a member out. The real proxy with the real Supabase client
// library; only the network is replaced, by an Auth server that rotates tokens as Supabase Auth does.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixturefixturefixture'
process.env.SUPABASE_URL = 'http://localhost:54321'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_fixturefixturefixturefixture'
registerHooks({ resolve: (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context) })
const { updateSession } = await import('../../lib/supabase/proxy.ts')
const { sessionRenewal } = await import('../../lib/supabase/session-renewal.ts')
const { NextRequest } = await import('next/server')

const ALICE = '30000000-0000-4000-8000-0000000000a1', BOB = '30000000-0000-4000-8000-0000000000b2'
const COOKIE = 'sb-localhost-auth-token'
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)
const session = (userId, refresh, seconds) => ({
  access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: userId, exp: now() + seconds, iat: now(), amr: [{ method: 'password', timestamp: 1 }], user_metadata: { profile_setup_complete: true } })}.${Buffer.from(refresh).toString('base64url')}`,
  token_type: 'bearer', expires_in: seconds, expires_at: now() + seconds, refresh_token: refresh, user: { id: userId },
})
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' } })
const BUSY = () => json(409, { code: 'conflict', message: 'Too many concurrent token refresh requests on the same session or refresh token' })
const GONE = () => json(400, { code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found' })

/** `renewals`: what the first renewals are answered with, before Auth gives the session. */
function auth(t, { renewals = [], user } = {}) {
  const seen = { renewals: 0, users: 0 }
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.pathname === '/auth/v1/token') {
      seen.renewals++
      const refused = renewals.shift()
      if (refused) return refused()
      const { refresh_token: refresh } = JSON.parse(init.body)
      const [owner] = refresh.split(':')
      return json(200, session(owner, `${owner}:next`, 3600))
    }
    if (url.pathname === '/auth/v1/user') {
      seen.users++
      if (user) return user()
      const token = new Headers(init.headers).get('authorization').slice(7)
      return json(200, { id: JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sub, user_metadata: { profile_setup_complete: true } })
    }
    return json(200, [])
  })
  return seen
}

async function ask(path, { member = ALICE, seconds = -60, method = 'GET' } = {}) {
  const cookie = [`${COOKIE}=base64-${encode(session(member, `${member}:first`, seconds))}`, `st-username=v2:${member}`].join('; ')
  const response = await updateSession(new NextRequest(`http://localhost${path}`, { headers: { cookie }, method }))
  const set = response.headers.getSetCookie().filter((line) => line.startsWith(COOKIE))
  const kept = set.find((line) => line.includes('=base64-'))
  return {
    status: response.status, location: response.headers.get('location'), response,
    deleted: set.some((line) => /Max-Age=0/i.test(line)) && !kept,
    session: kept && JSON.parse(Buffer.from(decodeURIComponent(kept.split(';')[0].split('=base64-')[1]), 'base64url')),
  }
}

test('many requests at once with an expired session: Auth is busy for some of them, and nobody is signed out', async (t) => {
  const seen = auth(t, { renewals: Array.from({ length: 6 }, () => BUSY) })
  const paths = ['/', '/shows', '/api/shows/past', '/api/notifications', '/profile', '/api/profile', '/music', '/api/goals']
  const replies = await Promise.all(paths.map((path) => ask(path)))
  for (const [i, reply] of replies.entries()) {
    assert.deepEqual([reply.status, reply.location, reply.deleted], [200, null, false], paths[i])
    assert.equal(reply.session.refresh_token, `${ALICE}:next`, 'the renewed session is stored')
  }
  assert.equal(seen.renewals, paths.length + 6)
})

test('two members renewing at the same moment each get their own session only', async (t) => {
  auth(t, { renewals: [BUSY, BUSY, BUSY] })
  const members = [ALICE, BOB, ALICE, BOB]
  const replies = await Promise.all(members.map((member) => ask('/shows', { member })))
  replies.forEach((reply, i) => {
    assert.equal(reply.session.user.id, members[i])
    assert.equal(reply.session.refresh_token, `${members[i]}:next`)
  })
})

test('Auth does not decide: nobody is let in, and nobody is signed out', async (t) => {
  auth(t, { renewals: Array.from({ length: 4 }, () => () => json(429, { code: 'over_request_rate_limit', message: 'rate limit' })) })
  const api = await ask('/api/shows/past')
  assert.deepEqual([api.status, api.deleted, api.session], [503, false, undefined])
  assert.match((await api.response.json()).error, /could not be checked/)
  const page = await ask('/shows?tab=past')
  assert.deepEqual([page.status, page.location, page.deleted], [503, null, false])
  assert.match(await page.response.text(), /does not sign you out/)
  for (const reply of [api, page]) assert.deepEqual([reply.response.headers.get('cache-control'), reply.response.headers.getSetCookie()], ['private, no-store', []])
  const write = await ask('/api/rsvp', { method: 'POST' })
  assert.equal(write.status, 503, 'nothing is written either')
  const open = await ask('/auth/login')
  assert.deepEqual([open.status, open.location, open.deleted], [200, null, false], 'a page for everybody opens, and the session stays')
})

test('a session that is really over still ends: refused, revoked or used up', async (t) => {
  for (const code of ['refresh_token_not_found', 'refresh_token_already_used', 'session_expired', 'session_not_found', 'user_banned']) {
    const seen = auth(t, { renewals: [() => json(400, { code, message: code }), () => json(400, { code, message: code })] })
    const page = await ask('/shows')
    // A suspended member is told so instead (tests/auth/suspended.test.mjs); the session ends all the same.
    const told = code === 'user_banned'
    assert.deepEqual([page.status, page.location, page.deleted], [307, told ? 'http://localhost/auth/suspended' : 'http://localhost/auth/login?next=%2Fshows', true], code)
    const api = await ask('/api/shows/past')
    assert.deepEqual([api.status, api.deleted], [told ? 403 : 401, true], code)
    assert.equal(seen.renewals, 2, 'a real refusal is not asked again')
    t.mock.restoreAll()
  }
})

test('busy first and refused then: the refusal counts', async (t) => {
  auth(t, { renewals: [BUSY, GONE] })
  const page = await ask('/shows')
  assert.deepEqual([page.status, page.deleted], [307, true])
})

test('a renewal ahead of time that fails changes nothing while the token is good', async (t) => {
  auth(t, { renewals: [() => json(429, { code: 'over_request_rate_limit', message: 'rate limit' })] })
  const page = await ask('/shows', { seconds: 45 })
  assert.deepEqual([page.status, page.location, page.deleted], [200, null, false])
})

test('a good token that could not be checked is no sign-out either; one Auth refuses is', async (t) => {
  auth(t, { user: () => json(503, { message: 'unavailable' }) })
  const waiting = await ask('/api/shows/past', { seconds: 3600 })
  assert.deepEqual([waiting.status, waiting.deleted], [503, false])
  t.mock.restoreAll()
  auth(t, { user: () => json(403, { code: 'bad_jwt', message: 'invalid JWT' }) })
  assert.equal((await ask('/api/shows/past', { seconds: 3600 })).status, 401)
})

// --- The rule by itself -------------------------------------------------------------------------------

const RENEW = 'http://localhost:54321/auth/v1/token?grant_type=refresh_token'
test('a sign-in service that never answers holds no page: the check ends, nobody is let in and nobody is signed out', async (t) => {
  const real = AbortSignal.timeout.bind(AbortSignal), limits = []
  t.mock.method(AbortSignal, 'timeout', (ms) => { limits.push(ms); return real(20) })
  t.mock.method(console, 'error', () => {})
  const alive = setInterval(() => {}, 1000)
  t.after(() => clearInterval(alive))
  const seen = auth(t, { user: () => new Promise(() => {}) })
  for (const path of ['/shows', '/api/shows/past']) {
    const answer = await ask(path, { seconds: 3000 })
    assert.equal(answer.status, 503, path)
    assert.equal(answer.location, null)
    assert.equal(answer.deleted, false, 'the cookies stay')
  }
  assert.equal(seen.renewals, 0)
  assert.ok(seen.users >= 2 && limits.length && limits.every((ms) => ms === 10_000), JSON.stringify(limits))
})

test('server errors and lost connections are repeated within the time given, then reported once as not decided', async () => {
  for (const failure of [async () => json(503, {}), async () => { throw new TypeError('fetch failed') }, BUSY, (_url, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(signal.reason)))]) {
    let calls = 0
    const renewal = sessionRenewal(async (...args) => { calls++; return failure(...args) }, 400)
    const started = Date.now()
    assert.equal((await renewal.fetch(RENEW, { method: 'POST', body: '{}' })).status, 409)
    assert.equal(renewal.unavailable, true)
    assert.ok(Date.now() - started < 700, 'the time given is kept')
    assert.ok(calls >= 1 && calls <= 5, `${calls} calls`)
  }
})

test('it recovers, and everything that is no renewal passes through once and untouched', async () => {
  let calls = 0
  const renewal = sessionRenewal(async () => (++calls < 3 ? json(502, {}) : json(200, { ok: true })))
  assert.equal((await renewal.fetch(RENEW, { method: 'POST' })).status, 200)
  assert.deepEqual([calls, renewal.unavailable], [3, false])
  for (const [url, init] of [['http://localhost:54321/auth/v1/token?grant_type=password', { method: 'POST' }], ['http://localhost:54321/auth/v1/token?grant_type=pkce', { method: 'POST' }], ['http://localhost:54321/auth/v1/user', {}], ['http://localhost:54321/rest/v1/rsvps', { method: 'POST' }]]) {
    const sent = []
    const plain = sessionRenewal(async (...args) => { sent.push(args); return json(503, {}) })
    assert.equal((await plain.fetch(url, init)).status, 503)
    assert.deepEqual([sent.length, sent[0][1], plain.unavailable], [1, init, false], url)
  }
})
