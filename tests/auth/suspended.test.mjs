// A suspended member is told so (DEC-1073): Supabase Auth answers `user_banned` to everything of theirs, and the application passes that on as
// a state of its own, never as "signed out" and never in a circle between the sign-in page and Home. The real proxy with the real Supabase
// client library; only the network is replaced, with the answers of Auth v2.200.0. Synthetic members.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixturefixturefixture'
process.env.SUPABASE_URL = 'http://localhost:54321'
process.env.SUPABASE_SECRET_KEY = 'sb_secret_fixturefixturefixturefixture'
registerHooks({ resolve: (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context) })
const { updateSession } = await import('../../lib/supabase/proxy.ts')
const { NextRequest } = await import('next/server')

const ANN = '30000000-0000-4000-8000-0000000000a1', COOKIE = 'sb-localhost-auth-token', HEADER = 'x-show-tracker-account'
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)
const cookieOf = (seconds) => {
  const token = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: ANN, exp: now() + seconds, iat: now(), amr: [{ method: 'password', timestamp: 1 }], user_metadata: { profile_setup_complete: true } })}.c2ln`
  return `${COOKIE}=base64-${encode({ access_token: token, token_type: 'bearer', expires_in: seconds, expires_at: now() + seconds, refresh_token: 'first', user: { id: ANN } })}; st-username=v2:${ANN}`
}
const banned = (status, message) => new Response(JSON.stringify({ code: 'user_banned', message }), { status, headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' } })
const network = (t) => t.mock.method(globalThis, 'fetch', async (input) => {
  const { pathname } = new URL(String(input instanceof Request ? input.url : input))
  if (pathname === '/auth/v1/token') return banned(400, 'Invalid Refresh Token: User Banned')
  return pathname === '/auth/v1/user' ? banned(403, 'User is banned') : Response.json([])
})
const ask = (path, { seconds = 3600, method = 'GET', signedIn = true } = {}) =>
  updateSession(new NextRequest(`http://localhost${path}`, { method, headers: signedIn ? { cookie: cookieOf(seconds) } : {} }))
const where = (response) => response.headers.get('location') && new URL(response.headers.get('location')).pathname

test('whoever has to renew the session is told, on a page and in an answer', async (t) => {
  network(t)
  const page = await ask('/shows', { seconds: -60 })
  assert.deepEqual([page.status, where(page)], [307, '/auth/suspended'])
  for (const method of ['GET', 'POST']) {
    const answer = await ask('/api/rsvp', { seconds: -60, method })
    assert.deepEqual([answer.status, answer.headers.get(HEADER), (await answer.json()).code], [403, 'suspended', 'suspended'])
    assert.match(answer.headers.get('cache-control'), /no-store/)
  }
})

test('the sign-in page leads to the page that says so, and that one leads nowhere', async (t) => {
  network(t)
  for (const path of ['/auth/login', '/auth/signup?token=x']) assert.equal(where(await ask(path)), '/auth/suspended', path)
  for (const seconds of [3600, -60]) assert.equal((await ask('/auth/suspended', { seconds })).headers.get('x-middleware-next'), '1', `${seconds}`)
  assert.equal((await ask('/auth/login', { signedIn: false })).headers.get('x-middleware-next'), '1', 'somebody without a session signs in as ever')
})

test('the sign-in form does not repeat what Auth says of a suspended account, which it says after a wrong password too', () => {
  const source = readFileSync(new URL('../../app/auth/actions.ts', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /user_banned|isSuspension/)
  assert.match(source, /if \(error\) return signInFailed\r?\n/)
})

test('codes to appeal are limited for one home, however its IPv6 address is written, and an IPv4 address counts whole', async () => {
  const { networkOf } = await import('../../lib/accounts/network.ts')
  const home = '2001:db8:12'
  for (const address of ['2001:db8:12:ff00:1:2:3:4', '2001:0DB8:0012:0001::a', '2001:db8:12::1', ' 2001:db8:12:ffff:: ']) assert.equal(networkOf(address), home, address)
  assert.notEqual(networkOf('2001:db8:13::1'), home)
  assert.equal(networkOf('2001:db8::a:b'), '2001:db8:0')
  assert.equal(networkOf('::1'), '0:0:0')
  assert.equal(networkOf('::ffff:203.0.113.9'), networkOf('203.0.113.9'))
  assert.notEqual(networkOf('203.0.113.9'), networkOf('203.0.113.8'))
  assert.equal(networkOf(''), '')
})
