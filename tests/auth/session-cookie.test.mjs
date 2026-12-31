// SEC-033: the ordinary Supabase session cookie (`sb-<ref>-auth-token`, its `.0`/`.1` chunks and the sign-in code verifier)
// carries `Secure` in a production build, which every hosted deployment is, and keeps HttpOnly, SameSite=Lax, path `/` and
// the library's lifetime. `next dev` over plain HTTP is unchanged. Everything runs through the real @supabase/ssr and auth-js
// against a synthetic Auth server answered inside this process (no network): the proxy's refresh, its copy of refreshed
// cookies onto a later response, its removal of a dead session (chunks included), and the server client's password sign-in,
// sign-out, OAuth start and code exchange. Synthetic identities only.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import '../helpers/app/load-app-typescript.mjs'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'

globalThis.sessionCookieJar = new Map()
globalThis.sessionCookieWrites = []
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      'server-only': '',
      // A browser's cookie jar for server code: what the request carried, and every write the response would send.
      'next/headers': `export const cookies = async () => ({
        getAll: () => [...globalThis.sessionCookieJar].map(([name, value]) => ({ name, value })),
        get: (name) => globalThis.sessionCookieJar.has(name) ? { name, value: globalThis.sessionCookieJar.get(name) } : undefined,
        set: (name, value, options = {}) => {
          globalThis.sessionCookieWrites.push({ name, value, options })
          if (value === '' || options.maxAge === 0) globalThis.sessionCookieJar.delete(name)
          else globalThis.sessionCookieJar.set(name, value)
        },
      })`,
    }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})

const { updateSession } = await import('../../lib/supabase/proxy.ts')
const { createSupabaseServerClient } = await import('../../lib/supabase/server.ts')
const { NextRequest } = await import('next/server.js')

const API = 'http://localhost:54321'
const COOKIE = 'sb-localhost-auth-token' // @supabase/ssr's storage key for http://localhost:54321
const LIFETIME = 400 * 24 * 60 * 60 // seconds; @supabase/ssr sets it on every write
const MEMBER = '7d1f2c4e-0000-4000-8000-00000000a033'
const OTHER = '7d1f2c4e-0000-4000-8000-00000000b033'

const b64url = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url')
const now = () => Math.floor(Date.now() / 1000)
const jwt = (exp) => [b64url({ alg: 'HS256', typ: 'JWT' }), b64url({
  sub: MEMBER, aud: 'authenticated', role: 'authenticated', email: 'member@example.test', exp, iat: exp - 3600,
  is_anonymous: false, aal: 'aal1', amr: [{ method: 'password', timestamp: exp - 3600 }], session_id: 'synthetic-session',
}), b64url('synthetic-signature')].join('.')
const user = (metadata = {}) => ({
  id: MEMBER, aud: 'authenticated', role: 'authenticated', email: 'member@example.test', is_anonymous: false,
  app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: { profile_setup_complete: true, ...metadata },
  created_at: '2026-01-01T00:00:00Z',
})
// `large`: a session stored in exactly two chunks (@supabase/ssr splits at 3,180 characters; checked below).
const session = ({ expired = false, large = false, refresh = 'synthetic-refresh-next' } = {}) => {
  const exp = expired ? now() - 600 : now() + 3600
  return {
    access_token: jwt(exp), token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: refresh,
    user: user(large ? { note: 'x'.repeat(2400) } : {}),
  }
}
const encoded = (value) => `base64-${b64url(value)}`

test('SEC-033 fixtures: the large session needs two chunks and the small one none', () => {
  assert.ok(encoded(session({ large: true })).length > 3180 && encoded(session({ large: true })).length <= 6360)
  assert.ok(encoded(session()).length <= 3180)
})

