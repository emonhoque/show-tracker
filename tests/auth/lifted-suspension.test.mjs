// What the member and the administrator are told when a suspension is lifted: the new day of a planned deletion, also for an account that was locked
// before the suspension and stays locked. The database and the email provider are stand-ins; the action and the words are the application's own.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const lift = globalThis.liftTest = { answer: null, sent: [], delivered: true, copied: 0 }
const stubs = {
  'server-only': '',
  '@/lib/accounts/records.server': 'export const copyAccountRecordsSoon = () => { globalThis.liftTest.copied++ }',
  '@/lib/accounts/send.server': 'export const sendAccountEmail = async (to, email) => { globalThis.liftTest.sent.push({ to, email }); return globalThis.liftTest.delivered }',
  '@/lib/auth/page-member.server': "export const PAGE_NOT_NAMED = ''; export const pageNames = async () => true",
  '@/lib/supabase/admin': `export const createSupabaseAdminClient = () => ({ auth: { admin: { getUserById: async () => ({ data: { user: { email: 'mia@example.test' } } }) } },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { display_name: 'Mia' } }) }) }) }) })`,
  '@/lib/supabase/link-session': 'export const createLinkOnlyClient = () => { throw Error("not here") }',
  '@/lib/supabase/server': "export const getAuthenticatedUser = async () => ({ user: { id: 'admin' }, supabase: { rpc: async () => ({ data: globalThis.liftTest.answer, error: null }) } })",
  '@/lib/supabase/unchecked': 'export const couldNotCheck = () => false',
}
registerHooks({ resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(specifier, context) })
const { liftSuspension } = await import('../../app/profile/settings/registration/account-actions.ts')
const { buildAccountEmail } = await import('../../lib/email/accounts.ts')

const MIA = '40000000-0000-4000-8000-000000000004', DUE = '2027-01-14T03:30:00Z', DAY = /Wednesday, January 13, 2027/
const run = async (answer, delivered = true) => {
  Object.assign(lift, { answer: { status: 'lifted', locked: false, due_at: null, held: false, by_member: null, ...answer }, sent: [], delivered })
  const outcome = await liftSuspension(MIA)
  return { outcome, sent: lift.sent, text: lift.sent[0] && buildAccountEmail(lift.sent[0].email, { name: 'Mia', siteOrigin: 'https://show-tracker.example.test' }).text }
}

test('an account that stays locked still gets the new day of its deletion, and the administrator sees it', async () => {
  for (const by_member of [true, false]) {
    const { outcome, sent, text } = await run({ locked: true, due_at: DUE, by_member })
    assert.equal(sent.length, 1)
    assert.equal(sent[0].to.email, 'mia@example.test')
    assert.match(text, DAY)
    assert.match(text, by_member ? /Your account is locked.*Ask an administrator to stop the deletion for you/s : /Your account is locked.*message an administrator before then/s)
    assert.doesNotMatch(text, /You can sign in again|\/auth\//, 'nothing sends them to a page that is closed to them')
    assert.equal(/as you asked/.test(text), by_member)
    assert.deepEqual([outcome.ok, outcome.emailed], [true, true])
    assert.match(outcome.note, DAY); assert.match(outcome.note, /stays locked/)
  }
})

test('the administrator sees the day when the email could not be sent', async () => {
  const { outcome } = await run({ locked: true, due_at: DUE, by_member: true }, false)
  assert.equal(outcome.emailed, false)
  assert.match(outcome.note, DAY)
})

test('an account that stays locked gets no email when there is no new day: no deletion is planned, or it is still on hold', async () => {
  for (const answer of [{}, { due_at: DUE, by_member: true, held: true }]) {
    const { outcome, sent } = await run({ locked: true, ...answer })
    assert.equal(sent.length, 0)
    assert.deepEqual(outcome, { ok: true, emailed: true, note: 'The account was locked before and stays locked, so no email was sent.' })
  }
})

test('without an earlier lock the member is told that they can sign in again, as before', async () => {
  const plain = await run({})
  assert.match(plain.text, /Sign in to use Show Tracker again/); assert.deepEqual(plain.outcome, { ok: true, emailed: true })
  const leaving = await run({ due_at: DUE, by_member: true })
  assert.match(leaving.text, /You can sign in again\. Your account is still scheduled to be deleted, as you asked\./); assert.match(leaving.text, DAY); assert.match(leaving.text, /\/auth\/leaving/)
  assert.match(leaving.outcome.note, DAY); assert.doesNotMatch(leaving.outcome.note, /locked/)
  const held = await run({ due_at: DUE, by_member: true, held: true })
  assert.match(held.text, /on hold/); assert.doesNotMatch(held.text, DAY); assert.equal(held.outcome.note, undefined, 'a day on hold is not promised to anybody')
})
