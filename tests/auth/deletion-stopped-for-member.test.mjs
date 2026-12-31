// A member who is suspended or locked out has an administrator stop the deletion they planned themselves: what the action asks and answers, and what the
// emails about a deletion say to whoever cannot sign in. The database and the email provider are stand-ins; the action, the job and the words are the application's own.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { stubResolution } from '../helpers/app/tsx-loader.mjs'
import '../helpers/app/load-app-typescript.mjs'

const state = globalThis.forMember = { reply: null, calls: [], sent: [], copied: 0, delivered: true }
const stubs = {
  'server-only': '',
  '@/lib/accounts/records.server': 'export const copyAccountRecordsSoon = () => { globalThis.forMember.copied++ }; export const copyAccountRecords = async () => 0; export const lookAfterRecords = async () => false',
  '@/lib/accounts/send.server': 'export const sendAccountEmail = async (to, email) => { globalThis.forMember.sent.push({ to, email }); return globalThis.forMember.delivered }',
  '@/lib/auth/page-member.server': "export const PAGE_NOT_NAMED = ''; export const pageNames = async () => true",
  '@/lib/supabase/admin': `export const createSupabaseAdminClient = () => ({ auth: { admin: { getUserById: async () => ({ data: { user: { email: 'mia@example.test' } } }) } },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { display_name: 'Mia' } }) }) }) }) })`,
  '@/lib/supabase/link-session': 'export const createLinkOnlyClient = () => { throw Error("not here") }',
  '@/lib/supabase/server': "export const getAuthenticatedUser = async () => ({ user: { id: 'admin' }, supabase: { rpc: async (name, args) => { globalThis.forMember.calls.push([name, args]); return globalThis.forMember.reply } } })",
  '@/lib/supabase/unchecked': 'export const couldNotCheck = () => false',
}
registerHooks({ resolve: (specifier, context, next) => stubResolution(stubs, specifier) ?? next(specifier, context) })
const { stopDeletionForMember, stopMemberDeletion, releaseMemberDeletion } = await import('../../app/profile/settings/registration/account-actions.ts')
const { lookAfterAccounts } = await import('../../lib/accounts/job.server.ts')
const { buildAccountEmail } = await import('../../lib/email/accounts.ts')
const { conditionSchema } = await import('../../lib/accounts/appeals.ts')
const { auditHeadline } = await import('../../lib/audit.ts')

const MIA = '40000000-0000-4000-8000-000000000004', DUE = '2027-01-14T03:30:00Z', DAY = /Wednesday, January 13, 2027/
const build = (email) => buildAccountEmail(email, { name: 'Mia', siteOrigin: 'https://show-tracker.example.test' }).text
const run = async (work, reply) => { Object.assign(state, { reply: { data: null, error: null, ...reply }, calls: [], sent: [], copied: 0, delivered: true }); return work() }
const forMember = (reply, reason = ' She called me, and I know her voice. ') => run(() => stopDeletionForMember({ userId: MIA, reason }), reply)

test('the administrator says how the request was checked; then the member hears that the deletion was stopped and that they still cannot sign in', async () => {
  for (const suspended of [true, false]) {
    const outcome = await forMember({ data: { status: 'stopped', suspended } })
    assert.deepEqual(outcome, { ok: true, emailed: true })
    assert.deepEqual(state.calls, [['admin_stop_deletion_for_member', { p_user: MIA, p_reason: 'She called me, and I know her voice.' }]])
    assert.equal(state.copied, 1, 'the record that the deletion was stopped leaves the database at once')
    assert.deepEqual([state.sent.length, state.sent[0].to.email], [1, 'mia@example.test'])
    const text = build(state.sent[0].email)
    assert.match(text, /stopped the deletion of your account, as you asked/); assert.match(text, /Didn’t ask for this\? Message an administrator/)
    assert.match(text, suspended ? /still suspended, so you can’t sign in yet/ : /still locked, so you can’t sign in yet/)
    assert.doesNotMatch(text, /called me|other members can see you|Open Show Tracker/, 'nothing of the administrator’s note, and no way in that is closed')
    assert.equal(/\/auth\/suspended/.test(text), suspended)
  }
})