/** The synthetic Auth and REST server. `refresh` decides how a refresh-token grant is answered. */
function fakeSupabase({ refresh = 'ok', large = false } = {}) {
  const calls = []
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url)
    const method = init.method ?? (typeof input === 'string' ? 'GET' : input.method)
    if (url.origin !== API) throw new Error(`unexpected request to ${url.origin}`)
    calls.push(`${method} ${url.pathname}${url.search}`)
    const grant = url.searchParams.get('grant_type')
    if (url.pathname === '/auth/v1/token' && grant === 'refresh_token') {
      return refresh === 'ok' ? json(200, session({ large }))
        : json(400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' })
    }
    if (url.pathname === '/auth/v1/token' && (grant === 'password' || grant === 'pkce')) return json(200, session({ large }))
    if (url.pathname === '/auth/v1/user') return json(200, user())
    if (url.pathname === '/auth/v1/logout') return new Response(null, { status: 204 })
    if (url.pathname === '/rest/v1/profiles') {
      const row = { theme_id: null, appearance_mode: 'dark' }
      const accept = new Headers(init.headers).get('accept') ?? ''
      return json(200, accept.includes('vnd.pgrst.object') ? row : [row])
    }
    return json(404, { message: 'not found' })
  }
  return { calls, fetch }
}

async function withEnvironment(nodeEnv, supabase, run) {
  const saved = { fetch: globalThis.fetch, env: { ...process.env } }
  Object.assign(process.env, {
    NODE_ENV: nodeEnv,
    NEXT_PUBLIC_SUPABASE_URL: API,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_fixturefixturefixture',
  })
  globalThis.fetch = supabase.fetch
  const warn = console.warn
  console.warn = () => {} // auth-js reminds server code not to trust the stored user; these tests verify with getUser
  try { return await run() } finally {
    console.warn = warn
    globalThis.fetch = saved.fetch
    for (const name of Object.keys(process.env)) if (!(name in saved.env)) delete process.env[name]
    Object.assign(process.env, saved.env)
  }
}

/** Set-Cookie headers of a response as { name, value, attributes } with lower-cased attribute names. */
function setCookies(response) {
  return response.headers.getSetCookie().map((header) => {
    const [pair, ...rest] = header.split(/;\s*/)
    const at = pair.indexOf('=')
    const attributes = Object.fromEntries(rest.map((part) => {
      const [key, ...value] = part.split('=')
      return [key.toLowerCase(), value.length ? value.join('=') : true]
    }))
    return { name: pair.slice(0, at), value: pair.slice(at + 1), attributes }
  })
}

const isSessionCookie = (name) => name === COOKIE || name.startsWith(`${COOKIE}.`) || name.startsWith(`${COOKIE}-`)

/** Every session cookie write in `list` has exactly the expected attributes for the build. */
function assertSessionAttributes(list, { secure, removed }) {
  const writes = list.filter(({ name }) => isSessionCookie(name))
  assert.ok(writes.length > 0, 'at least one session cookie was written')
  for (const { name, value, attributes } of writes) {
    const removal = value === '' || attributes['max-age'] === '0'
    assert.equal(removal, removed.includes(name), `${name}: ${removal ? 'removed' : 'written'} as expected`)
    assert.equal(attributes.path, '/', `${name}: path`)
    assert.equal(String(attributes.samesite).toLowerCase(), 'lax', `${name}: SameSite`)
    assert.equal(attributes.httponly, true, `${name}: HttpOnly`)
    assert.equal(attributes.secure === true, secure, `${name}: Secure ${secure ? 'present' : 'absent'}`)
    assert.equal(attributes['max-age'], removal ? '0' : String(LIFETIME), `${name}: lifetime`)
  }
  return writes
}

const requestWith = (path, cookies) => new NextRequest(`http://localhost:3000${path}`, {
  headers: { cookie: Object.entries(cookies).map(([name, value]) => `${name}=${value}`).join('; ') },
})

/** An expired session the browser holds in two chunks, as @supabase/ssr stores a large one. */
function expiredChunks() {
  const value = encoded(session({ expired: true, large: true, refresh: 'synthetic-refresh-old' }))
  const half = Math.ceil(value.length / 2)
  return { [`${COOKIE}.0`]: value.slice(0, half), [`${COOKIE}.1`]: value.slice(half) }
}

