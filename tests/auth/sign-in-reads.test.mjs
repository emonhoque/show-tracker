// What follows an accepted password: the member's history, appearance and username are asked for together, never before the session is stored.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_fixturefixturefixture'
registerHooks({
  resolve(specifier, context, next) {
    return stubResolution({
      'server-only': '',
      'next/headers': 'export const cookies = async () => globalThis.signIn.cookies; export const headers = async () => new Headers()',
      'next/navigation': 'export const redirect = (to, type) => { globalThis.signIn.log.push("redirect"); throw Object.assign(new Error("redirect"), { to, type }) }',
      '@/lib/supabase/server': 'export const createSupabaseServerClient = async () => globalThis.signIn.supabase; export const getAuthenticatedUser = async () => ({ user: null })',
      '@/lib/supabase/link-session': 'export const createLinkOnlyClient = () => null; export const createRecoveryClient = () => null; export const endRecoverySession = () => null; export const getRecoverySession = () => null',
      '@/lib/supabase/project-guard': 'export const isDemoMode = () => false',
      '@/lib/auth/claims': 'export const claimLegacyIdentities = () => globalThis.signIn.ask("claim")',
      '@/lib/auth/known-address': 'export const forgetAddress = async () => {}; export const rememberAddress = async () => {}',
      '@/lib/auth/registration.server': 'export const getRegistrationMode = async () => "invite_only"',
    }, specifier) ?? next(specifier, context)
  },
})
const { login } = await import('../../app/auth/actions.ts')

const member = '30000000-0000-4000-8000-0000000000a1'
const turn = () => new Promise((resolve) => setTimeout(resolve, 5))

/** Signs in; every read waits until `answer(name)` is called, so the test sees what was asked for before anything was answered. */
function signIn({ accepted = true, setup = true, username = 'mira', next = '/' } = {}) {
  const log = [], waiting = new Map(), set = new Map()
  const ask = (name, value) => { log.push(name); return new Promise((resolve) => waiting.set(name, () => resolve(value))) }
  globalThis.signIn = {
    log, ask,
    cookies: { set: (name, value) => set.set(name, value), delete: (name) => set.delete(name), get: () => undefined },
    supabase: {
      auth: { signInWithPassword: () => ask('password', accepted ? { data: { user: { id: member, user_metadata: { profile_setup_complete: setup } } }, error: null } : { data: { user: null }, error: { code: 'invalid_credentials' } }) },
      from: (table) => ({ select: (columns) => ({ eq: (_column, id) => ({ maybeSingle: () => {
        assert.deepEqual([table, id], ['profiles', member])
        return columns === 'username' ? ask('username', { data: { username }, error: null }) : ask('appearance', { data: { theme_id: 'crimson', appearance_mode: 'dark' }, error: null })
      } }) }) }),
    },
  }
  const form = new FormData()
  form.set('email', 'mira@example.test'); form.set('password', 'a password'); form.set('next', next)
  const result = login(null, form).then((value) => ({ value }), (error) => ({ to: error.to, type: error.type, error }))
  return { log, set, result, answer: async (name) => { waiting.get(name)(); await turn() } }
}

test('nothing is read before the password is accepted; then the three are asked for together and the page waits for all of them', async () => {
  const run = signIn({ next: '/shows' })
  await turn()
  assert.deepEqual(run.log, ['password'])
  await run.answer('password')
  assert.deepEqual([...run.log].sort(), ['appearance', 'claim', 'password', 'username'])
  await run.answer('appearance'); await run.answer('username')
  assert.ok(!run.log.includes('redirect'), 'the next page still waits for the claimed history')
  assert.equal(run.set.size, 0)
  await run.answer('claim')
  const { to, type, error } = await run.result
  assert.equal(to, '/shows', String(error))
  assert.equal(type, 'replace')
  assert.match([...run.set.values()].join(' '), new RegExp(`${member}:crimson:dark`), 'the page is drawn in the member\'s own appearance')
  assert.equal(run.set.size, 2, 'the appearance, and that a username was seen')
})

test('a refused password reads nothing and sets nothing', async () => {
  const run = signIn({ accepted: false })
  await turn(); await run.answer('password')
  assert.match((await run.result).value, /^Sign-in failed/)
  assert.deepEqual(run.log, ['password'])
  assert.equal(run.set.size, 0)
})

test('a member without a username, or without a finished setup, still goes there first', async () => {
  const unnamed = signIn({ username: null, next: '/shows' })
  await turn(); await unnamed.answer('password')
  for (const name of ['claim', 'appearance', 'username']) await unnamed.answer(name)
  assert.equal((await unnamed.result).to, '/auth/username?next=%2Fshows')
  const unfinished = signIn({ setup: false })
  await turn(); await unfinished.answer('password')
  assert.ok(!unfinished.log.includes('username'), 'setup asks for the username itself')
  for (const name of ['claim', 'appearance']) await unfinished.answer(name)
  assert.equal((await unfinished.result).to, '/auth/setup-profile?next=%2F')
})
