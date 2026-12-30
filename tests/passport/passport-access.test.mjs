// V2.3.6 (DEC-1080, DEC-1090): the Passport's page reads nothing while the Passport is off for the member, and when nobody can say whether it is on it
// says that it could not be loaded, instead of taking it for on. The real page and the real question; the session, the database and the drawing are made up.
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { stubResolution, transpileTsx } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const state = globalThis.passportTest = { user: null, answer: null, reads: 0, read: null }
const drawn = (name) => `export const ${name} = Object.assign(() => null, { shown: '${name}' })`
const stubs = {
  'server-only': '',
  '@/lib/supabase/server': `export const readAsMember = async (read) => { const { user } = globalThis.passportTest
    const value = await read({ supabase: { rpc: async (name) => { if (name !== 'my_features') throw new Error(name); return globalThis.passportTest.answer() } }, user: { id: 'member' } })
    return user ? { user, value } : { user: null, value: null } }`,
  '@/lib/passport.server': 'export const readPassportPage = async (...asked) => { globalThis.passportTest.reads += 1; return globalThis.passportTest.read(...asked) }',
  '@/components/KeptPage': drawn('KeptPage'), '@/components/passport/PassportFailure': drawn('PassportFailure'),
  '@/components/passport/PassportLoading': drawn('PassportLoading'), '@/components/passport/PassportViews': drawn('PassportViews'),
}
registerHooks({
  resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(specifier, context),
  load: (url, context, next) => (url.endsWith('/PassportBody.tsx') ? transpileTsx(url, { es2022: true }) : next(url, context)),
})
const { AVAILABLE_FEATURES } = await import('../../lib/feature-access.ts')
const { PassportBody } = await import('../../components/passport/PassportBody.tsx')
const says = (passport) => async () => ({ data: { ...Object.fromEntries(AVAILABLE_FEATURES.map((feature) => [feature, 'on'])), passport }, error: null })
/** What the page shows, and how often the member's stamps were read for it. */
async function page(answer, { user = { id: 'member', created_at: '2025-03-01T12:00:00Z' }, read = async () => ({ holder: { name: 'Ada' }, stamps: ['one'] }) } = {}) {
  Object.assign(state, { user, answer, read, reads: 0 })
  const { error } = console; console.error = () => {}
  try { const shown = await PassportBody(); return [shown?.type.shown ?? null, state.reads, shown] } finally { console.error = error }
}

test('on, or tried out by an administrator: the member’s Passport, read once', async () => {
  for (const passport of ['on', 'preview']) {
    const [shown, reads, element] = await page(says(passport))
    assert.deepEqual([shown, reads], ['KeptPage', 1])
    assert.deepEqual([element.props.children.props.accountId, element.props.children.props.stamps, element.props.children.props.holder.name], ['member', ['one'], 'Ada'])
  }
})

test('off: nothing is read and nothing is shown', async () => {
  assert.deepEqual((await page(says('off'))).slice(0, 2), [null, 0])
})

test('nobody can say whether it is on: nothing is read, and the page says that it could not be loaded', async () => {
  for (const answer of [async () => ({ data: null, error: { code: '57014' } }), async () => ({ data: [], error: null }), async () => { throw new Error('down') }]) {
    assert.deepEqual((await page(answer)).slice(0, 2), ['PassportFailure', 0])
  }
})

test('on, but the stamps cannot be read: the same failure page; nobody signed in: nothing', async () => {
  assert.deepEqual((await page(says('on'), { read: async () => { throw new Error('down') } })).slice(0, 2), ['PassportFailure', 1])
  assert.equal((await page(says('on'), { user: null }))[0], null)
})
