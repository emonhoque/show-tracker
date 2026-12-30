import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0031: the administrator member directory (list_registration_members) now carries each member's profile photo address.
// Synthetic data only. The rules under test: only administrators read the list; the photo address is the member's own
// `avatar_url` (null without one); nothing else about the list changed (order, page size, no email or identity data).

const ADA = 'f3100000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f3100000-0000-4000-8000-000000000001'
const CAL = 'f3100000-0000-4000-8000-000000000002'
const PEOPLE = [{ id: ADA, email: 'ft31-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft31-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft31-2@example.test', name: 'Cal Member' }]
const PHOTO = 'https://lh3.googleusercontent.com/a/ft31-ben'

export async function memberDirectoryChecks(db, ok) {
  const { one, member, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  await db.query('update public.profiles set avatar_url = $1 where id = $2', [PHOTO, BEN])
  const list = (user, offset = 0) => member(user, () => one('select public.list_registration_members($1) r', [offset])).then((row) => row.r)

  await step('the administrator directory returns each member\'s avatar_url, null for a member without a photo', async () => {
    const { members } = await list(ADA)
    const by = Object.fromEntries(members.map((m) => [m.id, m.avatar_url]))
    return (by[BEN] === PHOTO && by[CAL] === null && by[ADA] === null && members.every((m) => 'avatar_url' in m)) || JSON.stringify(by)
  })
  await step('the list keeps its fields, newest first, with no email or identity data', async () => {
    const { members } = await list(ADA)
    const keys = Object.keys(members[0]).sort().join(',')
    const newestFirst = members.every((m, i) => i === 0 || new Date(members[i - 1].joined_at) >= new Date(m.joined_at))
    return (keys === 'avatar_url,condition,display_name,email_verified,id,is_admin,is_self,joined_at,last_sign_in_at,providers,username' && newestFirst
      && members.every((m) => !('email' in m) && !('identity_data' in m))) || keys
  })
  await step('a member is refused with 42501 and the avatar address is not readable through the function', async () => {
    const error = await failure(() => list(BEN))
    return (error?.code === '42501' && /Administrator access required/.test(error.message)) || JSON.stringify([error?.code, error?.message])
  })
  await step('the public wrapper stays executable by signed-in users only, and keeps its fixed search path', async () => {
    const r = await one(`select has_function_privilege('authenticated', 'public.list_registration_members(integer)', 'execute') a,
      has_function_privilege('anon', 'public.list_registration_members(integer)', 'execute') b,
      coalesce((select p.proconfig @> array['search_path=""'] from pg_proc p where p.oid = 'private.list_registration_members(integer)'::regprocedure), false) c`)
    return (r.a === true && r.b === false && r.c === true) || JSON.stringify(r)
  })
}
