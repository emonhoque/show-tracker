// An old tab never acts as the member who signed in after it (DR-554): the proxy refuses every request of a page that was made for somebody
// else, whatever the browser knows, and what changes an account asks the page to say whose it is. The real proxy with the real Supabase
// client library; only the network is replaced. Synthetic members.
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

const ANN = '30000000-0000-4000-8000-0000000000a1', BEN = '30000000-0000-4000-8000-0000000000b2'
const COOKIE = 'sb-localhost-auth-token', NAME = 'x-show-tracker-member', REFUSED = 'x-show-tracker-other-member'
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)
const session = (userId, refresh, seconds) => ({
  access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: userId, exp: now() + seconds, iat: now(), amr: [{ method: 'password', timestamp: 1 }], user_metadata: { profile_setup_complete: true } })}.${Buffer.from(refresh).toString('base64url')}`,
  token_type: 'bearer', expires_in: seconds, expires_at: now() + seconds, refresh_token: refresh, user: { id: userId },
})
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' } })

function network(t) {
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input))
    if (url.pathname === '/auth/v1/token') { const [owner] = JSON.parse(init.body).refresh_token.split(':'); return json(200, session(owner, `${owner}:next`, 3600)) }
    if (url.pathname === '/auth/v1/user') return json(200, { id: JSON.parse(Buffer.from(new Headers(init.headers).get('authorization').slice(7).split('.')[1], 'base64url')).sub, user_metadata: { profile_setup_complete: true } })
    return json(200, [])
  })
}
/** A request with the cookies of `signedIn`, from a page made for `page`. */
async function ask(path, { signedIn, page, method = 'POST', seconds = 3600, headers = {} }) {
  const cookie = signedIn ? [`${COOKIE}=base64-${encode(session(signedIn, `${signedIn}:first`, seconds))}`, `st-username=v2:${signedIn}`].join('; ') : ''
  const response = await updateSession(new NextRequest(`http://localhost${path}`, { method, headers: { cookie, ...(page ? { [NAME]: page } : {}), ...headers } }))
  // A request that goes on to the application is the proxy's own "next" answer.
  return { response, status: response.status, passes: response.headers.get('x-middleware-next') === '1', cookies: response.headers.getSetCookie() }
}

test('a change from the page of the last member is refused before anything runs, and the present member stays signed in', async (t) => {
  network(t)
  for (const [path, method, headers] of [
    ['/api/rsvp', 'POST'], ['/api/costs/1', 'DELETE'], ['/api/profile', 'PATCH'], ['/api/admin/access', 'PATCH'],
    ['/profile/settings/account', 'POST', { 'next-action': '40aa' }], ['/auth/setup-profile', 'POST', { 'next-action': '40bb' }],
  ]) {
    const { response, status, passes, cookies } = await ask(path, { signedIn: BEN, page: ANN, method, headers })
    assert.deepEqual([status, passes, response.headers.get(REFUSED)], [412, false, '1'], path)
    assert.equal((await response.json()).code, 'other_member')
    assert.ok(!cookies.some((line) => line.startsWith(COOKIE)), 'the session is not touched')
    assert.match(response.headers.get('cache-control'), /no-store/)
  }
})

test('neither does such a page read the present member\'s answers or pages into itself', async (t) => {
  network(t)
  for (const path of ['/api/costs/summary', '/shows?_rsc=1']) assert.equal((await ask(path, { signedIn: BEN, page: ANN, method: 'GET' })).status, 412, path)
})

test('the member\'s own page goes on, and so does a request that names nobody', async (t) => {
  network(t)
  for (const page of [BEN, undefined]) for (const [path, method] of [['/api/rsvp', 'POST'], ['/shows', 'GET']]) {
    assert.equal((await ask(path, { signedIn: BEN, page, method })).passes, true, `${page} ${path}`)
  }
})

test('a session that had to be renewed for the refusal is stored, or the present member would lose it', async (t) => {
  network(t)
  const { status, cookies } = await ask('/api/rsvp', { signedIn: BEN, page: ANN, seconds: -60 })
  assert.equal(status, 412)
  assert.ok(cookies.some((line) => line.startsWith(COOKIE) && line.includes('=base64-')))
})

test('the name grants nothing: without a session the answer is the same as ever', async (t) => {
  network(t)
  assert.equal((await ask('/api/rsvp', { signedIn: null, page: ANN })).status, 401)
  const page = await ask('/shows', { signedIn: null, page: ANN, method: 'GET' })
  assert.match(page.response.headers.get('location'), /\/auth\/login/)
})

test('everything that changes an account or hands out its data asks whose page it is, before it acts', () => {
  const source = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
  for (const [path, before] of [
    ['app/auth/email-change.ts', 'auth.updateUser({ email'], ['app/api/profile/export/route.ts', "rpc('begin_personal_export')"],
    ['app/profile/settings/registration/actions.ts', "rpc('admin_remove_member'"], ['app/api/admin/access/route.ts', "rpc('set_admin_permissions'"],
  ]) {
    const text = source(path), asked = text.indexOf('await pageNames(')
    assert.ok(asked > 0 && asked < text.indexOf(before), path)
  }
})
