// The application's own emails about an account, its codes, and what the audit log says about accounts and appeals (V2.3.7). Pure: nothing is sent.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

registerHooks({ resolve: (specifier, context, next) => stubResolution({ 'server-only': '' }, specifier) ?? next(specifier, context) })
const { buildAccountEmail } = await import('../../lib/email/accounts.ts')
const { accountCodeField, codeHash, newAccountCode } = await import('../../lib/accounts/codes.server.ts')
const { accountRefusal } = await import('../../lib/accounts/words.ts')
const { deletionDay } = await import('../../lib/accounts/status.ts')
const { connectionResult } = await import('../../lib/accounts/methods.ts')
const { auditHeadline } = await import('../../lib/audit.ts')

const DUE = '2027-01-14T03:30:00Z', CODE = '042731'
const build = (email, name = 'Mia <b>Moon</b>') => buildAccountEmail(email, { name, siteOrigin: 'https://show-tracker.example.test' })
const EVERY = [
  { kind: 'delete_code', code: CODE }, { kind: 'appeal_code', code: CODE }, { kind: 'method_code', code: CODE, action: 'connect', method: 'Google' }, { kind: 'method_code', code: CODE, action: 'remove', method: 'Discord' },
  { kind: 'planned', due: DUE, byMember: true }, { kind: 'planned', due: DUE, byMember: false }, ...['reminder', 'released'].flatMap((kind) => [true, false].flatMap((byMember) => [true, false].map((suspended) => ({ kind, due: DUE, byMember, suspended })))),
  { kind: 'kept' }, { kind: 'stopped' }, { kind: 'deleted' }, { kind: 'suspended', held: false }, { kind: 'suspended', held: true }, { kind: 'lifted', deletion: null }, { kind: 'lifted', deletion: { due: DUE, byMember: true, held: false } }, { kind: 'lifted', locked: true, deletion: { due: DUE, byMember: true, held: false } },
  { kind: 'answered', state: 'resolved', answer: 'Yes.', about: 'suspension', due: null, held: false }, { kind: 'answered', state: 'declined', answer: 'No.', about: 'deletion', due: DUE, held: false },
  { kind: 'method_added', method: 'Google' }, { kind: 'method_removed', method: 'Discord' },
]

test('a code is in the message and never in the subject or the preview line, which a locked phone shows', () => {
  for (const email of EVERY.filter((one) => 'code' in one)) {
    const { subject, html, text } = build(email)
    assert.ok(text.includes(CODE) && html.includes(CODE), email.kind)
    assert.ok(!subject.includes(CODE), email.kind)
    assert.ok(!html.slice(0, html.indexOf('<h1')).includes(CODE), `${email.kind}: nothing before the heading holds the code`)
  }
})

