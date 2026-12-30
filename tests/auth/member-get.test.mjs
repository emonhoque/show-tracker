// A member's read-only requests start their reads beside the Auth server's check of the session (lib/supabase/member-get.ts). What
// must hold: nothing is answered before that check has passed, a refused or different session gets nothing, a session that is not an
// ordinary sign-in starts no read at all, and only handlers that read through the member's own session are written this way.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const ME = '0c000000-0000-4000-8000-000000000001'
const OTHER = '0c000000-0000-4000-8000-000000000002'
const stubs = {
  'server-only': '',
  'next/headers': 'export const cookies = async () => ({ getAll: () => [], set() {} })',
  '@supabase/ssr': 'export const createServerClient = () => globalThis.memberGetClient()',
  './project-guard': 'export const assertV2SupabaseEnv = () => {}; export const isDemoMode = () => false',
  './env': 'export const getSupabasePublicEnv = () => ({ url: "http://localhost", publishableKey: "k" })',
  './session-cookie': 'export const sessionCookieOptions = () => ({})',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    if (specifier === '@/lib/supabase/member-get') return { shortCircuit: true, url: new URL('lib/supabase/member-get.ts', root).href }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { memberGet } = await import(new URL('lib/supabase/member-get.ts', root).href)
const { getActiveMember } = await import(new URL('lib/active-member.server.ts', root).href)
const { signInNotChecked } = await import(new URL('lib/auth/refusal.ts', root).href)

const signIn = { sub: ME, amr: [{ method: 'password' }] }
/** One request's client: its claims, the Auth server's answer (held until `release`), and the profile it can read. */
function session({ claims = signIn, user = { id: ME }, error = null, profile = { id: ME }, profileError = null } = {}) {
  let release
  const held = new Promise((resolve) => { release = resolve })
  let checks = 0
  globalThis.memberGetClient = () => ({
    auth: {
      getUser: async () => { checks += 1; await held; return error ? { data: { user: null }, error } : { data: { user }, error: null } },
      getClaims: async () => ({ data: claims && { claims } }),
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: profileError ? null : profile, error: profileError }) }) }) }),
  })
  return { release, checks: () => checks }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
const ask = (handler) => memberGet(handler)(new Request('http://localhost/x'), {})

test('the read starts beside the check and is answered only once the check has passed', async () => {
  const { release, checks } = session()
  let started = null
  let answered = false
  const asking = ask(async ({ user }) => { started = user.id; return Response.json({ mine: true }) }).then((response) => { answered = true; return response })
  await tick()
  assert.equal(started, ME, 'the read has begun')
  assert.equal(answered, false, 'nothing is answered while the Auth server has not')
  release()
  const response = await asking
  assert.deepEqual([response.status, await response.json(), checks()], [200, { mine: true }, 1])
})

test('a session the Auth server refuses, or answers for someone else, gets 401 and nothing of what was read', async () => {
  for (const refused of [{ error: { status: 403, message: 'session gone' } }, { user: null }, { user: { id: OTHER } }, { user: { id: ME, is_anonymous: true } }]) {
    const { release } = session(refused)
    release()
    const response = await ask(async () => Response.json({ secret: 'read' }))
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Unauthorized' })
  }
})

test('without an ordinary sign-in no read starts: no token, an anonymous one, or a session from an email link', async () => {
  for (const claims of [null, { sub: ME, amr: [{ method: 'otp' }] }, { sub: ME }, { ...signIn, is_anonymous: true }]) {
    const { release } = session({ claims })
    release()
    let read = false
    assert.equal((await ask(async () => { read = true; return Response.json({}) })).status, 401)
    assert.equal(read, false)
  }
})

test('a refused session is 401 even when its read failed, and a failed read of a verified one is 500', async () => {
  const original = console.error
  console.error = () => {}
  try {
    const refused = session({ user: null }); refused.release()
    assert.equal((await ask(async () => { throw new Error('read failed') })).status, 401)
    const verified = session(); verified.release()
    assert.equal((await ask(async () => { throw new Error('read failed') })).status, 500)
  } finally { console.error = original }
})

test('the active-member check asks the Auth server once and still refuses an account whose profile cannot be read', async () => {
  const active = session(); active.release()
  assert.equal((await getActiveMember()).user.id, ME)
  assert.equal(active.checks(), 1)
  const inactive = session({ profile: null }); inactive.release()
  assert.equal((await getActiveMember()).user, null)
  const refused = session({ error: { status: 403, message: 'gone' } }); refused.release()
  assert.equal((await getActiveMember()).user, null)
})

