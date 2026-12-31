// V2.3.7 (MIG-178): records of suspensions and deletions in two stores outside the database, and a restored backup that is brought up to date with them.
import { readFileSync } from 'node:fs'
import { accountSessions, sha } from './account-states-database.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'

const id = (n) => `fd000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ADA, ABE, BEN, CAL, DEV, EVE, FAY, GIL, HAL] = [1, 2, 3, 4, 5, 6, 7, 8, 9].map(id)

export async function accountRecordsChecks(db, ok) {
  const { q, one, signIn, call, server, failure } = accountSessions(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : JSON.stringify(r) ?? String(r)) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const every = (facts) => facts.every(Boolean) || { failed: facts.map((fact, i) => (fact ? null : i)).filter((i) => i !== null) }
  const people = [[ADA, 'Ada'], [ABE, 'Abe'], [BEN, 'Ben'], [CAL, 'Cal'], [DEV, 'Dev'], [EVE, 'Eve'], [FAY, 'Fay'], [GIL, 'Gil'], [HAL, 'Hal']]
  await seedMembers(db, people.map(([user, name]) => ({ id: user, email: `ar-${name.toLowerCase()}@example.test`, name })), [ADA, ABE])
  await q(`update private.account_functions set is_on = true where name = 'deletion'`)
  const ada = await signIn(ADA)

  // ---- The two stores, as the server sees them: names of files, and what is in them.
  const supabase = new Map(), second = new Map(), stores = [supabase, second]
  const write = async (into = stores) => { for (const { name, record } of await q('select * from public.account_records_to_write(500)')) { for (const store of into) store.set(name, record); if (into === stores) await server('account_record_written', name) } }
  const compare = async () => {
    const r = await server('compare_account_records', [...supabase.keys()], [...second.keys()])
    for (const name of r.remove.supabase) supabase.delete(name)
    for (const name of r.remove.second) second.delete(name)
    return r
  }
  const stateOf = (kind, user, store = second) => [...store].filter(([name]) => name.startsWith(`${kind}-${sha(user)}`)).map(([, record]) => record.state)
  const waiting = async () => (await q('select 1 from public.account_records_to_write(500)')).length
  const check = () => one('select agreed, problem, compared_at from private.account_record_check')
  const plan = (user, days, byMember = true) => q(`insert into private.account_deletions (user_id, by_member, planned_at, due_at, reason) values ($1, $2, least(now(), now() + $3 * interval '1 day' - interval '14 days'), now() + $3 * interval '1 day', $4)`, [user, byMember, days, byMember ? null : 'x'])
    .then(() => q(`select private.note_deletion($1, 'planned', $2, now() + $3 * interval '1 day')`, [user, byMember, days])).then(() => q(`update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}') || '{"account": "leaving"}' where id = $1`, [user]))

  // As after the first comparison with both stores, which comes before deletion is turned on (MIG-188).
  await q('select private.seal_database()')

  await step('a suspension and its end are recorded, with a hash, a state and a time and nothing else', async () => {
    await call(ada, 'admin_suspend_account', BEN, 'A reason nobody else reads')
    const [{ name, record }] = await q('select * from public.account_records_to_write(10)'); await write()
    await call(ada, 'admin_lift_suspension', BEN)
    const [after] = await q('select * from public.account_records_to_write(10)')
    return every([/^suspension-[0-9a-f]{64}-\d{8}T\d{12}\.json$/.test(name), Object.keys(record).sort().join() === 'kind,noted_at,state,user_sha256', record.user_sha256 === sha(BEN), record.state === 'suspended',
      after.record.state === 'lifted', after.name > name, !JSON.stringify([record, after]).match(/reason|Ben|example\.test/)])
  })
  await step('a later state always gets a later time, even when the clock of the server stands earlier', async () => {
    await q(`update private.suspension_records set noted_at = now() + interval '3 days'`); await call(ada, 'admin_suspend_account', BEN, 'x')
    const s = await one(`select state, noted_at > now() + interval '2 days' as later from private.suspension_records`)
    await db.exec('begin'); await plan(CAL, 5); await q(`update private.deletion_records set noted_at = now() + interval '3 days'`); await q(`select private.note_deletion($1, 'stopped', true, null)`, [CAL])
    const d = await one(`select state, noted_at > now() + interval '2 days' as later from private.deletion_records`); await db.exec('rollback')
    await q(`delete from private.account_suspensions`); await q('update auth.users set banned_until = null'); await q('delete from private.suspension_records'); supabase.clear(); second.clear()
    return every([s.state === 'suspended', s.later, d.state === 'stopped', d.later])
  })

  await step('nobody can be deleted before the stores were compared, nor ten minutes after, nor while a record is in one store only', async () => {
    await plan(CAL, -1)
    const unchecked = await server('delete_due_account'); await write([supabase])
    const half = await compare(), stillWaits = await waiting(), afterHalf = await server('delete_due_account')
    await write(); const agreed = await compare(), next = await server('account_records_next')
    await q(`update private.account_record_check set compared_at = now() - interval '11 minutes'`); const tooOld = await server('delete_due_account')
    await db.exec('begin'); await compare(); const now = await server('delete_due_account'); await db.exec('rollback')
    return every([unchecked.status === 'unchecked', half.ahead === 0, stillWaits === 1, afterHalf.status === 'none', agreed.ahead === 0 && agreed.missing === 0, next.due === true && next.compare === true, tooOld.status === 'unchecked', now.status === 'deleted'])
  })
  await step('a file that is gone from a store is written again, and until then nobody is deleted', async () => {
    second.clear(); const lost = await compare(), state = await check(), held = await server('delete_due_account')
    await write(); const again = await compare()
    return every([lost.missing === 1, state.agreed === false, held.status === 'unchecked', again.missing === 0, second.size === 1, (await check()).agreed === true])
  })
  await step('older versions leave both stores once the latest is safe in both, never before', async () => {
    await q(`select private.keep_account($1)`, [CAL]); const unsafe = await compare(); const both = stateOf('deletion', CAL)
    await write(); await compare()
    return every([unsafe.remove.second.length === 0, both.join() === 'planned', stateOf('deletion', CAL).join() === 'stopped', stateOf('deletion', CAL, supabase).join() === 'stopped'])
  })
  await step('a name that is no record is counted and left alone', async () => {
    second.set('.emptyFolderPlaceholder', {}); second.set(`deletion-${sha(CAL)}.json`, {}); const r = await compare(); const left = second.size; second.delete('.emptyFolderPlaceholder'); second.delete(`deletion-${sha(CAL)}.json`)
    return (r.strange === 2 && r.ahead === 0 && left === 3) || { r, left }
  })
  await step('a store that knows something newer means that the database is an older one: nobody is deleted, nothing is taken away, administrators hear of it at once', async () => {
    await plan(DEV, -1); await write()
    const newer = `deletion-${sha(EVE)}-20990101T000000000000.json`; second.set(newer, {})
    const size = second.size, r = await compare(), held = await server('delete_due_account')
    const told = await q(`select user_id, title from public.notifications where kind = 'account.records'`), state = await check(); await compare()
    const toldOnce = (await q(`select 1 from public.notifications where kind = 'account.records'`)).length
    second.delete(newer); const fine = await compare(); const cleared = await check()
    return every([r.ahead === 1, held.status === 'unchecked', second.size === size - 1, told.length === 2 && told.every((n) => n.title === 'Account deletions are on hold'), toldOnce === 2, state.problem === 'behind', fine.ahead === 0, cleared.agreed && cleared.problem === null])
  })
  await step('a store that does not answer is reported after six hours; without a second store nobody is told while deletion is off', async () => {
    await q(`delete from public.notifications`); const told = async () => (await q(`select 1 from public.notifications where kind = 'account.records'`)).length
    await server('account_records_failed', 'copying'); const soon = await told(), held = await server('delete_due_account')
    await q(`update private.account_record_check set since = now() - interval '7 hours'`); await server('account_records_failed', 'comparing'); const later = await told()
    await q('delete from public.notifications'); await q(`update private.account_functions set is_on = false`); await server('account_records_failed', 'not_set_up'); const off = await told()
    await q(`update private.account_functions set is_on = true where name = 'deletion'`); await server('account_records_failed', 'not_set_up'); const on = await told()
    const wrong = await failure(() => server('account_records_failed', 'Ben left')); await compare()
    return every([soon === 0, held.status === 'unchecked', later === 2, off === 0, on === 2, wrong?.code === '22023'])
  })
  await step('a stopped deletion and a lifted suspension are forgotten after 400 days, in the stores first; what still holds stays', async () => {
    await call(ada, 'admin_suspend_account', EVE, 'x'); await call(ada, 'admin_lift_suspension', EVE); await call(ada, 'admin_suspend_account', FAY, 'x'); await write(); await compare()
    await db.exec('begin')
    for (const table of ['deletion_records', 'suspension_records']) await q(`update private.${table} set noted_at = noted_at - interval '401 days'`)
    // As if written then.
    for (const store of stores) { store.clear() } for (const r of await q('select kind, user_sha256, version, state from private.account_records()')) for (const store of stores) store.set(`${r.kind}-${r.user_sha256}-${r.version}.json`, r)
    const first = await compare(), rows = async () => (await q('select kind, state from private.account_records() order by 1, 2')).map((r) => `${r.kind} ${r.state}`).join(), between = await rows(), again = await compare(), after = await rows()
    await db.exec('rollback'); supabase.clear(); second.clear(); await q('update private.deletion_records set written_at = null'); await q('update private.suspension_records set written_at = null'); await write(); await compare()
    return (first.remove.second.length === 2 && first.missing === 0 && between.split(',').length === 4 && again.ahead === 0 && after === 'deletion planned,suspension suspended') || { first, between, after }
  })

  await step('while the second store is missing, more records wait than one run takes: a new one is copied by the next run, every other one in its turn, and none counts as copied', async () => {
    await db.exec('begin'); await q('update private.deletion_records set written_at = now()'); await q('update private.suspension_records set written_at = now()')
    await q(`insert into private.deletion_records (user_sha256, state, by_member, noted_at) select encode(sha256(convert_to('earlier ' || n, 'UTF8')), 'hex'), 'done', true, now() - interval '1 year' + n * interval '1 minute' from generate_series(1, 260) n`)
    const first = new Set(), run = async () => { const names = (await q('select name, record from public.account_records_to_write(100)')).map((r) => r.name); for (const name of names) first.add(name); return names }
    await run(); await q(`insert into private.account_suspensions (user_id, reason) values ($1, 'x')`, [BEN])
    const [{ name: today }] = await q(`select kind || '-' || user_sha256 || '-' || version || '.json' as name from private.account_records() where kind = 'suspension' and user_sha256 = $1`, [sha(BEN)])
    const next = await run(); let runs = 2; while (first.size < 261 && runs < 200) { await run(); runs++ }
    const turns = first.size
    const counted = (await q(`select 1 from private.account_records() where written_at is null and not is_over`)).length
    // The second store is there: each run takes what it copied off the list.
    let left = 0; while (left < 10 && (await waiting()) > 0) { for (const name of await run()) await q('select public.account_record_written($1)', [name]); left++ }
    const done = await waiting(); await db.exec('rollback')
    return every([next.length === 100, new Set(next).size === 100, next.includes(today), turns === 261, counted === 261, left === 3, done === 0])
  })
  await step('records that fit into one run come oldest first, and never more than were asked for', async () => {
    await db.exec('begin'); await q('update private.deletion_records set written_at = now()'); await q('update private.suspension_records set written_at = now()')
    await q(`insert into private.deletion_records (user_sha256, state, by_member, noted_at) select encode(sha256(convert_to('few ' || n, 'UTF8')), 'hex'), 'done', true, now() - n * interval '1 day' from generate_series(1, 100) n`)
    const all = (await q('select record from public.account_records_to_write()')).map((r) => +new Date(r.record.noted_at)), sizes = []
    for (const n of [1, 2, 7, 0, null]) sizes.push((await q('select 1 from public.account_records_to_write($1)', [n])).length)
    await db.exec('rollback')
    return every([all.length === 100, all.every((at, i) => i === 0 || all[i - 1] < at), sizes.join() === '1,2,7,1,100'])
  })

  // ---- Three accounts of one person (R-21)
  await step('three accounts of one person, joined one after the other: removing the middle one leaves the first recorded as kept; both go with the last', async () => {
    const one1 = id(91), state = async (hash) => (await one('select state from private.deletion_records where user_sha256 = $1', [hash]))?.state
    await db.exec('begin')
    await q(`insert into private.account_consolidations (canonical_user_id, secondary_sha256, ownership_basis, counts) values ($1, $2, 'signed_in_to_both', '{}'), ($3, $4, 'signed_in_to_both', '{}')`, [GIL, sha(one1), HAL, sha(GIL)])
    await q(`select private.note_deletion($1, 'done', false, null)`, [one1]); const before = await state(sha(one1))
    // What admin_remove_member does with the emptied middle one.
    await q('select private.note_joined_deletions($1, false)', [GIL]); await q(`select set_config('show_tracker.member_removal', $1, true)`, [GIL]); await q('delete from auth.users where id = $1', [GIL]); await q(`select private.note_deletion($1, 'done', false, null)`, [GIL])
    const middle = [await state(sha(one1)), await state(sha(GIL))]
    await q('select private.erase_account($1, true)', [HAL]); const last = [await state(sha(one1)), await state(sha(GIL)), await state(sha(HAL))]; await db.exec('rollback')
    return (before === 'stopped' && middle.join() === 'stopped,stopped' && last.join() === 'done,done,done') || { before, middle, last }
  })

  // ---- A backup is restored
  await q('delete from private.account_suspensions'); await q('delete from private.account_deletions'); await q('update auth.users set banned_until = null, raw_app_meta_data = raw_app_meta_data - \'account\''); await q('delete from private.suspension_records'); await q('delete from private.deletion_records'); supabase.clear(); second.clear()
  // At the time of the backup: Cal waits for the deletion, Eve is suspended, Fay is leaving, Hal waits and nothing about Hal changes.
  await plan(CAL, 2); await plan(FAY, 9); await plan(HAL, 3); await call(ada, 'admin_suspend_account', EVE, 'x'); await write(); await compare()
  const { PGlite } = await import('@electric-sql/pglite'); const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto'); const { uuid_ossp } = await import('@electric-sql/pglite/contrib/uuid_ossp'); const { unaccent } = await import('@electric-sql/pglite/contrib/unaccent')
  const dump = await db.dumpDataDir('none')
  // Afterwards: Cal is deleted, Fay stays, Eve is let in again, Ben is suspended, Dev suspended and let in again, Gil asks for the deletion.
  await q('select private.erase_account($1, true)', [CAL]); await q('select private.keep_account($1)', [FAY]); await call(ada, 'admin_lift_suspension', EVE); await call(ada, 'admin_suspend_account', BEN, 'x')
  await call(ada, 'admin_suspend_account', DEV, 'x'); await call(ada, 'admin_lift_suspension', DEV); await plan(GIL, 12); await write(); await compare()
  const records = [...supabase.values(), ...second.values()]
  const restored = async () => { const back = new PGlite({ loadDataDir: dump, extensions: { pgcrypto, uuid_ossp, unaccent } }); const s = accountSessions(back); return { ...s, close: () => back.close(), apply: async (list) => (await s.one('select private.reapply_account_records($1) r', [JSON.stringify(list)])).r,
    who: async (sql) => (await s.q(sql)).map((r) => people.find(([user]) => user === r.user_id)?.[1]).sort().join() } }
  const SUSPENDED = 'select user_id from private.account_suspensions', LEAVING = 'select user_id from private.account_deletions', BANNED = 'select id as user_id from auth.users where banned_until > now()', MARKED = `select id as user_id from auth.users where raw_app_meta_data ->> 'account' = 'leaving'`

  const back = await restored()
  await step('a restored backup notices by itself that it is behind, and deletes nobody', async () => {
    await back.q(`update private.account_deletions set planned_at = now() - interval '20 days', due_at = now() - interval '1 day'`)
    const r = await back.server('compare_account_records', [...supabase.keys()], [...second.keys()]), none = await back.server('delete_due_account')
    return (r.ahead === 6 && none.status === 'unchecked') || { r, none }
  })
  await step('the records bring it up to date: deleted, kept, suspended, let in again and planned, each as it was last', async () => {
    const phone = await back.signIn(BEN), r = await back.apply(records)
    const state = { suspended: await back.who(SUSPENDED), banned: await back.who(BANNED), leaving: await back.who(LEAVING), marked: await back.who(MARKED), cal: (await back.q('select 1 from auth.users where id = $1', [CAL])).length,
      sessions: (await back.q('select 1 from auth.sessions where id = $1', [phone.session])).length, deletion: (await back.one(`select is_on from private.account_functions where name = 'deletion'`)).is_on }
    return (JSON.stringify(state) === JSON.stringify({ suspended: 'Ben', banned: 'Ben', leaving: 'Gil,Hal', marked: 'Gil,Hal', cal: 0, sessions: 0, deletion: false })
      && r.deleted === 1 && r.kept === 1 && r.suspended_again === 1 && r.lifted_again === 1 && r.planned_again === 1 && r.on_hold === 2 && r.administrators_left === 0) || { r, state }
  })
  await step('every deletion waits for a review, every record is copied again, and a second time changes nothing', async () => {
    const soon = (await back.one(`select count(*)::int n from private.account_deletions d where private.deletion_held(d.user_id) is distinct from 'restored'`)).n, uncopied = (await back.one('select count(*)::int n from private.account_records() where written_at is not null')).n
    const twice = await back.apply(records)
    return (soon === 0 && uncopied === 0 && Object.values(twice).every((n) => n === 0)) || { soon, uncopied, twice }
  })
  await step('afterwards both stores and the database agree again, and nothing in the stores is newer', async () => {
    const files = stores.map((store) => new Map(store))
    for (const { name, record } of await back.q('select * from public.account_records_to_write(500)')) { for (const store of files) store.set(name, record); await back.server('account_record_written', name) }
    const r = await back.server('compare_account_records', ...files.map((store) => [...store.keys()]))
    return (r.ahead === 0 && r.missing === 0) || r
  })
  await back.close()

  const other = await restored()
  await step('an older or a broken record changes nothing, and an unreadable list is refused as a whole', async () => {
    const old = await other.apply([{ kind: 'suspension', user_sha256: sha(EVE), state: 'lifted', noted_at: '2020-01-01T00:00:00Z' }])
    const bad = []
    for (const one1 of [{ kind: 'suspension', user_sha256: sha(EVE), state: 'done', noted_at: '2099-01-01T00:00:00Z' }, { kind: 'deletion', user_sha256: 'x', state: 'done', by_member: true, noted_at: '2099-01-01T00:00:00Z' }, { kind: 'deletion', user_sha256: sha(BEN), state: 'planned', by_member: true, noted_at: '2099-01-01T00:00:00Z' }, { kind: 'deletion', user_sha256: sha(BEN), state: 'done', by_member: true }]) bad.push((await other.failure(() => other.apply([...records, one1])))?.code)
    return (old.lifted_again === 0 && bad.join() === '22023,22023,22023,22023' && await other.who(SUSPENDED) === 'Eve' && (await other.q('select 1 from auth.users where id = $1', [CAL])).length === 1) || { old, bad }
  })
  await step('someone who is a full administrator in the backup is left alone and counted, and the database stays behind until the role is gone', async () => {
    await other.q('alter table public.app_admins disable trigger app_admins_open_account'); await other.q('insert into public.app_admins (user_id) values ($1)', [BEN]); await other.q('alter table public.app_admins enable trigger app_admins_open_account')
    const r = await other.apply(records), behind = await other.server('compare_account_records', [...supabase.keys()], [...second.keys()])
    await other.q('delete from public.app_admins where user_id = $1', [BEN]); const then = await other.apply(records)
    return (r.administrators_left === 1 && behind.ahead === 1 && then.suspended_again === 1 && then.administrators_left === 0) || { r, behind, then }
  })
  await step('the same with an empty list: nobody is changed, all functions are off, sessions are over and every plan waits', async () => {
    const empty = await restored(); await empty.q('update private.account_functions set is_on = true'); await empty.signIn(ADA)
    const r = await empty.apply([]), on = (await empty.q('select 1 from private.account_functions where is_on')).length, sessions = (await empty.q('select 1 from auth.sessions')).length, sealed = (await empty.one('select private.database_is_sealed() s')).s; await empty.close()
    return (r.on_hold === 3 && r.deleted === 0 && on === 0 && sessions === 0 && sealed) || { r, on, sessions, sealed }
  })
  await other.close()

  // ---- What nobody has a record of
  await step('a member kept the account, and the database was lost before that was copied: neither the job nor the step deletes them, whatever the stores say', async () => {
    // The stores and the backup both say "planned", the day has passed, and deletion is on. Loaded from a dump, another transaction wrote every row.
    const lost = await restored(), stale = [supabase, second].map(() => new Map())
    await lost.q(`update private.account_deletions set planned_at = now() - interval '20 days', due_at = now() - interval '1 day' where user_id = $1`, [HAL])
    await lost.q('create table public.copied as select * from private.database_seal'); await lost.q('delete from private.database_seal'); await lost.q('insert into private.database_seal select * from public.copied'); await lost.q('drop table public.copied')
    for (const { kind, user_sha256, version } of await lost.q('select * from private.account_records()')) for (const store of stale) store.set(`${kind}-${user_sha256}-${version}.json`, {})
    const compare1 = () => lost.server('compare_account_records', ...stale.map((store) => [...store.keys()]))
    const r = await compare1(), forgot = await lost.server('delete_due_account'), problem = (await lost.one('select problem from private.account_record_check')).problem, told = (await lost.q(`select 1 from public.notifications where kind = 'account.records' and title = 'Account deletions are on hold'`)).length
    // The step is done with the same stale records, deletion is turned on again, the stores agree, a month goes by.
    await lost.apply([]); await lost.q(`update private.account_functions set is_on = true where name = 'deletion'`); await lost.q(`update private.account_deletions set due_at = now() - interval '1 day' where user_id = $1`, [HAL]); await lost.q('update private.deletion_records set written_at = now()'); await lost.q('update private.suspension_records set written_at = now()')
    const agreed = await compare1(), after = await lost.server('delete_due_account'), next = await lost.server('account_records_next')
    const there = (await lost.q('select 1 from auth.users where id = $1', [HAL])).length
    // Only an administrator lets it go on, and then never sooner than a week.
    const admin = await lost.signIn(ADA), released = await lost.call(admin, 'admin_release_deletion', HAL), days = (await lost.one('select extract(epoch from due_at - now()) / 86400 as d from private.account_deletions where user_id = $1', [HAL])).d, soon = await lost.server('delete_due_account')
    await lost.q(`update private.account_deletions set due_at = now() - interval '1 minute' where user_id = $1`, [HAL]); await lost.q('update private.deletion_records set written_at = now()'); const finally1 = await lost.server('delete_due_account')
    await lost.close()
    return every([r.ahead === 0, r.remove.second.length === 0, forgot.status === 'unchecked', problem === 'restored', told === 2, agreed.ahead === 0, after.status === 'none', next.due === false, there === 1, released.status === 'released', Number(days) > 6.9, soon.status === 'none', finally1.status === 'deleted'])
  })
  await step('a record that turns up after the step still counts: the step itself is no newer decision', async () => {
    const late = await restored(), at = (await late.one('select noted_at from private.deletion_records where user_sha256 = $1', [sha(HAL)])).noted_at
    await late.apply(records)
    const kept = { kind: 'deletion', user_sha256: sha(HAL), state: 'stopped', by_member: true, noted_at: new Date(+new Date(at) + 1).toISOString() }
    const ben = records.find((r) => r.kind === 'suspension' && r.user_sha256 === sha(BEN)), lifted = { ...ben, state: 'lifted', noted_at: new Date(+new Date(ben.noted_at) + 1).toISOString() }
    const r = await late.apply([...records, kept, lifted]), who = [await late.who(SUSPENDED), await late.who(LEAVING)]; await late.close()
    return (r.kept === 1 && r.lifted_again === 1 && who.join('|') === '|Gil') || { r, who }
  })
  await step('the same records in any order and twice give the same', async () => {
    const [a, b] = [await restored(), await restored()], first = await a.apply(records), second1 = await b.apply([...records].reverse().concat(records))
    const same = JSON.stringify(first) === JSON.stringify(second1) && await a.who(SUSPENDED) === await b.who(SUSPENDED) && await a.who(LEAVING) === await b.who(LEAVING); await a.close(); await b.close()
    return same || { first, second1 }
  })

  // ---- A deletion waits while the account is suspended (A-05)
  await q('delete from private.account_suspensions'); await q('delete from private.account_deletions'); await q("update auth.users set banned_until = null, raw_app_meta_data = raw_app_meta_data - 'account'"); await q('delete from private.suspension_records'); await q('delete from private.deletion_records'); await q('delete from public.notifications'); supabase.clear(); second.clear()
  const due = (user) => q(`update private.account_deletions set planned_at = now() - interval '20 days', due_at = now() - interval '1 day' where user_id = $1`, [user]), settle = async () => { await write(); await compare() }
  const seen = async (user) => (await one('select private.account_condition($1) c', [user])).c, days = async (user) => Number((await one('select extract(epoch from due_at - now()) / 86400 as d from private.account_deletions where user_id = $1', [user]))?.d)
  await step('a member plans the deletion and is suspended: the day passes and nothing happens, everybody concerned can see why, and administrators are told every week', async () => {
    await plan(DEV, 10); const s = await call(ada, 'admin_suspend_account', DEV, 'x'); await due(DEV); await settle()
    const job = await server('delete_due_account'), next = await server('account_records_next'), condition = await seen(DEV), status = (await one('select private.account_status($1) s', [DEV])).s
    const reminded = await server('claim_account_reminders'), first = await q(`select title, body, dedup_key from public.notifications where kind = 'account.deletion_held'`); await server('claim_account_reminders'); const same = (await q(`select 1 from public.notifications where kind = 'account.deletion_held'`)).length
    await q(`update private.account_deletions set review_told_at = now() - interval '8 days'`); await q(`update public.notifications set dedup_key = dedup_key || ':last week' where kind = 'account.deletion_held'`); await server('claim_account_reminders'); const week = (await q(`select 1 from public.notifications where kind = 'account.deletion_held'`)).length
    return every([s.deletion_held === true, job.status === 'none', next.due === false, condition.deletion.held === 'suspension', status.deletion.held === 'suspension', reminded.length === 0, first.length === 2, first.every((n) => !/Dev/.test(n.title + n.body)), same === 2, week === 4])
  })
  await step('an administrator reviews it: it goes ahead a week later, written down without a name for whoever is gone; nobody else may, and not twice', async () => {
    const ben = await signIn(BEN), member = await failure(() => call(ben, 'admin_release_deletion', DEV)), r = await call(ada, 'admin_release_deletion', DEV), left = await days(DEV), again = await call(ada, 'admin_release_deletion', DEV), nobody = await call(ada, 'admin_release_deletion', EVE)
    const entry = (await one(`select changes from private.audit_changes where entity_type = 'account' and changes ? 'deletion_review' order by id desc limit 1`)).changes
    await settle(); const early = await server('delete_due_account'), shown = await seen(DEV); await due(DEV); await settle(); const goes = await server('delete_due_account')
    return every([member?.code === '42501', r.status === 'released', r.suspended === true, r.by_member === true, left > 6.9 && left < 7.1, again.status === 'already', nobody.status === 'already', entry.deletion_review.to === 'goes ahead', early.status === 'none', shown.deletion.held === undefined, goes.status === 'deleted'])
  })
  await step('lifting the suspension ends the hold too and leaves a week; a new suspension holds it again', async () => {
    await plan(EVE, 10); await call(ada, 'admin_suspend_account', EVE, 'x'); await due(EVE); const r = await call(ada, 'admin_lift_suspension', EVE), left = await days(EVE), open = await seen(EVE)
    await call(ada, 'admin_suspend_account', EVE, 'x'); await call(ada, 'admin_release_deletion', EVE); await call(ada, 'admin_lift_suspension', EVE); await call(ada, 'admin_suspend_account', EVE, 'x'); const again = await seen(EVE)
    return every([r.status === 'lifted', Boolean(r.due_at), r.by_member === true, r.held === false, left > 6.9, open.deletion.held === undefined, again.deletion.held === 'suspension'])
  })
  await step('a deletion an administrator plans for somebody who is suspended needs no second review; one planned before the suspension does', async () => {
    await call(ada, 'admin_suspend_account', FAY, 'x'); await db.exec("select pg_sleep(0.01)"); await call(ada, 'admin_plan_deletion', FAY, (await one('select lower(coalesce(username, btrim(display_name))) c from public.profiles where id = $1', [FAY])).c, 'x'); const known = await seen(FAY)
    await call(ada, 'admin_lift_suspension', FAY); await call(ada, 'admin_suspend_account', FAY, 'x'); const later = await seen(FAY)
    return (known.deletion.held === undefined && later.deletion.held === 'suspension') || { known, later }
  })
  await step('an open appeal comes first: the review waits for the answer', async () => {
    await q(`insert into private.account_appeals (user_id, about, decision_id, message) values ($1, 'suspension', gen_random_uuid(), 'x')`, [EVE]); const r = await call(ada, 'admin_release_deletion', EVE)
    const answered = await call(ada, 'admin_answer_appeal', (await one('select id from private.account_appeals where user_id = $1', [EVE])).id, 'declined', 'x')
    return (r.status === 'appeal' && answered.held === true) || { r, answered }
  })

  // ---- From the independent audit
  await step('whoever was removed before there were records is recorded as gone, but not a joined account and not a number that is an account again (A-04)', async () => {
    const sql = readFileSync(new URL('../../../supabase/migrations/20270123000700_account_records.sql', import.meta.url), 'utf8'), from = sql.indexOf("insert into private.deletion_records (user_sha256, state, by_member, noted_at)\n  select distinct on"), take = sql.slice(from, sql.indexOf(';', from) + 1)
    await db.exec('begin'); await q('delete from private.deletion_records'); await q('delete from private.member_removals'); for (const who of ['gone', 'gone', 'joined', BEN]) await q(`insert into private.member_removals (removed_by, user_sha256, outcome, removed_at) values ($1, $2, '{}', now() - interval '90 days')`, [ADA, sha(who)])
    await q(`insert into private.account_consolidations (canonical_user_id, secondary_sha256, ownership_basis, counts) values ($1, $2, 'signed_in_to_both', '{}')`, [ABE, sha('joined')])
    if (from > 0) await db.exec(take); const rows = await q('select user_sha256, state from private.deletion_records'); await db.exec('rollback')
    return (rows.length === 1 && rows[0].user_sha256 === sha('gone') && rows[0].state === 'done') || rows
  })
  await step('an account locked by hand before a suspension stays locked when it is lifted (A-07)', async () => {
    const until = async () => (await one('select banned_until b from auth.users where id = $1', [GIL])).b
    await q(`update auth.users set banned_until = now() + interval '30 days' where id = $1`, [GIL]); const before = +new Date(await until()); await call(ada, 'admin_suspend_account', GIL, 'x'); const during = +new Date(await until()), r = await call(ada, 'admin_lift_suspension', GIL), after = +new Date(await until())
    await q('update auth.users set banned_until = null where id = $1', [GIL]); await call(ada, 'admin_suspend_account', GIL, 'x'); const plain = await call(ada, 'admin_lift_suspension', GIL), open = await until()
    return every([r.locked === true, after === before, during > before, plain.locked === false, open === null])
  })
  await step('the audit log hands the entries about accounts only to an application that can show them (A-02)', async () => {
    const kinds = async (filter) => new Set((await call(ada, 'admin_audit_log', filter)).events.flatMap((e) => e.changes.map((c) => c.entity_type)))
    const old = await kinds({ kinds: 'all' }), older = await kinds({}), now = await kinds({ kinds: 'all_and_accounts' })
    return every([!old.has('account'), !old.has('account_appeal'), !older.has('account'), now.has('account'), now.has('account_appeal')])
  })
}
