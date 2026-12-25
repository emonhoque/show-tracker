import { dbSession } from '../../helpers/database/db-session.mjs'
// FT-0305: the member's opt-out of attendance-name sharing and the one function that applies it. Synthetic data only. The
// rule under test: a member who opted out is never returned for sharing, whoever asks; members are included unless they opt
// out; only members can ask, and only for names.

const id = (n) => `35000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [ASK, AVA, BEN, CORA, DEV, EVE, OUTSIDER] = [id(1), id(2), id(3), id(4), id(5), id(6), id(0xff)]

export async function attendanceNameSharingChecks(db, ok) {
  const { q, one, as, member, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }

  await db.exec('alter table auth.users add column if not exists banned_until timestamptz')
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ASK, 'Ask Viewer'], [AVA, 'Ava Stone'], [BEN, 'Ben Lindqvist'], [CORA, 'Cora Reyes'], [DEV, 'Dev Okafor'], [EVE, 'Eve Frozen']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(/ /g, '.')}@example.test`, JSON.stringify({ display_name: name })])
  }
  const show = async (title, days) => (await one(`insert into public.shows (title, date_time, venue, time_local) values ($1, now() + make_interval(days => $2), 'Venue', '20:00') returning id`, [title, days])).id
  const [upcoming, past, empty] = [await show('Upcoming', 10), await show('Past', -10), await show('Nobody', 20)]
  // RSVP order is the time of the last change.
  const rsvp = (user, showId, status, minutesAgo, name = null) => db.query(
    `insert into public.rsvps (show_id, user_id, status, updated_at, name) values ($1, $2, $3, now() - make_interval(mins => $4), $5)`, [showId, user, status, minutesAgo, name])
  for (const showId of [upcoming, past]) {
    await rsvp(CORA, showId, 'going', 50); await rsvp(AVA, showId, 'going', 40); await rsvp(BEN, showId, 'going', 30)
    await rsvp(DEV, showId, 'maybe', 20); await rsvp(EVE, showId, 'going', 10)
  }
  await db.query("insert into public.rsvps (show_id, name, status, updated_at) values ($1, 'Legacy Leo', 'going', now() - interval '60 minutes')", [upcoming])
  const summaryFor = (user, showId) => member(user, async () => (await q('select going_count, shared_names from public.show_attendee_summary($1)', [showId]))[0])
  const names = async (user, showId) => (await summaryFor(user, showId)).shared_names

  await step('members are included by default: no preference row means the name may be shared', async () => {
    const rows = await names(ASK, upcoming)
    return (rows.includes('Ava Stone') && rows.includes('Ben Lindqvist') && rows.includes('Cora Reyes')) || JSON.stringify(rows)
  })
  await step('only Going counts, in RSVP order (the last change, oldest first); Maybe and Not going never appear', async () => {
    return JSON.stringify(await names(ASK, upcoming)) === JSON.stringify(['Cora Reyes', 'Ava Stone', 'Ben Lindqvist', 'Eve Frozen']) || JSON.stringify(await names(ASK, upcoming))
  })
  await step('a past show gives the same Going members: who went', async () => JSON.stringify(await names(ASK, past)) === JSON.stringify(['Cora Reyes', 'Ava Stone', 'Ben Lindqvist', 'Eve Frozen']) || JSON.stringify(await names(ASK, past)))
  await step('a historical name without an account is never returned', async () => !(await names(ASK, upcoming)).includes('Legacy Leo'))
  await step('a show nobody is going to returns nothing, and an unknown show returns nothing', async () =>
    (await names(ASK, empty)).length === 0 && (await names(ASK, id(0xdead))).length === 0)

  await step('the member saves their own choice, and it is stored on their own row only', async () => {
    const saved = await member(AVA, () => one('select public.set_my_attendance_name_sharing(false) v'))
    const rows = await q('select user_id, share_attendance_names s from public.member_preferences where user_id = any($1)', [[ASK, AVA, BEN]])
    return (saved.v === false && rows.length === 1 && rows[0].user_id === AVA && rows[0].s === false) || JSON.stringify([saved, rows])
  })
  await step('an opted-out member is not returned to anyone, for an upcoming or a past show, not even to themselves', async () => {
    const forOthers = [...await names(ASK, upcoming), ...await names(ASK, past), ...await names(BEN, upcoming)]
    const forSelf = await names(AVA, upcoming)
    return (!forOthers.includes('Ava Stone') && !forSelf.includes('Ava Stone') && forOthers.includes('Ben Lindqvist')) || JSON.stringify([forOthers, forSelf])
  })
  await step('the choice is reversible and takes effect at once', async () => {
    await member(AVA, () => q('select public.set_my_attendance_name_sharing(true)'))
    const back = (await names(ASK, upcoming)).includes('Ava Stone')
    await member(AVA, () => q('select public.set_my_attendance_name_sharing(false)'))
    return (back && !(await names(ASK, upcoming)).includes('Ava Stone')) || 'not applied at once'
  })
  await step('another preference saved later does not undo the choice, and the choice does not disturb it', async () => {
    await member(AVA, () => q('select public.set_my_expense_visibility(true)'))
    const row = await one('select show_expenses_by_default e, share_attendance_names s from public.member_preferences where user_id = $1', [AVA])
    return (row.e === true && row.s === false) || JSON.stringify(row)
  })
  await step('saving the sharing choice first leaves expense visibility at its default', async () => {
    await member(BEN, () => q('select public.set_my_attendance_name_sharing(true)'))
    const row = await one('select show_expenses_by_default e, share_attendance_names s from public.member_preferences where user_id = $1', [BEN])
    return (row.e === false && row.s === true) || JSON.stringify(row)
  })

  await step('a frozen account is not returned', async () => {
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [EVE])
    const rows = await names(ASK, upcoming)
    await db.query('update auth.users set banned_until = null where id = $1', [EVE])
    return !rows.includes('Eve Frozen') || JSON.stringify(rows)
  })

  // -- Who can read and write -------------------------------------------------------------------------------------------
  await step('another member cannot read or change a member\'s stored choice', async () => {
    const read = await member(ASK, () => q('select * from public.member_preferences'))
    const change = await member(ASK, () => q('update public.member_preferences set share_attendance_names = true where user_id = $1 returning 1', [AVA]))
    return (read.length === 0 && change.length === 0 && (await one('select share_attendance_names s from public.member_preferences where user_id = $1', [AVA])).s === false) || JSON.stringify([read, change])
  })
  await step('the choice has no other writer: no direct insert of other columns, no change to another row, no null', async () => {
    const other = await failure(() => member(ASK, () => q('insert into public.member_preferences (user_id, share_attendance_names) values ($1, false)', [AVA])))
    const nothing = await failure(() => member(ASK, () => q('select public.set_my_attendance_name_sharing(null)')))
    return (/row-level security|duplicate key/.test(other?.message ?? '') && /Choose whether/.test(nothing?.message ?? '')) || JSON.stringify([other?.message, nothing?.message])
  })
  await step('a signed-in account without a profile is refused by both functions; anonymous callers have no execute right', async () => {
    const read = await failure(() => member(OUTSIDER, () => q('select * from public.show_attendee_summary($1)', [upcoming])))
    const write = await failure(() => member(OUTSIDER, () => q('select public.set_my_attendance_name_sharing(true)')))
    const anonRead = await failure(() => as('anon', null, () => q('select * from public.show_attendee_summary($1)', [upcoming])))
    const anonWrite = await failure(() => as('anon', null, () => q('select public.set_my_attendance_name_sharing(true)')))
    return (/Only members/.test(read?.message ?? '') && /Only members/.test(write?.message ?? '') && /permission denied/.test(anonRead?.message ?? '') && /permission denied/.test(anonWrite?.message ?? ''))
      || JSON.stringify([read?.message, write?.message, anonRead?.message, anonWrite?.message])
  })
  await step('the member function returns the count and the shared names and nothing else, and is not open to the service role', async () => {
    const columns = (await q("select a.attname from pg_proc p join pg_namespace n on n.oid = p.pronamespace, unnest(p.proargnames, p.proargmodes) with ordinality as a(attname, mode, i) where n.nspname = 'public' and p.proname = 'show_attendee_summary' and a.mode = 't'")).map((row) => row.attname)
    const service = await failure(() => as('service_role', null, () => q('select * from public.show_attendee_summary($1)', [upcoming])))
    const definer = await one("select prosecdef d, proconfig c from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname = 'show_attendee_summary'")
    return (JSON.stringify(columns) === '["going_count","shared_names"]' && /permission denied/.test(service?.message ?? '') && definer.d === true && definer.c.includes('search_path=""')) || JSON.stringify([columns, service?.message, definer])
  })

  // -- FT-0388 (V2.2.1): the "Show Tracker" name on exported images, another private preference of the member -------------
  await step('the export name is on by default, saved on the caller\'s own row only, and leaves the other choices alone', async () => {
    const before = await one('select export_brand_name b, share_attendance_names s from public.member_preferences where user_id = $1', [AVA])
    const saved = await member(AVA, () => one('select public.set_my_export_brand_name(false) v'))
    const after = await one('select export_brand_name b, share_attendance_names s from public.member_preferences where user_id = $1', [AVA])
    const others = await q('select 1 from public.member_preferences where not export_brand_name and user_id <> $1', [AVA])
    return (before.b === true && saved.v === false && after.b === false && after.s === before.s && others.length === 0) || JSON.stringify([before, saved, after, others])
  })
  await step('the export name has no other writer: no null, no outsider, no anonymous caller', async () => {
    const nothing = await failure(() => member(ASK, () => q('select public.set_my_export_brand_name(null)')))
    const outsider = await failure(() => member(OUTSIDER, () => q('select public.set_my_export_brand_name(false)')))
    const anon = await failure(() => as('anon', null, () => q('select public.set_my_export_brand_name(false)')))
    return (/Choose whether/.test(nothing?.message ?? '') && /Only members/.test(outsider?.message ?? '') && /permission denied/.test(anon?.message ?? '')) || JSON.stringify([nothing?.message, outsider?.message, anon?.message])
  })

  // -- FT-0381 (V2.2.1): which Passport stamps the member has watched being pressed -----------------------------------------
  const stamped = async (user) => (await one('select passport_stamped k from public.member_preferences where user_id = $1', [user]))?.k
  const press = (keys, user = AVA) => member(user, () => q('select public.add_my_passport_stamps($1)', [keys]))
  await step('the Passport record starts empty, only ever grows, holds each key once and leaves other choices alone', async () => {
    const before = await stamped(AVA)
    await press(['venue:a', 'venue:b', 'venue:a'])
    await press(['venue:b', 'venue:c'])
    const row = await one('select share_attendance_names s, export_brand_name b from public.member_preferences where user_id = $1', [AVA])
    return (before === null && JSON.stringify([...await stamped(AVA)].sort()) === '["venue:a","venue:b","venue:c"]' && row.s === false && row.b === false) || JSON.stringify([before, await stamped(AVA), row])
  })
  await step('the Passport record refuses empty lists, empty keys, outsiders and anonymous callers, and nobody else reads it', async () => {
    const bad = [await failure(() => press([])), await failure(() => press(['']))]
    const outsider = await failure(() => press(['venue:a'], OUTSIDER))
    const anon = await failure(() => as('anon', null, () => q("select public.add_my_passport_stamps(array['venue:a'])")))
    const read = await member(ASK, () => q('select passport_stamped from public.member_preferences where user_id = $1', [AVA]))
    return (bad.every((e) => e?.code === '22023') && /Only members/.test(outsider?.message ?? '') && /permission denied/.test(anon?.message ?? '') && read.length === 0) || JSON.stringify([bad.map((e) => e?.code), outsider?.message, anon?.message, read])
  })

  // -- The projection the Discord bot service reads (bot contract section 5) --------------------------------------------------
  const summary = (sql = 'select * from public.show_attendance_public_summary', params = []) => as('service_role', null, () => q(sql, params))
  const forShow = async (showId) => (await summary('select going_count, shared_names from public.show_attendance_public_summary where show_id = $1', [showId]))[0]
  await db.query("update auth.users set banned_until = null")
  await db.query("delete from public.member_preferences")
  await member(AVA, () => q('select public.set_my_attendance_name_sharing(false)'))
  await step('the summary counts every active member who is Going, opt-outs included, and names only those who share, in RSVP order', async () => {
    const row = await forShow(upcoming)
    // Cora, Ava (opted out), Ben, Eve are Going; Dev is Maybe; the historical name has no account.
    return (row.going_count === 4 && JSON.stringify(row.shared_names) === JSON.stringify(['Cora Reyes', 'Ben Lindqvist', 'Eve Frozen'])) || JSON.stringify(row)
  })
  await step('a show nobody is going to has no row, and an unclaimed historical name is neither counted nor named', async () =>
    (await forShow(empty)) === undefined && (await forShow(upcoming)).going_count === 4)
  await step('the summary is read at the time of the question: a preference change shows at once, both ways', async () => {
    await member(AVA, () => q('select public.set_my_attendance_name_sharing(true)'))
    const on = await forShow(upcoming)
    await member(CORA, () => q('select public.set_my_attendance_name_sharing(false)'))
    const off = await forShow(upcoming)
    await member(CORA, () => q('select public.set_my_attendance_name_sharing(true)'))
    await member(AVA, () => q('select public.set_my_attendance_name_sharing(false)'))
    return (on.going_count === 4 && on.shared_names.includes('Ava Stone') && off.going_count === 4 && !off.shared_names.includes('Cora Reyes') && off.shared_names.includes('Ava Stone'))
      || JSON.stringify([on, off])
  })
  await step('a frozen account is in neither the count nor the names', async () => {
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [EVE])
    const row = await forShow(upcoming)
    await db.query('update auth.users set banned_until = null where id = $1', [EVE])
    return (row.going_count === 3 && !row.shared_names.includes('Eve Frozen')) || JSON.stringify(row)
  })
  await step('member images and the bot read the same figures: show_attendee_summary is the row of the view', async () => {
    for (const showId of [upcoming, past]) {
      const view = await forShow(showId)
      const mine = await summaryFor(ASK, showId)
      if (JSON.stringify(mine) !== JSON.stringify(view)) return JSON.stringify([showId, mine, view])
    }
    return true
  })
  await step('only the service role can select the summary: members, anonymous callers and the other roles are refused', async () => {
    const refused = []
    for (const [role, sub] of [['anon', null], ['authenticated', ASK], ['authenticated', OUTSIDER]]) {
      refused.push((await failure(() => as(role, sub, () => q('select * from public.show_attendance_public_summary'))))?.message ?? 'allowed')
    }
    const grants = await q(`select grantee, privilege_type from information_schema.role_table_grants where table_name = 'show_attendance_public_summary' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC') order by 1, 2`)
    return (refused.every((message) => /permission denied/.test(message)) && JSON.stringify(grants) === '[{"grantee":"service_role","privilege_type":"SELECT"}]') || JSON.stringify([refused, grants])
  })
  await step('the summary is an owner-rights view carrying counts and display names only', async () => {
    const view = await one("select c.reloptions o from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'show_attendance_public_summary'")
    const columns = (await q("select column_name c from information_schema.columns where table_schema = 'public' and table_name = 'show_attendance_public_summary' order by ordinal_position")).map((row) => row.c)
    return (JSON.stringify(columns) === '["show_id","going_count","shared_names"]' && !(view.o ?? []).some((option) => /security_invoker=(true|on)/.test(option))) || JSON.stringify([columns, view])
  })
  await step('a filter on one show reaches that show\'s RSVP rows: the condition is applied under the aggregate, not after it', async () => {
    await db.exec('set enable_seqscan = off')
    try {
      const plan = (await summary('explain select * from public.show_attendance_public_summary where show_id = $1::uuid', [upcoming])).map((row) => row['QUERY PLAN']).join('\n')
      return /Index Cond: \(+(r\.)?show_id = /.test(plan) || plan
    } finally { await db.exec('reset enable_seqscan') }
  })

  await step('the member function counts opted-out members anonymously and always answers one row', async () => {
    // Ava opted out: Cora, Ava, Ben, Eve are Going.
    const mine = await summaryFor(ASK, upcoming)
    const nobody = await summaryFor(ASK, empty)
    const unknown = await summaryFor(ASK, id(0xdead))
    return (mine.going_count === 4 && mine.shared_names.length === 3 && !mine.shared_names.includes('Ava Stone') &&
      nobody.going_count === 0 && nobody.shared_names.length === 0 && unknown.going_count === 0) || JSON.stringify([mine, nobody, unknown])
  })
  await step('when everyone opts out the count stays and no name appears', async () => {
    for (const user of [CORA, BEN, EVE]) await member(user, () => q('select public.set_my_attendance_name_sharing(false)'))
    const row = await forShow(upcoming)
    const mine = await summaryFor(ASK, upcoming)
    for (const user of [CORA, BEN, EVE]) await member(user, () => q('select public.set_my_attendance_name_sharing(true)'))
    return (row.going_count === 4 && row.shared_names.length === 0 && mine.going_count === 4 && mine.shared_names.length === 0) || JSON.stringify([row, mine])
  })
  await step('the written-out activity test of the view agrees with private.account_is_active for every Going account', async () => {
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [BEN])
    const active = (await q("select r.user_id from public.rsvps r where r.show_id = $1 and r.status = 'going' and r.user_id is not null and private.account_is_active(r.user_id)", [upcoming])).length
    const counted = (await forShow(upcoming)).going_count
    await db.query('update auth.users set banned_until = null where id = $1', [BEN])
    return (active === counted && counted === 3) || JSON.stringify([active, counted])
  })
}
