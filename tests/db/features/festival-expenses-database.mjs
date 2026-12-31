import { dbSession } from '../../helpers/database/db-session.mjs'
// Festival-wide expenses (MIG-089, FT-0097, DEC-573) inside the canonical database suite: owner-only privacy, the batch save, the
// festival-only rule, cascade and independence from day expenses, member removal and account consolidation. All data is synthetic.
// PGlite is one session: real roles, PostgREST and concurrent sessions are covered by `npm run test:auth`.

const id = (n) => `f0970000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad) // administrator
const BEN = id(1)
const CAL = id(2)
const DEE = id(3) // a duplicate of Cal, consolidated into Cal
const GUS = id(4) // removed with festival expenses
const OUTSIDER = id(0xff) // an Auth account with no profile
const FESTIVAL = id(0x100)
const OTHER_FESTIVAL = id(0x101)
const TOUR = id(0x102)
const DAY_ONE = id(0x201)
const DAY_TWO = id(0x202)
const PEOPLE = [
  { id: ADA, email: 'fx0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'fx1@example.test', name: 'Ben Member' },
  { id: CAL, email: 'fx2@example.test', name: 'Cal Member' }, { id: DEE, email: 'fx3@example.test', name: 'Dee Duplicate' },
  { id: GUS, email: 'fx4@example.test', name: 'Gus Gone' },
]

export async function festivalExpensesChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db, { headers: true })
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }

  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const { id: user, email, name } of PEOPLE) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, email, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  for (const [user, username] of [[BEN, 'ben_fx'], [CAL, 'cal_fx'], [DEE, 'dee_fx'], [GUS, 'gus_fx']]) {
    await member(user, () => one('select public.set_my_username($1)', [username]))
  }
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'fx-out@example.test', now(), '{"provider":"email"}', '{}')`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])

  await db.query(`insert into public.show_series (id, name, slug, type) values ($1, 'Synthetic Fest', 'synthetic-fest', 'festival'), ($2, 'Other Fest', 'other-fest', 'festival'), ($3, 'Synthetic Tour', 'synthetic-tour', 'tour')`, [FESTIVAL, OTHER_FESTIVAL, TOUR])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values
    ($1, 'Fest Day One', '2026-07-10T20:00:00Z', '16:00', 'Grounds', 'City', $3), ($2, 'Fest Day Two', '2026-07-11T20:00:00Z', '16:00', 'Grounds', 'City', $3)`, [DAY_ONE, DAY_TWO, FESTIVAL])

  const save = (user, series, expected, changes) => member(user, () => q('select * from public.save_festival_costs($1, $2, $3)', [series, JSON.stringify(expected), JSON.stringify(changes)]))
  const listed = (user, series = FESTIVAL) => q('select id, category, amount_minor, note, created_at, updated_at from public.festival_costs where user_id = $1 and series_id = $2 order by created_at, id', [user, series])
  const expect = (rows) => rows.map((r) => ({ id: r.id, updated_at: r.updated_at.toISOString() }))

  // -- Saving ------------------------------------------------------------------------------------------------------------------
  const first = await save(BEN, FESTIVAL, [], { inserts: [
    { category: 'ticket', amount_minor: 29900, note: ' 3-day pass ' }, { category: 'lodging', amount_minor: 41000, note: null }, { category: 'travel', amount_minor: 12000, note: '' }] })
  ok('festival expenses: several are saved in one call, in the order entered, owned by the caller in USD',
    first.map((r) => r.category).join() === 'ticket,lodging,travel' && first.every((r) => r.user_id === BEN && r.series_id === FESTIVAL && r.currency === 'USD') &&
    first[0].note === '3-day pass' && first[2].note === null, JSON.stringify(first))

  const before = await listed(BEN)
  await save(BEN, FESTIVAL, expect(before), {
    inserts: [{ category: 'food_drink', amount_minor: 2500, note: 'camp food' }],
    updates: [{ id: before[0].id, category: 'ticket', amount_minor: 31900, note: '3-day pass' }, { id: before[1].id, category: 'lodging', amount_minor: 41000, note: null }],
    deletes: [before[2].id],
  })
  const after = await listed(BEN)
  ok('festival expenses: one call adds, edits and removes together; unchanged rows keep their id and updated_at',
    after.length === 3 && after[0].amount_minor === 31900 && after[1].updated_at.getTime() === before[1].updated_at.getTime() &&
    !after.some((r) => r.id === before[2].id) && after[2].category === 'food_drink', JSON.stringify(after))

  const snapshot = JSON.stringify(await listed(BEN))
  const invalid = await failure(() => save(BEN, FESTIVAL, expect(after), { inserts: [{ category: 'ticket', amount_minor: 100 }, { category: 'travel', amount_minor: 0 }] }))
  const badCategory = await failure(() => save(BEN, FESTIVAL, expect(after), { inserts: [{ category: 'yacht', amount_minor: 100 }] }))
  const fraction = await failure(() => save(BEN, FESTIVAL, expect(after), { inserts: [{ category: 'other', amount_minor: 10.5 }] }))
  ok('festival expenses: one invalid item, an unknown category or a fractional amount refuses the whole save and nothing is written',
    [invalid, badCategory, fraction].every((e) => e?.code === '22023') && JSON.stringify(await listed(BEN)) === snapshot)
  const stale = await failure(() => save(BEN, FESTIVAL, expect(before), { inserts: [{ category: 'other', amount_minor: 100 }] }))
  ok('festival expenses: a stale list is refused with PT409 and nothing is written', stale?.code === 'PT409' && stale.message === 'expenses_changed' && JSON.stringify(await listed(BEN)) === snapshot)
  const twice = await failure(() => save(BEN, FESTIVAL, expect(after), { updates: [{ id: after[0].id, category: 'ticket', amount_minor: 1, note: null }], deletes: [after[0].id] }))
  ok('festival expenses: an expense cannot be both edited and removed in one save', twice?.code === '22023')
  const missing = await failure(() => save(BEN, id(0x999), [], { inserts: [{ category: 'other', amount_minor: 100 }] }))
  ok('festival expenses: an unknown group is P0002', missing?.code === 'P0002')

  // -- A free pass (MIG-144) ----------------------------------------------------------------------------------------------------
  const pass = await save(CAL, OTHER_FESTIVAL, [], { inserts: [{ category: 'ticket', amount_minor: 0, note: 'guest list' }] })
  const freeStay = await failure(() => member(CAL, () => q(`insert into public.festival_costs (series_id, user_id, category, amount_minor) values ($1, $2, 'lodging', 0)`, [OTHER_FESTIVAL, CAL])))
  const tooMuch = await failure(() => member(CAL, () => q(`insert into public.festival_costs (series_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 1000000001)`, [OTHER_FESTIVAL, CAL])))
  ok('MIG-144: a pass may be free, nothing else may, and the upper limit stays', pass.length === 1 && pass[0].amount_minor === 0 && freeStay?.code === '23514' && tooMuch?.code === '23514', JSON.stringify([pass, freeStay?.code, tooMuch?.code]))
  await save(CAL, OTHER_FESTIVAL, expect(await listed(CAL, OTHER_FESTIVAL)), { deletes: [pass[0].id] })

  // -- Festival only -----------------------------------------------------------------------------------------------------------
  const onTour = await failure(() => save(BEN, TOUR, [], { inserts: [{ category: 'travel', amount_minor: 5000 }] }))
  const directTour = await failure(() => member(BEN, () => q(`insert into public.festival_costs (series_id, user_id, category, amount_minor) values ($1, $2, 'travel', 5000)`, [TOUR, BEN])))
  ok('festival expenses: only a festival can hold them (the save and a direct insert both refuse a tour)',
    onTour?.code === '22023' && onTour.hint === 'not_festival' && directTour?.code === '22023' && (await q('select 1 from public.festival_costs where series_id = $1', [TOUR])).length === 0, `${onTour?.code}/${directTour?.code}`)

  // -- Owner-only privacy (DEC-012) ---------------------------------------------------------------------------------------------
  await save(CAL, FESTIVAL, [], { inserts: [{ category: 'lodging', amount_minor: 66000, note: 'cabin' }] })
  const seenByCal = await member(CAL, () => q('select user_id, amount_minor from public.festival_costs'))
  const seenByAdmin = await member(ADA, () => q('select id from public.festival_costs'))
  const seenByOutsider = await member(OUTSIDER, () => q('select id from public.festival_costs'))
  const foreignWrite = await failure(() => member(CAL, () => q(`insert into public.festival_costs (series_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 1)`, [FESTIVAL, BEN])))
  const foreignEdit = await member(CAL, () => q('update public.festival_costs set amount_minor = 1 where user_id = $1 returning id', [BEN]))
  const foreignDelete = await member(CAL, () => q('delete from public.festival_costs where user_id = $1 returning id', [BEN]))
  const outsiderWrite = await failure(() => save(OUTSIDER, FESTIVAL, [], { inserts: [{ category: 'other', amount_minor: 100 }] }))
  const anon = await failure(() => as('anon', null, () => q('select id from public.festival_costs')))
  const service = await failure(() => as('service_role', null, () => q('select id from public.festival_costs')))
  ok('festival expenses are owner-only: another member, an administrator, a non-member, anon and the service role read none of them',
    seenByCal.length === 1 && seenByCal[0].user_id === CAL && seenByAdmin.length === 0 && seenByOutsider.length === 0 && anon?.code === '42501' && service?.code === '42501', JSON.stringify({ seenByCal, seenByAdmin, seenByOutsider }))
  ok('festival expenses: nobody can write, edit or delete another member\'s, and a non-member cannot record any',
    foreignWrite?.code === '42501' && foreignEdit.length === 0 && foreignDelete.length === 0 && outsiderWrite?.code === '42501' && JSON.stringify(await listed(BEN)) === snapshot, JSON.stringify([foreignWrite?.code, outsiderWrite?.code]))
  const exposing = await q(`select n.nspname || '.' || p.proname f from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private') and p.prosrc ilike '%festival_costs%' order by 1`)
  const views = await q(`select viewname from pg_views where schemaname in ('public', 'private') and definition ilike '%festival_costs%'`)
  // MIG-192 (DEC-1065): full administrators see how many members enter costs and how many entries there are, for shows and festivals together. It reads no amount.
  const { prosrc: usage } = await one("select prosrc from pg_proc where proname = 'admin_feature_usage'")
  ok('festival expenses: the count of feature use reads no amount, currency, category or festival', !/amount|currency|category|series_id/.test(usage))
  ok('festival expenses: no view and no public function reads them across members (only the caller-scoped save, delete_group, whose answer is the same with and without any: groupPermissionsChecks, and the count of feature use), so no total of money exists for anyone else',
    views.length === 0 && exposing.filter((r) => r.f.startsWith('public.')).map((r) => r.f).join() === 'public.admin_feature_usage,public.delete_group,public.save_festival_costs', JSON.stringify({ views, exposing }))
  const grants = await q(`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = 'festival_costs' and grantee in ('public', 'anon', 'authenticated', 'service_role') order by 1, 2`)
  ok('festival expenses: only authenticated holds table privileges (select, delete) and the same column grants as show costs',
    grants.every((g) => g.grantee === 'authenticated') && grants.map((g) => g.privilege_type).join() === 'DELETE,SELECT' &&
    (await one(`select count(*)::int n from pg_policies where tablename = 'festival_costs' and permissive = 'PERMISSIVE'`)).n === 4 &&
    (await one(`select count(*)::int n from information_schema.column_privileges where table_name = 'festival_costs' and grantee = 'authenticated' and privilege_type = 'UPDATE'`)).n === 4, JSON.stringify(grants))
  const fn = await one(`select p.prosecdef, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth, has_function_privilege('service_role', p.oid, 'execute') service
    from pg_proc p where p.proname = 'save_festival_costs'`)
  ok('festival expenses: the batch save is security invoker, for authenticated only', fn.prosecdef === false && fn.anon === false && fn.auth === true && fn.service === false, JSON.stringify(fn))

  // -- Independence from day expenses and from the group's shows ---------------------------------------------------------------
  await member(BEN, () => q(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 8000)`, [DAY_ONE, BEN]))
  const dayCosts = (await q('select count(*)::int n, sum(amount_minor)::int s from public.show_costs where user_id = $1', [BEN]))[0]
  const festTotal = (await q('select sum(amount_minor)::int s from public.festival_costs where user_id = $1 and series_id = $2', [BEN, FESTIVAL]))[0].s
  ok('festival expenses are separate from day expenses: saving festival-wide ones never creates, copies or changes a day expense, and the day total excludes them',
    dayCosts.n === 1 && dayCosts.s === 8000 && festTotal === 31900 + 41000 + 2500, JSON.stringify({ dayCosts, festTotal }))
  await db.query('update public.shows set series_id = null where id = $1', [DAY_TWO])
  await db.query('update public.shows set recycled_at = now() where id = $1', [DAY_ONE])
  ok('festival expenses stay when a day leaves the group or is recycled, and the day expense is untouched',
    (await listed(BEN)).length === 3 && (await one('select count(*)::int n from public.show_costs where user_id = $1', [BEN])).n === 1)
  await db.query('update public.shows set recycled_at = null where id = $1', [DAY_ONE])
  await db.query('update public.shows set series_id = $2 where id = $1', [DAY_TWO, FESTIVAL])
  await save(CAL, OTHER_FESTIVAL, [], { inserts: [{ category: 'ticket', amount_minor: 10000, note: 'will go with the group' }] })
  await db.query(`update public.show_series set type = 'other' where id = $1`, [OTHER_FESTIVAL])
  const changed = await listed(CAL, OTHER_FESTIVAL)
  const addAfterChange = await failure(() => save(CAL, OTHER_FESTIVAL, expect(changed), { inserts: [{ category: 'other', amount_minor: 100 }] }))
  const removeAfterChange = await save(CAL, OTHER_FESTIVAL, expect(changed), { deletes: [changed[0].id] })
  ok('festival expenses: a group that stops being a festival keeps its rows, which can still be removed but not added to',
    changed.length === 1 && addAfterChange?.code === '22023' && removeAfterChange.length === 0)
  await db.query(`update public.show_series set type = 'festival' where id = $1`, [OTHER_FESTIVAL])
  await save(CAL, OTHER_FESTIVAL, [], { inserts: [{ category: 'travel', amount_minor: 7000 }] })
  await db.query('delete from public.show_series where id = $1', [OTHER_FESTIVAL])
  ok('festival expenses are deleted with their festival (cascade), whoever recorded them', (await q('select 1 from public.festival_costs where series_id = $1', [OTHER_FESTIVAL])).length === 0)

  // -- Member removal ----------------------------------------------------------------------------------------------------------
  await save(GUS, FESTIVAL, [], { inserts: [{ category: 'ticket', amount_minor: 15000 }, { category: 'lodging', amount_minor: 20000 }] })
  const hold = (await one('select private.account_lifecycle_hold($1) h', [GUS])).h
  const plan = (await member(ADA, () => one('select public.admin_member_removal_preview($1) r', [GUS]))).r
  ok('member removal: festival-wide expenses hold the account against a removal outside the lifecycle and are counted in the preview', hold === 'member' && plan.delete.festival_costs === 2 && plan.delete.show_costs === 0, JSON.stringify([hold, plan.delete]))
  const removed = (await member(ADA, () => one('select public.admin_remove_member($1, $2, $3) r', [GUS, plan.confirm_with, plan.digest]))).r
  ok('member removal: the approved count of festival-wide expenses is deleted with the member and nobody else\'s',
    removed.delete.festival_costs === 2 && (await q('select 1 from public.festival_costs where user_id = $1', [GUS])).length === 0 && (await listed(BEN)).length === 3 && (await listed(CAL)).length === 1)

  // -- Account consolidation ---------------------------------------------------------------------------------------------------
  await save(DEE, FESTIVAL, [], { inserts: [{ category: 'lodging', amount_minor: 66000, note: 'cabin' }, { category: 'parking', amount_minor: 4000, note: null }] })
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [DEE])
  const preview = (await one('select private.preview_consolidation($1, $2, false, false) r', [CAL, DEE])).r
  const done = (await one('select private.consolidate_accounts($1, $2, $3, $4, $5, $6, false, false) r', [CAL, DEE, ADA, 'signed_in_to_both', preview.digest, preview.confirm_with])).r
  const keptCosts = await listed(CAL)
  const archive = await q(`select reason, count(*)::int n from private.consolidation_archive where source = 'festival_costs' group by reason order by reason`)
  ok('account consolidation: festival-wide expenses move to the kept account, none is lost, and an identical one is noted as a possible duplicate (never removed)',
    done.status === 'consolidated' && keptCosts.length === 3 && (await q('select 1 from public.festival_costs where user_id = $1', [DEE])).length === 0 &&
    archive.map((a) => `${a.reason}:${a.n}`).join() === 'moved:2,possible_duplicate:1', JSON.stringify({ done: done.status, keptCosts: keptCosts.length, archive }))
}