test('without a note nothing is asked of the database, and a refusal sends nothing', async () => {
  for (const reason of ['', '   ', 'x'.repeat(301)]) { const outcome = await forMember({}, reason); assert.match(outcome.error, /how you checked/); assert.equal(state.calls.length, 0) }
  const refusals = { can_sign_in: /can sign in, so only they can stop it/, already: /changed in the meantime/, administrator: /changed in the meantime/ }
  for (const [status, words] of Object.entries(refusals)) { const outcome = await forMember({ data: { status } }); assert.equal(outcome.stale, true); assert.match(outcome.error, words); assert.deepEqual([state.sent.length, state.copied], [0, 0]) }
  assert.match((await forMember({ error: { code: '42501' } })).error, /Only full administrators/)
})

test('stopping a deletion that an administrator planned is as before, and still refuses the member’s own', async () => {
  assert.deepEqual(await run(() => stopMemberDeletion(MIA), { data: { status: 'stopped' } }), { ok: true, emailed: true })
  assert.deepEqual([state.calls[0][0], state.sent[0].email], ['admin_stop_deletion', { kind: 'stopped' }])
  assert.match((await run(() => stopMemberDeletion(MIA), { data: { status: 'by_member' } })).error, /Only they can stop it/)
})

test('the reminder and the email after a review offer what is really open: suspended, locked, or neither', () => {
  for (const kind of ['reminder', 'released']) {
    const said = (byMember, more) => build({ kind, due: DUE, byMember, suspended: false, locked: false, ...more })
    const suspended = said(true, { suspended: true }), locked = said(true, { locked: true }), free = said(true)
    for (const text of [suspended, locked, free]) assert.match(text, DAY)
    assert.match(suspended, /You can still keep your account, or ask an administrator to stop the deletion for you\. Your account stays suspended\./); assert.match(suspended, /\/auth\/suspended/)
    assert.match(locked, /Your account is locked, so you can’t sign in right now\. Changed your mind\? Ask an administrator to stop the deletion for you\. Your account stays locked\./)
    assert.doesNotMatch(locked, /\/auth\/|Sign in/, 'no page is open to them')
    assert.match(free, /Sign in before then to keep your account/); assert.doesNotMatch(free, /ask an administrator/i)
    // One that an administrator planned is not the member's to have stopped by asking.
    for (const more of [{ suspended: true }, { locked: true }, {}]) assert.doesNotMatch(said(false, more), /stop the deletion for you|keep your account/)
    assert.match(said(false, { locked: true }), /If you think this is a mistake, message an administrator/); assert.doesNotMatch(said(false, { locked: true }), /\/auth\/|Sign in/)
  }
})

test('what the database knows of a lock reaches both emails, and a database that does not say it yet changes nothing', async () => {
  const person = { id: 'r', email: 'mia@example.test', name: 'Mia', due_at: DUE, by_member: true, suspended: false }
  for (const [facts, locked] of [[{ locked: true }, true], [{ locked: false }, false], [{}, false]]) {
    state.sent = []
    await lookAfterAccounts({ rpc: async (name) => ({ data: name === 'claim_account_reminders' ? [{ ...person, ...facts }] : name === 'take_unused_pictures' ? [] : 0, error: null }) })
    assert.deepEqual(state.sent.map((one) => one.email), [{ kind: 'reminder', due: DUE, byMember: true, suspended: false, locked }])
    await run(() => releaseMemberDeletion(MIA), { data: { status: 'released', due_at: DUE, by_member: true, suspended: false, ...facts } })
    assert.equal(state.sent[0].email.locked, locked)
    const deletion = { due_at: DUE, by_member: true, waits: false, ...facts }
    assert.equal(conditionSchema.parse({ deletion }).deletion.locked === true, locked, 'the list of members reads it too')
  }
})

test('the audit log tells a deletion stopped for a member from one they stopped themselves', () => {
  const said = (to) => auditHeadline({ summary: null, changes: [{ entity_type: 'account', entity_id: null, entity_label: 'Mia', entity_detail: null, operation: 'updated', changes: { deletion: { from: 'planned by the member', to } } }] }).title
  assert.equal(said('stopped at their request'), 'Stopped the deletion of “Mia” at their request')
  assert.equal(said('stopped'), '“Mia” kept their account')
})