test('names and answers are text in both forms, and every link leads to the application', () => {
  for (const email of EVERY) {
    const { subject, html, text } = build(email.kind === 'answered' ? { ...email, answer: 'First <script>x</script>\nsecond' } : email)
    assert.ok(subject && text.length > 40 && !/undefined|null|\[object/.test(subject + text), email.kind)
    assert.doesNotMatch(html, /<b>Moon|<script/)
    for (const [, href] of html.matchAll(/href="(https?:[^"]+)"/g)) assert.equal(new URL(href).origin, 'https://show-tracker.example.test', `${email.kind}: ${href}`)
  }
  assert.doesNotMatch(build({ kind: 'kept' }, null).text, /Hi /)
})

test('who may still change a deletion is said truthfully, and backups are not promised away', () => {
  assert.match(build({ kind: 'planned', due: DUE, byMember: true }).text, /keep it/)
  assert.doesNotMatch(build({ kind: 'planned', due: DUE, byMember: false }).text, /keep (it|my|your) /i)
  assert.match(build({ kind: 'planned', due: DUE, byMember: false }).text, /appeal/)
  assert.doesNotMatch(build({ kind: 'reminder', due: DUE, byMember: false, suspended: false }).text, /keep your account/)
  // Whoever is suspended cannot sign in, so no email tells them to.
  for (const kind of ['reminder', 'released']) for (const byMember of [true, false]) { const { text } = build({ kind, due: DUE, byMember, suspended: true }); assert.doesNotMatch(text, /sign in/i); assert.match(text, /\/auth\/suspended/) }
  assert.match(build({ kind: 'deleted' }).text, /protected backups until those are replaced, normally within 90 days/)
  assert.match(build({ kind: 'deleted' }).text, /Discord announcements that were already posted may still include your name/)
  assert.match(build({ kind: 'deleted' }).text, /registration rules at that time will apply/)
})

test('an answer to an appeal says how the account stands now, whichever answer it is (A-08), and a deletion on hold names no day (A-05)', () => {
  const answer = (more) => build({ kind: 'answered', answer: 'We looked at it.', due: DUE, held: false, ...more }).text, day = /Wednesday, January 13, 2027/
  for (const state of ['resolved', 'declined']) {
    const deletion = answer({ state, about: 'deletion' })
    assert.match(deletion, /still scheduled to be deleted/); assert.match(deletion, day); assert.match(deletion, /auth\/leaving/)
    assert.match(answer({ state, about: 'suspension', due: null }), state === 'resolved' ? /still suspended until an administrator lifts it/ : /stays suspended/)
    const held = answer({ state, about: 'deletion', held: true }); assert.match(held, /on hold until an administrator has reviewed it/); assert.doesNotMatch(held, day)
  }
  assert.match(build({ kind: 'suspended', held: true }).text, /on hold until an administrator has reviewed it/); assert.doesNotMatch(build({ kind: 'suspended', held: false }).text, /on hold/)
  const lifted = (held) => build({ kind: 'lifted', deletion: { due: DUE, byMember: true, held } }).text
  assert.match(lifted(false), day); assert.match(lifted(true), /on hold/); assert.doesNotMatch(lifted(true), day); assert.doesNotMatch(build({ kind: 'lifted', deletion: null }).text, /deleted/)
})

test('the day of a deletion is the one on the application’s own clock', () => {
  assert.equal(deletionDay(DUE), 'Wednesday, January 13, 2027')
})

test('a code has six digits, however it is typed, and is worth nothing for another member or purpose', () => {
  for (let i = 0; i < 50; i++) assert.match(newAccountCode(), /^\d{6}$/)
  assert.equal(accountCodeField.parse(' 042 731 '), CODE)
  for (const wrong of ['04273', '0427311', 'abcdef', '']) assert.equal(accountCodeField.safeParse(wrong).success, false, wrong)
  assert.equal(new Set([codeHash('a', 'delete', CODE), codeHash('b', 'delete', CODE), codeHash('a', 'appeal', CODE), codeHash('a', 'connect:google', CODE), codeHash('a', 'connect:discord', CODE)]).size, 5)
})

test('every refusal has its own words, and an unknown one says to try again', () => {
  assert.match(accountRefusal('wait', 61), /Try again in 2 minutes/)
  assert.match(accountRefusal('wait', 5), /Try again in 1 minute\./)
  const said = ['off', 'signed_out', 'wrong', 'expired', 'administrator', 'what'].map((status) => accountRefusal(status))
  assert.equal(new Set(said).size, said.length)
  assert.equal(connectionResult('ready'), 'ready'); assert.equal(connectionResult('<script>'), null); assert.equal(connectionResult(null), null)
})

test('the audit log names the step and the member', () => {
  const said = (entity_type, changes) => auditHeadline({ summary: null, changes: [{ entity_type, entity_id: null, entity_label: 'Mia', entity_detail: null, operation: 'updated', changes }] }).title
  assert.equal(said('account', { account_state: { from: 'active', to: 'suspended' } }), 'Suspended “Mia”')
  assert.equal(said('account', { account_state: { from: 'suspended', to: 'active' } }), 'Lifted the suspension of “Mia”')
  assert.equal(said('account', { deletion: { from: null, to: 'planned' } }), 'Scheduled the deletion of “Mia”')
  assert.equal(said('account', { deletion: { from: 'planned', to: null } }), 'Stopped the deletion of “Mia”')
  assert.equal(said('account', { deletion: { from: 'planned by the member', to: null } }), '“Mia” kept their account')
  assert.equal(said('account', { sign_in_method: { from: null, to: 'google' } }), '“Mia” connected Google')
  assert.equal(said('account', { password_reset: { from: null, to: 'sent' } }), 'Sent “Mia” a password reset email')
  assert.equal(said('account_appeal', { state: { from: 'open', to: 'declined' }, appeal_about: { from: null, to: 'suspension' } }), 'Declined the appeal of “Mia”')
})