for (const [build, secure] of [['production', true], ['development', false]]) {
  test(`SEC-033 proxy (${build}): a refreshed session is written ${secure ? 'with' : 'without'} Secure and its stale chunks are removed the same way`, async () => {
    const supabase = fakeSupabase()
    const response = await withEnvironment(build, supabase, () => updateSession(requestWith('/api/profile', expiredChunks())))
    assert.equal(response.headers.get('x-middleware-next'), '1', 'the refreshed member reaches the route')
    assert.ok(supabase.calls.includes('POST /auth/v1/token?grant_type=refresh_token'), 'the session was refreshed')
    const writes = assertSessionAttributes(setCookies(response), { secure, removed: [`${COOKIE}.0`, `${COOKIE}.1`] })
    assert.deepEqual(writes.map(({ name }) => name).sort(), [COOKIE, `${COOKIE}.0`, `${COOKIE}.1`])
    assert.match(response.headers.get('cache-control') ?? '', /no-store/, 'a response that writes the session is never cached')
  })

  test(`SEC-033 proxy (${build}): refreshed cookies copied onto the appearance response keep their attributes`, async () => {
    const supabase = fakeSupabase({ large: true })
    const stale = `v1:${OTHER}:-:light` // another member's appearance cookie: the proxy replaces it and copies the cookies over
    const response = await withEnvironment(build, supabase, () => updateSession(requestWith('/shows', {
      ...expiredChunks(), 'st-username': `v2:${MEMBER}`, 'show-tracker-appearance': stale,
    })))
    assert.equal(response.headers.get('x-middleware-next'), '1')
    const all = setCookies(response)
    assertSessionAttributes(all, { secure, removed: [] })
    assert.deepEqual(all.filter(({ name }) => isSessionCookie(name)).map(({ name }) => name).sort(), [`${COOKIE}.0`, `${COOKIE}.1`])
    const appearance = all.find(({ name }) => name === 'show-tracker-appearance')
    assert.equal(decodeURIComponent(appearance?.value ?? ''), `v1:${MEMBER}:-:dark`, 'the appearance cookie was replaced on the same response')
  })

  test(`SEC-033 proxy (${build}): a session the Auth server refuses is removed, every chunk, ${secure ? 'with' : 'without'} Secure`, async () => {
    const supabase = fakeSupabase({ refresh: 'revoked' })
    const page = await withEnvironment(build, supabase, () => updateSession(requestWith('/shows', expiredChunks())))
    assert.equal(page.status, 307)
    assert.match(page.headers.get('location') ?? '', /\/auth\/login\?next=%2Fshows$/)
    assertSessionAttributes(setCookies(page), { secure, removed: [`${COOKIE}.0`, `${COOKIE}.1`] })

    const api = await withEnvironment(build, fakeSupabase({ refresh: 'revoked' }), () => updateSession(requestWith('/api/profile', expiredChunks())))
    assert.equal(api.status, 401)
    assertSessionAttributes(setCookies(api), { secure, removed: [`${COOKIE}.0`, `${COOKIE}.1`] })
  })

  test(`SEC-033 server client (${build}): sign-in, sign-out, OAuth start and code exchange write the session cookie ${secure ? 'with' : 'without'} Secure`, async () => {
    const jar = globalThis.sessionCookieJar
    const writes = globalThis.sessionCookieWrites
    const asList = () => writes.splice(0).map(({ name, value, options }) => ({
      name, value,
      attributes: {
        path: options.path, samesite: options.sameSite, httponly: options.httpOnly === true, secure: options.secure === true,
        'max-age': options.maxAge === undefined ? undefined : String(options.maxAge),
      },
    }))
    jar.clear()
    writes.length = 0
    await withEnvironment(build, fakeSupabase({ large: true }), async () => {
      // Password sign-in (the login action): a large session is stored in two chunks.
      const signIn = await (await createSupabaseServerClient()).auth.signInWithPassword({ email: 'member@example.test', password: 'synthetic-password-1' })
      assert.equal(signIn.error, null)
      const stored = assertSessionAttributes(asList(), { secure, removed: [] })
      assert.deepEqual(stored.map(({ name }) => name).sort(), [`${COOKIE}.0`, `${COOKIE}.1`])

      // Sign-out (the sign-out action): both chunks are removed with the same attributes.
      assert.equal((await (await createSupabaseServerClient()).auth.signOut()).error, null)
      assertSessionAttributes(asList(), { secure, removed: [`${COOKIE}.0`, `${COOKIE}.1`] })
      assert.deepEqual([...jar.keys()].filter(isSessionCookie), [])

      // OAuth start (startOAuth): the code verifiers (the fixed key, this flow's slot and the flow index) are session
      // cookies too.
      const oauth = await (await createSupabaseServerClient()).auth.signInWithOAuth({
        provider: 'google', options: { redirectTo: 'https://show-tracker.test/auth/callback', skipBrowserRedirect: true },
      })
      assert.equal(oauth.error, null)
      const verifiers = assertSessionAttributes(asList(), { secure, removed: [] })
      const fixedVerifier = `${COOKIE}-code-verifier`
      assert.ok(verifiers.some(({ name }) => name === fixedVerifier) && verifiers.every(({ name }) => name.endsWith('code-verifier')))

      // Code exchange (the OAuth callback, which passes no flow id): the session is written and the fixed verifier removed,
      // all with the same attributes. The library keeps this flow's slot and index until sign-out (below).
      const exchange = await (await createSupabaseServerClient()).auth.exchangeCodeForSession('synthetic-code')
      assert.equal(exchange.error, null)
      const final = assertSessionAttributes(asList(), { secure, removed: [fixedVerifier] })
      assert.deepEqual(final.filter(({ value }) => value !== '').map(({ name }) => name).sort(), [`${COOKIE}.0`, `${COOKIE}.1`])
      assert.equal(jar.has(fixedVerifier), false)

      // Sign-out after an OAuth sign-in removes the session and every verifier left, with the same attributes.
      const left = [...jar.keys()].filter(isSessionCookie).sort()
      assert.equal((await (await createSupabaseServerClient()).auth.signOut()).error, null)
      const removals = assertSessionAttributes(asList(), { secure, removed: left })
      assert.deepEqual([...new Set(removals.map(({ name }) => name))].sort(), left)
      assert.deepEqual([...jar.keys()].filter(isSessionCookie), [])
    })
  })
}