test('only handlers that read through the member\'s own session start early', () => {
  const files = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(`${dir}${entry.name}/`) : entry.name === 'route.ts' ? [`${dir}${entry.name}`] : [])
  let found = 0
  for (const file of files('app/api/')) {
    for (const part of readFileSync(fileURLToPath(new URL(file, root)), 'utf8').split(/^(?=export )/m)) {
      const name = /^export const (\w+) = (?:whileOn\('\w+', )?memberGet\(/.exec(part)?.[1]
      if (!name) continue
      found += 1
      assert.equal(name, 'GET', `${file}: only a GET may start before the check`)
      const handler = part.slice(0, part.search(/^}\)\)?$/m))
      assert.ok(handler && !/createSupabaseAdminClient\(|\b(evaluate\w*|reconcile\w*|claim\w*Notifications|saveSelection)\(|\.(insert|update|upsert|delete)\(|\bfetch\(/.test(handler),
        `${file}: writes, the secret key and other services wait for the check`)
    }
  }
  assert.ok(found >= 30, `expected the converted handlers, found ${found}`)
})

test('when the Auth server cannot answer, the refusal is 503 and not "signed out"', async () => {
  const outage = { error: { status: 503, message: 'down' } }
  for (const failed of [outage, { error: { status: 429, message: 'busy' } }, { error: { name: 'AuthRetryableFetchError', __isAuthError: true, status: 0, message: 'timeout' } }]) {
    const { release } = session(failed)
    release()
    const response = await ask(async () => Response.json({ secret: 'read' }))
    assert.equal(response.status, 503)
    assert.equal(response.headers.get('Retry-After'), '2')
    assert.ok(!JSON.stringify(await response.json()).includes('secret'))
  }
  // A handler that asks for itself.
  const { release } = session(outage)
  release()
  const { supabase, user } = await getActiveMember()
  assert.equal(user, null)
  assert.equal(signInNotChecked(supabase)?.status, 503)
})

test('a really ended session stays 401, and an active-member check that cannot read the profile says 503', async () => {
  const ended = session({ error: { status: 403, message: 'gone' } }); ended.release()
  assert.equal(signInNotChecked((await getActiveMember()).supabase), null)
  const failing = session({ profileError: { code: '57014' } }); failing.release()
  const answer = await getActiveMember()
  assert.equal(answer.user, null)
  assert.equal(signInNotChecked(answer.supabase)?.status, 503)
})

test('a member Auth calls suspended gets 403 and is told so, from their own reads and from the active-member check', async () => {
  const suspended = { error: { status: 403, code: 'user_banned', message: 'User is banned' } }
  const reading = session(suspended); reading.release()
  const response = await ask(async () => Response.json({ mine: true }))
  assert.deepEqual([response.status, response.headers.get('x-show-tracker-suspended'), await response.json()],
    [403, '1', { error: 'Your account is suspended. Contact an administrator.', code: 'suspended' }])
  const { release } = session(suspended); release()
  const answer = await getActiveMember()
  assert.deepEqual([answer.user, signInNotChecked(answer.supabase)?.status], [null, 403])
})

test('every refusal of a request without a member asks first whether the check could be made', () => {
  const files = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(`${dir}${entry.name}/`) : entry.name.endsWith('.ts') ? [`${dir}${entry.name}`] : [])
  // Secrets of their own, not a member's session; the two page readers answer 503 before they reach this line.
  const other = /^(app\/api\/cron\/|lib\/cron-route\.server\.ts|app\/api\/badges\/backfill\/|app\/api\/calendar\/feed\/|app\/api\/offline\/snapshot\/|app\/api\/page-answers\/|lib\/supabase\/proxy\.ts)/
  const plain = []
  for (const file of [...files('app/api/'), ...files('lib/')]) {
    if (other.test(file)) continue
    for (const line of readFileSync(fileURLToPath(new URL(file, root)), 'utf8').split('\n')) {
      if (/status: 401\b|, 401\)|\(401, '/.test(line) && !/signInNotChecked|couldNotCheck/.test(line)) plain.push(`${file}: ${line.trim()}`)
    }
  }
  assert.deepEqual(plain, [])
})
