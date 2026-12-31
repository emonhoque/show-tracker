// "Last active" (MIG-193, FT-0416): one time for each member, written at most once in 15 minutes and only for themselves; the list for administrators in every order;
// and what happens to it when accounts are joined, removed or deleted. Ten calls at once need real connections: this looks at the rule, not at the race.
import { accountSessions, sha } from './account-states-database.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (n) => `1a000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(1), BEN = id(2), CAL = id(3), DEV = id(4), EVE = id(5), FAY = id(6)

export async function lastActiveChecks(db, ok) {
  const { q, one, signIn, call, member, as: asSession, failure, storesAgree } = accountSessions(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback; reset role').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const every = (facts) => facts.every(Boolean) || { failed: facts.map((fact, i) => (fact ? null : i)).filter((i) => i !== null) }
  const people = [[ADA, 'Ada'], [BEN, 'Ben'], [CAL, 'Cal'], [DEV, 'Dev'], [EVE, 'Eve'], [FAY, 'Fay']]
  await seedMembers(db, [...people, ...Array.from({ length: 24 }, (_, i) => [id(100 + i), `Extra ${i}`])].map(([user, name]) => ({ id: user, email: `la-${user.slice(-3)}@example.test`, name })), [ADA])
  await q(`update auth.users set email_confirmed_at = now(), last_sign_in_at = now()`)
  await q(`update public.profiles set created_at = timestamptz '2026-01-01 00:00+00' + right(id::text, 3)::int * interval '1 day'`)
  const ada = await signIn(ADA), ben = await signIn(BEN), dev = await signIn(DEV)
  const of = async (user) => (await one('select last_active_at::text t from private.member_activity where user_id = $1', [user]))?.t ?? null
  const version = async (user) => (await one('select xmin::text || ctid::text v from private.member_activity where user_id = $1', [user]))?.v
  const set = (user, ago) => q(`insert into private.member_activity values ($1, now() - $2::interval) on conflict (user_id) do update set last_active_at = excluded.last_active_at`, [user, ago])
  const list = (offset = 0, order = 'joined', who = ada) => call(who, 'admin_member_directory', offset, order)

  await step('nobody has a time to begin with, not even one with a sign-in; the first call notes it, and the next writes nothing at all', async () => {
    const before = await list(), none = await call(ben, 'my_last_active')
    await call(ben, 'note_my_activity')
    const first = await of(BEN), row = await version(BEN)
    await call(await signIn(BEN), 'note_my_activity')
    return every([before.members.every((m) => m.last_active_at === null && m.last_sign_in_at !== null), none === null, first !== null, (await version(BEN)) === row, (await q('select 1 from private.member_activity')).length === 1])
  })
  await step('fourteen minutes later nothing is written, fifteen minutes later it is, and only the new time is there', async () => {
    await set(BEN, '14 minutes 50 seconds'); const early = await of(BEN); await call(ben, 'note_my_activity'); const kept = (await of(BEN)) === early
    await set(BEN, '15 minutes'); const old = await of(BEN); await call(ben, 'note_my_activity')
    return every([kept, Date.parse(await of(BEN)) > Date.parse(old), (await q('select 1 from private.member_activity where user_id = $1', [BEN])).length === 1])
  })
  await step('a member reads their own time and nobody else’s; neither time nor member can be named; the table is out of reach', async () => {
    const codes = []
    for (const run of [() => call(ben, 'admin_member_directory', 0, 'joined'), () => member(BEN, () => q('select * from private.member_activity')), () => member(BEN, () => q('update private.member_activity set last_active_at = now()')),
      () => member(ADA, () => q('select * from private.member_activity')), () => member(BEN, () => q(`select public.note_my_activity('${CAL}')`))]) codes.push((await failure(run))?.code)
    await db.exec('reset role')
    const roles = await one(`select bool_or(has_function_privilege('anon', f, 'execute') or has_function_privilege('service_role', f, 'execute')) a, bool_and(has_function_privilege('authenticated', f, 'execute')) b,
      has_function_privilege('authenticated', 'private.join_member_activity()', 'execute') c from unnest(array['public.note_my_activity()', 'public.my_last_active()', 'public.admin_member_directory(integer, text)']) f`)
    const own = await call(ben, 'my_last_active'), other = await call(dev, 'my_last_active')
    return every([codes.join() === '42501,42501,42501,42501,42883', roles.a === false && roles.b === true && roles.c === false, new Date(own).getTime() === Date.parse(await of(BEN)), other === null])
  })
  await step('one with single permissions does not get the list either', async () => {
    await call(ada, 'set_admin_permissions', BEN, ['venues.manage'], [])
    const code = (await failure(() => list(0, 'joined', ben)))?.code
    await call(ada, 'set_admin_permissions', BEN, [], ['venues.manage'])
    return code === '42501' || code
  })
  await step('the list is that of before with one field more; other orders go over all members, those without a time last in both', async () => {
    await set(CAL, '3 days'); await set(DEV, '1 day'); await set(id(100), '9 days')
    const before = [], now = [], names = {}
    for (const offset of [0, 25]) { before.push(await call(ada, 'list_registration_members', offset)); now.push(await list(offset)) }
    for (const order of ['recent', 'longest_ago']) names[order] = [...(await list(0, order)).members, ...(await list(25, order)).members].map((m) => m.id)
    const without = now.map((page) => ({ ...page, members: page.members.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_active_at'))) }))
    const known = [BEN, DEV, CAL, id(100)], sorted = (rows) => rows.map((row) => JSON.stringify(Object.entries(row).sort())).join()
    return every([before.every((page, i) => page.has_more === without[i].has_more && sorted(page.members) === sorted(without[i].members)), now[0].has_more && now[1].members.length === 5,
      names.recent.slice(0, 4).join() === known.join(), names.longest_ago.slice(0, 4).join() === [...known].reverse().join(), new Set(names.recent).size === 30 && names.recent.slice(4).join() === names.longest_ago.slice(4).join()])
  })
  await step('an order that does not exist and an offset below zero are refused', async () => {
    const codes = []
    for (const [offset, order] of [[0, 'name'], [0, null], [-1, 'joined'], [null, 'joined']]) codes.push((await failure(() => list(offset, order)))?.code)
    return codes.every((code) => code === '22023') || codes
  })
  await step('a suspended account, one that is leaving, one joined to another and a session that was ended are not noted; a leaving member’s download still has the time', async () => {
    const quiet = {}
    const attempt = async (name, sql, params) => { await db.exec('begin'); await q('delete from private.member_activity where user_id = $1', [DEV]); await q(sql, params)
      await db.query("select set_config('request.jwt.claims', $1, true), set_config('request.jwt.claim.sub', $2, true)", [JSON.stringify({ sub: DEV, role: 'authenticated', session_id: dev.session }), DEV])
      await q('select public.note_my_activity()'); quiet[name] = await of(DEV); await db.exec('rollback') }
    await attempt('none of these', 'select 1 where $1::uuid is null', [DEV])
    await attempt('suspended', `insert into private.account_suspensions (user_id, suspended_by, reason) values ($1, $2, 'x')`, [DEV, ADA])
    await attempt('leaving', `insert into private.account_deletions (user_id, by_member, planned_at, due_at) values ($1, true, now(), now() + interval '14 days')`, [DEV])
    await attempt('locked', `update auth.users set banned_until = now() + interval '1 day' where id = $1`, [DEV])
    await attempt('joined', `insert into private.account_consolidations (canonical_user_id, secondary_sha256, performed_by, ownership_basis, counts) values ($1, $2, $3, 'signed_in_to_both', '{}')`, [EVE, sha(DEV), ADA])
    await attempt('ended', `with cut as (insert into private.session_cutoffs (user_id, ended_at) values ($1, now())) delete from auth.sessions where user_id = $1`, [DEV])
    await q(`insert into private.account_deletions (user_id, by_member, planned_at, due_at, export_sha256, export_until) values ($1, true, now(), now() + interval '14 days', $2, now() + interval '5 minutes')`, [DEV, sha('key')])
    const shut = await call(dev, 'my_last_active'), open = await asSession(dev, async () => (await one('select public.my_last_active() r')).r, { 'x-show-tracker-export': 'key' })
    await q('delete from private.account_deletions where user_id = $1', [DEV])
    return (quiet['none of these'] !== null && ['suspended', 'leaving', 'locked', 'joined', 'ended'].every((name) => quiet[name] === null) && shut === null && open !== null) || { quiet, shut, open }
  })
  await step('two accounts joined: the later time stays, whichever has it, and the other account keeps none', async () => {
    const results = []
    for (const [kept, gone] of [['5 days', '2 days'], ['2 days', '5 days'], [null, '4 days'], ['4 days', null]]) {
      await db.exec('begin'); await q('delete from private.member_activity')
      if (kept) await set(EVE, kept); if (gone) await set(FAY, gone)
      await q(`insert into private.account_consolidations (canonical_user_id, secondary_sha256, performed_by, ownership_basis, counts) values ($1, $2, $3, 'signed_in_to_both', '{}')`, [EVE, sha(FAY), ADA])
      results.push((await q(`select user_id = $1 and round(extract(epoch from now() - last_active_at) / 86400) = $2 as good from private.member_activity`, [EVE, Math.min(...[kept, gone].filter(Boolean).map(parseFloat))])).map((r) => r.good).join())
      await db.exec('rollback')
    }
    return results.join(';') === 'true;true;true;true' || results
  })
  await step('removed or deleted for good, and nothing is left; the others keep theirs', async () => {
    await set(EVE, '1 day'); await set(FAY, '1 day'); await storesAgree()
    const preview = await call(ada, 'admin_member_removal_preview', FAY)
    // The checks of the removal itself are in member-removal-database.mjs; the row goes with the account.
    await db.exec('begin'); await q("select set_config('show_tracker.member_removal', $1, true)", [FAY]); await q('delete from auth.users where id = $1', [FAY]); await db.exec('commit')
    await q('select private.erase_account($1, true)', [EVE])
    return every([preview.status === 'ok', (await of(FAY)) === null, (await of(EVE)) === null, (await of(CAL)) !== null])
  })
  await step('Feature Usage never reads it, and only these functions know it', async () => {
    const names = (await q(`select n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prosrc like '%member_activity%' order by 1`)).map((r) => r.f).join()
    return names === 'private.join_member_activity,public.admin_member_directory,public.my_last_active,public.note_my_activity' || names
  })
}