test('SEC-033 call sites: only the reviewed clients write Supabase cookies, and each sets Secure in production', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url))
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (/\.(ts|tsx)$/.test(entry)) files.push(path)
    }
  }
  for (const dir of ['app', 'components', 'lib']) walk(join(root, dir))
  files.push(join(root, 'proxy.ts'))
  const source = (path) => readFileSync(path, 'utf8')
  const using = (pattern) => files.filter((path) => pattern.test(source(path))).map((path) => relative(root, path).replaceAll('\\', '/')).sort()

  assert.deepEqual(using(/\bcreateServerClient\(/), ['lib/accounts/connecting.server.ts', 'lib/supabase/link-session.ts', 'lib/supabase/proxy.ts', 'lib/supabase/server.ts'])
  assert.match(source(join(root, 'lib/accounts/connecting.server.ts')), /setAll: \(\) => \{\} \}/, 'the client that receives a connection writes no cookie')
  for (const path of ['lib/supabase/proxy.ts', 'lib/supabase/server.ts']) {
    assert.match(source(join(root, path)), /cookieOptions: sessionCookieOptions\(\)/, `${path} uses the shared session cookie attributes`)
  }
  assert.match(source(join(root, 'lib/supabase/link-session.ts')), /secure: process\.env\.NODE_ENV === 'production'/, 'the recovery cookie is Secure in production')
  // The browser client could not set HttpOnly; nothing imports it, so it writes no cookie.
  assert.deepEqual(using(/\bcreateBrowserClient\(/), ['lib/supabase/client.ts'])
  assert.deepEqual(using(/['"]@\/lib\/supabase\/client['"]/), [])
  assert.deepEqual(using(/from ['"]\.\/client['"]/).filter((path) => path.startsWith('lib/supabase/')), [], "lib/journal has a client.ts of its own")
})
