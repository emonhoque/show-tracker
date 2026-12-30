// V2.3.6 (DEC-1080, second check of the security fixes): the gate of a switch over the REAL session module. Outside a render every call has a client of its
// own, so a session check that failed once and then worked must not look like "nobody is signed in": the handler would run although its feature is off.
// Only the cookies and the Auth library are stood in for. The gate's other answers: feature-switches.test.mjs.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import '../helpers/app/load-app-typescript.mjs'

const root = new URL('../../', import.meta.url)
const real = { '@/lib/feature-gate.server': 'lib/feature-gate.server.ts', '@/lib/supabase/member-get': 'lib/supabase/member-get.ts' }
const everywhere = { 'server-only': '', 'next/headers': 'export const cookies = async () => ({ getAll: () => [], set() {} })', '@supabase/ssr': 'export const createServerClient = () => globalThis.gateSession.client()' }
const inSession = { './env': 'export const getSupabasePublicEnv = () => ({ url: "http://localhost", publishableKey: "fixture" })', './project-guard': 'export const assertV2SupabaseEnv = () => {}; export const isDemoMode = () => false' }
registerHooks({
  resolve(specifier, context, next) {
    const stub = everywhere[specifier] ?? (context.parentURL?.includes('/lib/supabase/') ? inSession[specifier] : undefined)
    if (stub !== undefined) return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stub) }
    if (Object.hasOwn(real, specifier)) return { shortCircuit: true, url: new URL(real[specifier], root).href }
    return next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
  },
})
const { whileOn } = await import(new URL(real['@/lib/feature-gate.server'], root).href)
const { memberGet } = await import(new URL(real['@/lib/supabase/member-get'], root).href)
const { sharingSession } = await import('../../lib/supabase/server.ts')

const me = '11111111-1111-4111-8111-111111111111'
const claims = { sub: me, is_anonymous: false, amr: [{ method: 'password', timestamp: 1 }], aal: 'aal1' }
let clients = 0, ran = 0, plan = {}
globalThis.gateSession = { client: () => {
  const turn = clients++
  return {
    auth: {
      getClaims: async () => { const error = plan.claims(turn); return error ? { data: null, error } : { data: { claims }, error: null } },
      getUser: async () => { const error = plan.user?.(turn); return error ? { data: { user: null }, error } : { data: { user: { id: me, is_anonymous: false } }, error: null } },
    },
    rpc: async () => ({ data: { goals: plan.state ?? 'off' }, error: null }),
  }
} }
const handler = whileOn('goals', memberGet(async () => { ran++; return Response.json({ goals: 'private' }) }))
async function ask(how, inside = (run) => run()) {
  clients = 0; ran = 0; plan = how
  const { error } = console
  console.error = () => {}
  try { return [(await inside(() => handler({}, {}))).status, ran] } finally { console.error = error }
}
const NO_ANSWER = { 'an outage': new AuthRetryableFetchError('down', 503), 'too many requests': new AuthApiError('busy', 429, 'over_request_rate_limit'), 'a fault of the Auth server': new AuthApiError('fault', 500, 'unexpected_failure') }

test('a session that can be checked gets the answer of the switch', async () => {
  assert.deepEqual(await ask({ claims: () => null }), [403, 0])
  assert.deepEqual(await ask({ claims: () => null, state: 'on' }), [200, 1])
})

test('the first check fails and the next one would work: nothing of the feature runs', async () => {
  for (const [name, error] of Object.entries(NO_ANSWER)) {
    const once = { claims: (turn) => (turn === 0 ? error : null) }
    assert.deepEqual(await ask(once), [503, 0], name)
    assert.deepEqual(await ask(once, sharingSession), [503, 0], `${name}, with one session for the whole page`)
    assert.deepEqual(await ask({ claims: () => error, user: () => error }), [503, 0], `${name}, all the time`)
  }
})

test('somebody who is not signed in is still told so, by the handler', async () => {
  const gone = new AuthApiError('gone', 401, 'session_not_found')
  assert.deepEqual(await ask({ claims: () => gone, user: () => gone }), [401, 0])
})
