import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0058: the member who added a show may delete it within 60 minutes, unless another member has a record on it. Synthetic data only.
// The rules under test: the creator comes from the caller's own identity at insert and is readable by nobody; deletion is always a move to
// the recycling bin (never a delete from public.shows); the window is 60 minutes by the server clock, inclusive; every kind of record by
// another member blocks, the creator's own never does; a refusal changes nothing and names no one; an administrator's path is untouched;
// and a record committed before the deletion is seen, while one written after it is refused.

const ADA = 'f7580000-0000-4000-8000-0000000000ad' // administrator
const BEN = 'f7580000-0000-4000-8000-000000000001' // adds the shows
const CAL = 'f7580000-0000-4000-8000-000000000002' // the other member
const DEE = 'f7580000-0000-4000-8000-000000000003' // a member who is removed later
const PEOPLE = [{ id: ADA, email: 'ft58-0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ft58-1@example.test', name: 'Ben Member' },
  { id: CAL, email: 'ft58-2@example.test', name: 'Cal Member' }, { id: DEE, email: 'ft58-3@example.test', name: 'Dee Member' }]

export async function showSelfDeletionChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE, [ADA])
  const code = (e) => e?.code ?? e?.message
  const ROW = "('Self Delete Fixture', now() + interval '30 days', '20:00', 'Hall', 'City')"
  /** A show added by `user` through the member's own insert (the way the application adds one). */
  const add = async (user, title = 'Self Delete Fixture') =>
    (await member(user, () => one("insert into public.shows (title, date_time, time_local, venue, city) values ($1, now() + interval '30 days', '20:00', 'Hall', 'City') returning id", [title]))).id
  const del = (user, id) => member(user, async () => (await one('select public.delete_my_show($1) r', [id])).r)
  const windows = (user, ids) => member(user, () => q('select * from public.my_show_self_delete_windows($1::uuid[])', [ids]))
  const live = async (id) => (await one('select recycled_at is null live from public.shows where id = $1', [id]))?.live
  const age = (id, interval) => db.query('update private.show_creators set registered_at = now() - $2::interval where show_id = $1', [id, interval])
  const reason = (r) => r?.status === 'refused' ? r.reason : r?.status
  void ROW

  // -- The creator record -------------------------------------------------------------------------------------------------------
  await step('adding a show as a member records that member as its creator, from their own identity', async () => {
    const id = await add(BEN)
    const row = await one('select created_by, registered_at <= now() ok from private.show_creators where show_id = $1', [id])
    return (row?.created_by === BEN && row.ok) || JSON.stringify(row)
  })
  await step('a show added with no member behind it (server code, an import) has no creator and nobody but an administrator can delete it', async () => {
    const id = (await one("insert into public.shows (title, date_time, time_local, venue, city) values ('No Creator', now() + interval '30 days', '20:00', 'Hall', 'City') returning id")).id
    const rows = Number((await one('select count(*) n from private.show_creators where show_id = $1', [id])).n)
    const r = await del(BEN, id)
    return (rows === 0 && reason(r) === 'not_creator' && (await live(id)) === true) || JSON.stringify({ rows, r })
  })
  await step('nobody can read or write the creator record through the API; only the two member functions are callable, by authenticated only', async () => {
    const id = await add(BEN)
    const read = await failure(() => member(BEN, () => q('select * from private.show_creators')))
    const forge = await failure(() => member(CAL, () => q('insert into private.show_creators (show_id, created_by) values ($1, $2)', [id, CAL])))
    const fns = await q(`select n.nspname, p.proname, p.prosecdef, p.proconfig, has_function_privilege('authenticated', p.oid, 'execute') auth,
        has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('public', p.oid, 'execute') pub, has_function_privilege('service_role', p.oid, 'execute') svc
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where p.proname in ('delete_my_show', 'my_show_self_delete_windows', 'show_self_delete_state', 'show_has_other_member_records', 'show_self_delete_window', 'record_show_creator')`)
    const pub = fns.filter((f) => f.nspname === 'public')
    const priv = fns.filter((f) => f.nspname === 'private')
    const direct = await q("select has_table_privilege(r, 'private.show_creators', 'select, insert, update, delete') p from unnest(array['anon', 'authenticated', 'service_role']) r")
    const relsec = await one("select relrowsecurity from pg_class where oid = 'private.show_creators'::regclass")
    return (read?.code === '42501' && forge?.code === '42501' && pub.length === 2 && priv.length === 4 &&
      pub.every((f) => f.prosecdef && f.auth && !f.anon && !f.pub && !f.svc && f.proconfig.includes('search_path=""')) &&
      priv.every((f) => !f.auth && !f.anon && !f.pub && !f.svc && (f.proname === 'show_self_delete_window' || f.proconfig.includes('search_path=""'))) &&
      direct.every((r) => r.p === false) && relsec.relrowsecurity === true) || JSON.stringify({ read: code(read), forge: code(forge), fns, direct })
  })
  await step('a signed-out caller, the service role and a caller with no identity cannot delete or ask', async () => {
    const id = await add(BEN)
    const anon = await failure(() => as('anon', null, () => q('select public.delete_my_show($1)', [id])))
    const svc = await failure(() => as('service_role', null, () => q('select public.delete_my_show($1)', [id])))
    const anonAsk = await failure(() => as('anon', null, () => q('select * from public.my_show_self_delete_windows($1::uuid[])', [[id]])))
    const noSub = await failure(() => as('authenticated', null, () => q('select public.delete_my_show($1)', [id])))
    return ([anon, svc, anonAsk].every((e) => /permission denied/.test(e?.message ?? '')) && noSub?.code === '42501' && (await live(id)) === true) ||
      JSON.stringify([anon, svc, anonAsk, noSub].map((e) => e?.message))
  })

  // -- The window --------------------------------------------------------------------------------------------------------------
  await step('the creator deletes a fresh show: it moves to the recycling bin, with its row, attributed to them, and nothing is removed', async () => {
    const id = await add(BEN)
    const before = Number((await one('select count(*) n from public.shows')).n)
    const r = await del(BEN, id)
    const row = await one('select recycled_at, recycled_by, recycle_note from public.shows where id = $1', [id])
    const after = Number((await one('select count(*) n from public.shows')).n)
    const creator = await one('select created_by from private.show_creators where show_id = $1', [id])
    return (r.status === 'recycled' && row.recycled_at && row.recycled_by === BEN && /Deleted by the member who added it/.test(row.recycle_note) &&
      before === after && creator.created_by === BEN) || JSON.stringify({ r, row, before, after })
  })
  await step('it is hidden from every member, and the administrator reads it in the recycling bin and restores it exactly', async () => {
    const id = await add(BEN, 'Self Delete Restore')
    await del(BEN, id)
    const seen = await member(CAL, async () => (await q('select 1 from public.shows where id = $1', [id])).length)
    const bin = await member(ADA, async () => (await one("select public.admin_recycled_shows('{}'::jsonb) r")).r)
    const restored = await member(ADA, async () => (await one('select public.restore_recycled_shows($1::uuid[]) r', [[id]])).r)
    const mine = await windows(BEN, [id])
    return (seen === 0 && bin.shows.some((s) => s.id === id && s.recycled_by) && restored.status === 'restored' && (await live(id)) === true && mine.length === 1) ||
      JSON.stringify({ seen, bin: bin.shows.map((s) => s.id), restored })
  })
  await step('59 minutes old: allowed; 60 minutes exactly: allowed; 60 minutes and a moment: refused as too old', async () => {
    const results = []
    for (const [interval, expected] of [['59 minutes', 'recycled'], ['60 minutes', 'recycled'], ['60 minutes 1 second', 'too_old'], ['61 minutes', 'too_old'], ['3 days', 'too_old']]) {
      const id = await add(BEN)
      // One transaction, so now() is the same instant for the change and the call: the boundary is exact.
      await db.exec('begin')
      await age(id, interval)
      const r = await del(BEN, id)
      await db.exec('commit')
      results.push([interval, reason(r), expected, await live(id)])
    }
    return results.every(([, got, expected, isLive]) => got === expected && isLive === (expected !== 'recycled')) || JSON.stringify(results)
  })
  await step('a refusal for age changes nothing, and the show is then deletable by an administrator only', async () => {
    const id = await add(BEN)
    await age(id, '2 hours')
    const refused = await del(BEN, id)
    const adminDeletes = await member(ADA, async () => (await one('select public.recycle_shows($1::uuid[], $2) r', [[id], 'Old'])).r)
    return (reason(refused) === 'too_old' && adminDeletes.status === 'recycled' && (await live(id)) === false) || JSON.stringify({ refused, adminDeletes })
  })
  await step('the clock is the database clock: the creator record is stamped by the server, and a member cannot supply or change it', async () => {
    const id = await add(BEN)
    const stamped = await one("select abs(extract(epoch from (now() - registered_at))) < 120 near from private.show_creators where show_id = $1", [id])
    const set = await failure(() => member(BEN, () => q('update public.shows set created_at = now() - interval \'3 days\' where id = $1', [id])))
    const stillOk = await del(BEN, id)
    return (stamped.near && set?.code === '42501' && stillOk.status === 'recycled') || JSON.stringify({ stamped, set: code(set), stillOk })
  })

  // -- Whose show it is --------------------------------------------------------------------------------------------------------
  await step('someone who did not add the show cannot delete it, at any age, and learns nothing about it', async () => {
    const id = await add(BEN)
    const other = await del(CAL, id)
    await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [id, CAL])
    const otherWithData = await del(CAL, id)
    return (reason(other) === 'not_creator' && reason(otherWithData) === 'not_creator' && (await live(id)) === true) || JSON.stringify({ other, otherWithData })
  })
  await step('an administrator who did not add the show keeps their own path, with or without other members\' records, and at any age', async () => {
    const id = await add(BEN)
    await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [id, CAL])
    await age(id, '9 days')
    const viaSelf = await del(ADA, id)
    const viaAdmin = await member(ADA, async () => (await one('select public.recycle_shows($1::uuid[], null) r', [[id]])).r)
    return (reason(viaSelf) === 'not_creator' && viaAdmin.status === 'recycled' && (await live(id)) === false) || JSON.stringify({ viaSelf, viaAdmin })
  })
  await step('a show whose creator was removed has no creator and is not self-deletable', async () => {
    const id = await add(DEE)
    // Removing a member goes through Remove member in the application; the foreign key's action (set null) is what leaves the show without a creator.
    const action = (await one("select confdeltype d from pg_constraint where conrelid = 'private.show_creators'::regclass and confrelid = 'auth.users'::regclass")).d
    await db.query('update private.show_creators set created_by = null where show_id = $1', [id])
    const row = await one('select created_by from private.show_creators where show_id = $1', [id])
    const r = await del(BEN, id)
    return (action === 'n' && row && row.created_by === null && reason(r) === 'not_creator' && (await live(id)) === true) || JSON.stringify({ row, r })
  })
  await step('an administrator who added a show can delete it through the same function (and through the administrator path too)', async () => {
    const id = await add(ADA)
    const r = await del(ADA, id)
    return (r.status === 'recycled' && (await live(id)) === false) || JSON.stringify(r)
  })

  // -- What blocks -------------------------------------------------------------------------------------------------------------
  // Each case adds one record of one kind by the other member (CAL) to a fresh show, which the creator (BEN) then cannot delete.
  const entryOf = async (id) => (await one("insert into public.show_lineup (show_id, slot, billed_name, billing) values ($1, 0, 'Fixture Act', 'Headliner') returning id", [id])).id
  const blockers = {
    'an RSVP (Going)': (id) => db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [id, CAL]),
    'an RSVP (Not Going)': (id) => db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'not_going')", [id, CAL]),
    'a legacy name-only RSVP': (id) => db.query("insert into public.rsvps (show_id, name, status) values ($1, 'Old Name', 'maybe')", [id]),
    'a guest count': async (id) => { await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')", [id, CAL]); await db.query('insert into public.rsvp_guests (show_id, user_id, guests) values ($1, $2, 2)', [id, CAL]) },
    'an expense': (id) => db.query("insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 4500)", [id, CAL]),
    'a legacy name-only expense': (id) => db.query("insert into public.show_costs (show_id, legacy_user_name, category, amount_minor) values ($1, 'Old Name', 'ticket', 4500)", [id]),
    'a ticket status': (id) => db.query("insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')", [id, CAL]),
    'private ticket details': (id) => db.query("insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, $2, 'answered')", [id, CAL]),
    'an attendance selection': (id) => db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 0)', [CAL, id]),
    'an attendance entry (a set seen)': async (id) => {
      const entry = await entryOf(id)
      await db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 0)', [CAL, id])
      await db.query('insert into public.show_attendance_entries (user_id, show_id, entry_id) values ($1, $2, $3)', [CAL, id, entry])
    },
    'a post-show review': (id) => db.query("insert into public.attendance_reviews (user_id, show_id, status) values ($1, $2, 'confirmed')", [CAL, id]),
    'a Live Mode arrival': (id) => db.query('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [CAL, id]),
    'a checklist item': (id) => db.query("insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'Bring earplugs')", [CAL, id]),
    'a planned set': async (id) => {
      const item = (await one("insert into public.show_schedule_items (show_id, kind, label, starts_at) values ($1, 'set', 'Set', now() + interval '30 days') returning id", [id])).id
      await db.query('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [CAL, item])
    },
    'merchandise linked to the show': (id) => db.query("insert into public.merch_items (user_id, artist_name, show_id, name) values ($1, 'Fixture Band', $2, 'Shirt')", [CAL, id]),
    'a presale added by another member': (id) => member(CAL, () => q("select public.save_show_presale($1, null, 'fan_club', now() + interval '10 days', 'America/New_York', 'Ticketmaster', 'https://example.test/presale', 'CODE1')", [id])),
    'a timetable last edited by another member': (id) => db.query('insert into public.show_schedule_edits (show_id, edited_by, edited_at) values ($1, $2, now())', [id, CAL]),
  }
  for (const [kind, write] of Object.entries(blockers)) {
    await step(`${kind} by another member blocks creator deletion; nothing is changed and the answer does not say what or whose`, async () => {
      const id = await add(BEN)
      await write(id)
      const asked = await windows(BEN, [id])
      const r = await del(BEN, id)
      const adminOk = await member(ADA, async () => (await one('select public.recycle_shows($1::uuid[], null) r', [[id]])).r)
      return (reason(r) === 'others_have_data' && Object.keys(r).sort().join() === 'reason,status' && (await live(id)) === false /* now moved by the administrator */ &&
        asked.length === 1 && asked[0].blocked === true && adminOk.status === 'recycled') || JSON.stringify({ r, asked, adminOk })
    })
  }
  await step('the creator\'s own records never block: their RSVP, guests, expense, ticket, attendance, arrival, checklist, merchandise, presale and timetable edit', async () => {
    const id = await add(BEN)
    await member(BEN, () => q("select public.set_my_rsvp($1, 'going')", [id]))
    await member(BEN, () => q('select public.set_my_guests($1, 2)', [id]))
    await db.query("insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 4500)", [id, BEN])
    await db.query("insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')", [id, BEN])
    await db.query("insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, $2, 'answered')", [id, BEN])
    await db.query('insert into public.show_attendance_selections (user_id, show_id, reviewed_revision) values ($1, $2, 0)', [BEN, id])
    await db.query("insert into public.attendance_reviews (user_id, show_id, status) values ($1, $2, 'confirmed')", [BEN, id])
    await db.query('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [BEN, id])
    await db.query("insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'Mine')", [BEN, id])
    await db.query("insert into public.merch_items (user_id, artist_name, show_id, name) values ($1, 'Fixture Band', $2, 'Shirt')", [BEN, id])
    await member(BEN, () => q("select public.save_show_presale($1, null, 'fan_club', now() + interval '10 days', 'America/New_York', 'Ticketmaster', 'https://example.test/presale', 'MINE')", [id]))
    await db.query('insert into public.show_schedule_edits (show_id, edited_by, edited_at) values ($1, $2, now())', [id, BEN])
    const asked = await windows(BEN, [id])
    const snap = JSON.stringify(await q('select count(*) from public.rsvps where show_id = $1', [id]))
    const r = await del(BEN, id)
    const kept = JSON.stringify(await q('select count(*) from public.rsvps where show_id = $1', [id]))
    const presale = await one('select show_id, cancelled_at from public.presales where show_id = $1', [id])
    return (asked.length === 1 && asked[0].blocked === false && r.status === 'recycled' && snap === kept && !!(presale && presale.cancelled_at)) || JSON.stringify({ asked, r, snap, kept, presale })
  })
  await step('after the deletion the creator\'s own records are kept (hidden with the show), not destroyed, and the show\'s lineup stays', async () => {
    const id = await add(BEN)
    await entryOf(id)
    await member(BEN, () => q("select public.set_my_rsvp($1, 'going')", [id]))
    await del(BEN, id)
    const rsvp = Number((await one('select count(*) n from public.rsvps where show_id = $1', [id])).n)
    const lineup = Number((await one('select count(*) n from public.show_lineup where show_id = $1', [id])).n)
    return (rsvp === 1 && lineup === 1) || JSON.stringify({ rsvp, lineup })
  })

  // -- Races -------------------------------------------------------------------------------------------------------------------
  await step('a record another member committed after the page loaded but before the click blocks the deletion', async () => {
    const id = await add(BEN)
    const earlier = await windows(BEN, [id])
    await member(CAL, () => q("select public.set_my_rsvp($1, 'going')", [id]))
    const r = await del(BEN, id)
    return (earlier.length === 1 && earlier[0].blocked === false && reason(r) === 'others_have_data' && (await live(id)) === true) || JSON.stringify({ earlier, r })
  })
  await step('once the show is deleted, another member\'s RSVP is refused as Show not found and nothing is written', async () => {
    const id = await add(BEN)
    await del(BEN, id)
    const e = await failure(() => member(CAL, () => q("select public.set_my_rsvp($1, 'going')", [id])))
    const n = Number((await one('select count(*) n from public.rsvps where show_id = $1 and user_id = $2', [id, CAL])).n)
    return (e?.code === 'P0002' && n === 0) || JSON.stringify({ e: code(e), n })
  })
  await step('deleting twice, or deleting a show that is already in the bin or missing, refuses as not found', async () => {
    const id = await add(BEN)
    const first = await del(BEN, id)
    const second = await del(BEN, id)
    const missing = await del(BEN, 'f7580000-0000-4000-8000-0000000000ff')
    const nul = await del(BEN, null)
    return (first.status === 'recycled' && reason(second) === 'not_found' && reason(missing) === 'not_found' && reason(nul) === 'not_found') || JSON.stringify({ first, second, missing, nul })
  })
  await step('a record written earlier in the same transaction is counted', async () => {
    const id = await add(BEN)
    await db.exec('begin')
    // Inside one transaction the function takes the lock before it counts; an RSVP row written in the same transaction before the call is counted.
    await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'maybe')", [id, CAL])
    const r = await del(BEN, id)
    await db.exec('rollback')
    return (reason(r) === 'others_have_data') || JSON.stringify(r)
  })
  await step('the function takes the show row lock before judging (the definition locks FOR UPDATE ahead of the state check)', async () => {
    const src = (await one("select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'delete_my_show'")).prosrc
    const lock = src.search(/for update/i)
    const check = src.search(/show_self_delete_state\(p_show_id/)
    return (lock > 0 && check > lock) || JSON.stringify({ lock, check })
  })

  // -- Never permanent, never a hard delete ---------------------------------------------------------------------------------------
  await step('creator deletion never calls a hard delete: no function of this feature mentions delete from public.shows, and every row stays', async () => {
    const fns = await q(`select n.nspname || '.' || p.proname f, p.prosrc ~* 'delete +from +(public\\.)?shows' hard from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where p.proname in ('delete_my_show', 'my_show_self_delete_windows', 'show_self_delete_state', 'show_has_other_member_records', 'record_show_creator')`)
    const calls = (await one("select prosrc ~ 'recycle_show_rows' calls from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'delete_my_show'")).calls
    return (fns.length === 5 && fns.every((f) => !f.hard) && calls) || JSON.stringify({ fns, calls })
  })
  await step('the creator cannot purge, restore or list the bin, and cannot delete directly', async () => {
    const id = await add(BEN)
    await del(BEN, id)
    const purge = await failure(() => member(BEN, () => q('select public.purge_recycled_shows($1::uuid[])', [[id]])))
    const restore = await failure(() => member(BEN, () => q('select public.restore_recycled_shows($1::uuid[])', [[id]])))
    const bin = await failure(() => member(BEN, () => q("select public.admin_recycled_shows('{}'::jsonb)")))
    const direct = await member(BEN, () => db.query('delete from public.shows where id = $1', [id]))
    const present = Number((await one('select count(*) n from public.shows where id = $1', [id])).n)
    return ([purge, restore, bin].every((e) => e?.code === '42501') && direct.affectedRows === 0 && present === 1) || JSON.stringify([purge, restore, bin].map(code))
  })
  await step('the audit log records the move once, attributed to the creator, in the same form as an administrator\'s', async () => {
    const id = await add(BEN, 'Self Delete Audited')
    await del(BEN, id)
    const rows = await q(`select e.actor_kind, e.actor_id, e.actor_is_admin, c.entity_type, c.operation, c.changes
        from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_id = $1 and c.changes ? 'recycled' order by c.id`, [id])
    return (rows.length === 1 && rows[0].actor_kind === 'member' && rows[0].actor_id === BEN && rows[0].actor_is_admin === false &&
      rows[0].entity_type === 'show' && rows[0].operation === 'updated' && rows[0].changes.recycled.to === 'In the recycling bin') || JSON.stringify(rows)
  })

  // -- The list question --------------------------------------------------------------------------------------------------------
  await step('asking which shows are deletable lists only the caller\'s own live shows inside the window, and nothing about anyone else\'s', async () => {
    const mine = await add(BEN)
    const old = await add(BEN)
    await age(old, '2 hours')
    const theirs = await add(CAL)
    const ids = [mine, old, theirs, 'f7580000-0000-4000-8000-0000000000fe']
    const asBen = await windows(BEN, ids)
    const asCal = await windows(CAL, ids)
    const asAda = await windows(ADA, ids)
    const none = await windows(BEN, [])
    const nullIds = await member(BEN, () => q('select * from public.my_show_self_delete_windows(null)'))
    const left = new Date(asBen[0].deletable_until).getTime() - Date.now()
    return (asBen.length === 1 && asBen[0].show_id === mine && asBen[0].blocked === false && left > 50 * 60e3 && left <= 60 * 60e3 + 1000 &&
      asCal.length === 1 && asCal[0].show_id === theirs && asAda.length === 0 && none.length === 0 && nullIds.length === 0) || JSON.stringify({ asBen, asCal, asAda })
  })
  await step('a show in the bin is no longer listed as deletable', async () => {
    const id = await add(BEN)
    await del(BEN, id)
    return (await windows(BEN, [id])).length === 0
  })

  // -- Integration -------------------------------------------------------------------------------------------------------------
  await step('INTEGRATION GUARD: every table with a show_id and a member is read by the creator-deletion rule, or classified here with a reason', async () => {
    // A table added later that holds a member's record on a show must block a creator's deletion, or be listed here as not a member record.
    const NOT_MEMBER_RECORDS = {
      show_lineup: 'the show\'s own content, no member',
      show_companion: 'shared day-of text of the show, no member',
      show_schedule_items: 'the shared timetable of the show; a member\'s edit is covered through show_schedule_edits',
      show_announcement_jobs: 'a scheduled job of the show, no member',
      show_attendance_public_summary: 'a view over attendance already covered',
      journal_cards: 'a private card stays when the show is deleted; blocking the deletion would tell the show\'s creator that a card exists (MIG-135)',
      studio_creations: 'a private ticket stub stays when the show is deleted, as a Journal card does, and for the same reason does not block it',
      discord_rsvps: 'retired (MIG-054): nothing writes it and no function may read it',
    }
    const READ = ['rsvps', 'rsvp_guests', 'show_costs', 'show_ticket_status', 'show_ticket_private', 'show_attendance_selections', 'show_attendance_entries', 'attendance_reviews',
      'companion_arrivals', 'companion_checklist_items', 'companion_set_picks', 'merch_items', 'presales', 'show_schedule_edits', 'sets_of_the_night']
    const src = (await one("select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private' and p.proname = 'show_has_other_member_records'")).prosrc
    const missing = READ.filter((t) => !new RegExp(`public\\.${t}\\b`).test(src))
    const found = (await q("select table_name from information_schema.columns where table_schema = 'public' and column_name = 'show_id' group by 1 order by 1")).map((r) => r.table_name)
    const unclassified = found.filter((t) => !READ.includes(t) && !(t in NOT_MEMBER_RECORDS))
    return (missing.length === 0 && unclassified.length === 0) ||
      `rule does not read: ${missing.join(', ') || 'none'}; a table with a show_id that is neither read by the rule nor classified: ${unclassified.join(', ') || 'none'}. A table that holds a member's record on a show must be added to private.show_has_other_member_records (and to the tests above) in a new migration.`
  })
}
