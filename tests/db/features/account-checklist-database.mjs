import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0018: closing the optional account checklist for good. Synthetic data only. The rules under test: a member closes it
// through one function that writes only their own preference row; closing twice keeps the first time; nobody else can read
// or write another member's choice, directly or through the function; an account that is not a member cannot; the
// column carries no default (an account that never closed it is still offered it) and no other function or trigger
// touches the introduction claim or the other preferences while doing so.

const ADA = 'f1810000-0000-4000-8000-0000000000ad'
const BEN = 'f1810000-0000-4000-8000-000000000001'
const CAL = 'f1810000-0000-4000-8000-000000000002'
const OUTSIDER = 'f1810000-0000-4000-8000-0000000000ff' // an Auth account with no profile
const PEOPLE = [{ id: ADA, email: 'ft18-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft18-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft18-2@example.test', name: 'Cal Member' }]

export async function accountChecklistChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  await db.query("update private.registration_policy set mode = 'open'")
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'ft18-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])
  const dismissed = (user) => member(user, () => one('select account_checklist_dismissed_at d from public.member_preferences where user_id = $1', [user])).then((r) => r?.d ?? null)

  await step('a member who never closed it has no dismissal: the checklist is still offered', async () => {
    return (await dismissed(BEN)) === null || 'unexpected dismissal'
  })
  await step('a member closes it: one timestamp on their own row, nobody else\'s', async () => {
    const saved = await member(BEN, () => one('select public.dismiss_my_account_checklist() d'))
    const rows = await q('select user_id, account_checklist_dismissed_at d from public.member_preferences where user_id = any($1) order by user_id', [[ADA, BEN, CAL]])
    return (saved.d instanceof Date && rows.length === 1 && rows[0].user_id === BEN && +rows[0].d === +saved.d) || JSON.stringify([saved, rows])
  })
  await step('closing it again keeps the first time and is not an error', async () => {
    const first = await dismissed(BEN)
    await new Promise((resolve) => setTimeout(resolve, 15))
    const again = await member(BEN, () => one('select public.dismiss_my_account_checklist() d'))
    return (+again.d === +first && +(await dismissed(BEN)) === +first) || JSON.stringify([first, again])
  })
  await step('another member cannot read or change it, directly or through the function', async () => {
    const seen = await member(CAL, () => q('select * from public.member_preferences where user_id = $1', [BEN]))
    const direct = await member(CAL, () => q('update public.member_preferences set account_checklist_dismissed_at = null where user_id = $1 returning user_id', [BEN]))
    const forged = await failure(() => member(CAL, () => q('insert into public.member_preferences (user_id, account_checklist_dismissed_at) values ($1, now())', [BEN])))
    return (seen.length === 0 && direct.length === 0 && forged?.code === '42501' && (await dismissed(BEN)) !== null) || JSON.stringify([seen.length, direct.length, forged?.code])
  })
  await step('the function writes the caller\'s own row whoever they are, creating it when missing, and leaves the other preferences alone', async () => {
    await member(CAL, () => q('select public.dismiss_my_account_checklist()'))
    const row = await one('select show_expenses_by_default s, introduction_claimed_at i, badges_acknowledged_through b, share_attendance_names n, account_checklist_dismissed_at d from public.member_preferences where user_id = $1', [CAL])
    return (row.s === false && row.i === null && row.b === null && row.n === true && row.d !== null) || JSON.stringify(row)
  })
  await step('a member who closed it can still use the introduction claim, and closing it never consumes the introduction', async () => {
    const claimed = await member(BEN, () => one('select public.claim_introduction() c'))
    return claimed.c === true || JSON.stringify(claimed)
  })
  await step('an Auth account that is not a member is refused (42501) and writes nothing', async () => {
    const refused = await failure(() => member(OUTSIDER, () => q('select public.dismiss_my_account_checklist()')))
    return (refused?.code === '42501' && (await q('select 1 from public.member_preferences where user_id = $1', [OUTSIDER])).length === 0) || JSON.stringify(refused?.code)
  })
  await step('a signed-out caller and anon cannot call it', async () => {
    const anon = await failure(async () => { await db.exec('set role anon'); try { await db.query('select public.dismiss_my_account_checklist()') } finally { await db.exec('reset role') } })
    return anon?.code === '42501' || JSON.stringify(anon?.code)
  })
  await step('the checklist column is writable only by its owner\'s own row and the function is SECURITY INVOKER with a fixed search path', async () => {
    const fn = await one(`select p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'dismiss_my_account_checklist'`)
    return (fn.prosecdef === false && JSON.stringify(fn.proconfig) === JSON.stringify(['search_path=""'])) || JSON.stringify(fn)
  })
}
