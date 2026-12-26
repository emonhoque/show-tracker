// SEC-041 (c): an account that can still sign in but is no longer an active member (frozen, or a consolidated duplicate
// that someone unfroze) must not reach the secret-key client through a handler that only checks the sign-in. The database
// side (private.is_member, MIG-065) is covered by the real-Auth suite (LR-122, LR-124).
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { NextRequest } from 'next/server.js'
import '../helpers/app/load-app-typescript.mjs'

const PERSON = '0c000000-0000-4000-8000-000000000001'
const ARTIST = '0c000000-0000-4000-8000-000000000002'

const probes = []
let profileRow
let profileError
let adminCalls
globalThis.activeSession = undefined
globalThis.activeAdmin = undefined
const makeSession = () => ({
  user: { id: PERSON },
  supabase: {
    from: (table) => ({
      select: (columns) => ({
        eq: (column, value) => ({
          maybeSingle: async () => {
            probes.push([table, columns, column, value])
            return { data: profileRow, error: profileError }
          },
        }),
      }),
    }),
  },
})
const stubs = {
  '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.activeSession; export const readAsMember = async (read) => { const { supabase, user } = await getAuthenticatedUser(); return user ? { supabase, user, value: await read({ supabase, user }) } : { supabase, user: null } }',
  '@/lib/supabase/admin': 'export const createSupabaseAdminClient = (...args) => globalThis.activeAdmin(...args)',
  'server-only': '',
}
registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(stubs, specifier)) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[specifier]) }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { getActiveMember } = await import('../../lib/active-member.server.ts')
const { requireAdmin } = await import('../../lib/admin.ts')
const tracking = await import('../../app/api/artists/[id]/tracking/route.ts')

const reset = () => {
  probes.length = 0
  profileRow = { id: PERSON }
  profileError = null
  adminCalls = 0
  globalThis.activeSession = makeSession()
  globalThis.activeAdmin = () => {
    adminCalls += 1
    return { from: () => ({ update: () => ({ eq: () => ({ select: async () => ({ data: [{ id: ARTIST }], error: null }) }) }), select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { user_id: PERSON } }) }) }) }) }
  }
}

test('an active member keeps the session; the probe reads only their own profile through their own session', async () => {
  reset()
  const result = await getActiveMember()
  assert.equal(result.user.id, PERSON)
  assert.deepEqual(probes, [['profiles', 'id', 'id', PERSON]])
})

test('a signed-in account with no readable profile (frozen, or a consolidated duplicate) is treated as signed out', async () => {
  reset()
  profileRow = null
  assert.equal((await getActiveMember()).user, null)
})

test('the probe fails closed: a database error is never a membership', async () => {
  reset()
  profileError = { code: '57014', message: 'canceled' }
  assert.equal((await getActiveMember()).user, null)
})

test('a signed-out visitor is not probed at all', async () => {
  reset()
  globalThis.activeSession = { ...makeSession(), user: null }
  assert.equal((await getActiveMember()).user, null)
  assert.equal(probes.length, 0)
})

test('a handler that uses the secret key answers 401 and never creates the secret-key client for an inactive account', async () => {
  reset()
  const call = () => tracking.DELETE(new NextRequest(`http://localhost/api/artists/${ARTIST}/tracking`, { method: 'DELETE' }), { params: Promise.resolve({ id: ARTIST }) })
  assert.equal((await call()).status, 200)
  assert.equal(adminCalls, 1)

  reset()
  profileRow = null
  const refused = await call()
  assert.equal(refused.status, 401)
  assert.equal(adminCalls, 0, 'the secret-key client is not created')
})

test('the administrator gate also refuses an inactive account before it looks at app_admins', async () => {
  reset()
  assert.equal((await requireAdmin()).ok, true)
  reset()
  profileRow = null
  const refused = await requireAdmin()
  assert.equal(refused.ok, false)
  assert.equal(refused.response.status, 401)
  assert.equal(adminCalls, 0)
})

// Every handler that works with the secret-key client after a person's sign-in must use the active-member check. This
// reads the sources, so a new route cannot add the old pattern unnoticed.
const root = fileURLToPath(new URL('../../', import.meta.url))
const files = (dir) => readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) =>
  entry.isDirectory() ? files(join(dir, entry.name)) : entry.name === 'route.ts' ? [join(dir, entry.name)] : [])
const ELEVATED_LIBRARY = /\b(evaluateAndUnlockBadges|evaluateAllForOwnAchievements|saveSelection|previewSelection|reconcileHistoricalAchievements|getOwnAchievements|markGuide)\(/
// The calendar feed is the one handler with no sign-in: a bearer credential (digest-checked in the database) and the gateway kill switch gate it.
const CREDENTIAL_GATED = new Set(['app\\api\\calendar\\feed\\route.ts', 'app/api/calendar/feed/route.ts'])
// cronRoute (lib/cron-route.server.ts) checks the operator secret before it starts the run handed to it.
const GATES = /\b(getActiveMember|requireAdmin|adminSession|isAuthorizedCronRequest|cronRoute)\(/

test('every route handler that uses the secret key checks an active member, an administrator or the operator secret', () => {
  const offenders = []
  let elevated = 0
  for (const file of files('app/api')) {
    const source = readFileSync(join(root, file), 'utf8')
    for (const part of source.split(/^(?=export (?:async function|function|const) )/m)) {
      const name = /^export (?:async function|function|const) (\w+)/.exec(part)?.[1]
      if (!name || !(/createSupabaseAdminClient\(/.test(part) || ELEVATED_LIBRARY.test(part))) continue
      elevated += 1
      if (CREDENTIAL_GATED.has(file)) continue
      if (!GATES.test(part) || /\bgetAuthenticatedUser\(/.test(part)) offenders.push(`${file} ${name}`)
      // Inside the run, never beside the wrapper: only there has the secret been checked.
      const wrapped = part.indexOf('cronRoute(')
      if (wrapped >= 0 && part.indexOf('createSupabaseAdminClient(') < part.indexOf('=>', wrapped)) offenders.push(`${file} ${name} (client before the check)`)
    }
  }
  assert.ok(elevated >= 12, `expected to find the elevated handlers, found ${elevated}`)
  assert.deepEqual(offenders, [], 'these handlers reach the secret-key client after a sign-in check alone')
})

test('only the shared gate helpers import the session check beside the secret-key client in library code', () => {
  const direct = ['lib/admin.ts', 'lib/admin-session.server.ts'].map((file) => readFileSync(join(root, file), 'utf8'))
  for (const source of direct) assert.ok(!/getAuthenticatedUser/.test(source), 'the administrator gates use getActiveMember')
})
