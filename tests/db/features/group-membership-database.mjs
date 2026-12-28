// Which group an existing show is in is an administrator's decision (MIG-143, FT-0162), inside the canonical database suite: every write
// path and every role, what members keep, and that moving or removing a show changes no record that belongs to it. Synthetic data only.
import { dbSession } from '../../helpers/database/db-session.mjs'

const id = (n) => `f1620000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad), MIA = id(1), NOA = id(2), OUTSIDER = id(0xff)
const FEST = id(0x100), TOUR = id(0x101), SPARE = id(0x102)
const DAY_ONE = id(0x201), DAY_TWO = id(0x202), LOOSE = id(0x203)
const REFUSED = 'Only administrators can change the group of an existing show.'

export async function groupMembershipChecks(db, ok) {
  const { q, one, as, member, server, failure } = dbSession(db)
  const step = async (title, fn) => {
    try { const r = await fn(); ok(title, r === true, r === true ? undefined : `not true: ${JSON.stringify(r) ?? String(r)}`) }
    catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e instanceof Error ? e.message : String(e)) }
  }
  await db.exec('create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);')
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, name] of [[ADA, 'Ada Admin'], [MIA, 'Mia Member'], [NOA, 'Noa Member'], [OUTSIDER, 'Out Sider']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, `${name.toLowerCase().replace(' ', '.')}@example.test`, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])
  await db.query("insert into public.show_series (id, name, type) values ($1, 'Harbor Fest', 'festival'), ($2, 'Winter Tour', 'tour'), ($3, 'Spare', 'other')", [FEST, TOUR, SPARE])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city, series_id) values
    ($1, 'Day One', '2026-07-10T20:00:00Z', '16:00', 'Grounds', 'City', $4), ($2, 'Day Two', '2026-07-11T20:00:00Z', '16:00', 'Grounds', 'City', $4), ($3, 'Loose', '2026-08-01T20:00:00Z', '16:00', 'Hall', 'City', null)`,
  [DAY_ONE, DAY_TWO, LOOSE, FEST])

  // One of every record that belongs to a show, and of those that belong to the festival as a whole.
  for (const user of [MIA, NOA]) {
    await q("insert into public.rsvps (show_id, user_id, name, status) values ($1, $2::uuid, 'n' || $2::text, 'going')", [DAY_ONE, user])
    await q("insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, $2, 'ticket', 8000)", [DAY_ONE, user])
    await q("insert into public.festival_costs (series_id, user_id, category, amount_minor, note) values ($1, $2, 'lodging', 41000, 'tent')", [FEST, user])
    await q("insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')", [DAY_ONE, user])
    await q("insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, $2, 'answered')", [DAY_ONE, user])
    await q("insert into public.attendance_reviews (show_id, user_id, status) values ($1, $2, 'confirmed')", [DAY_ONE, user])
    await q("insert into public.companion_checklist_items (user_id, show_id, label) values ($1, $2, 'earplugs')", [user, DAY_ONE])
    await q('insert into public.companion_arrivals (user_id, show_id) values ($1, $2)', [user, DAY_ONE])
    await q("insert into public.user_badges (user_id, badge_key, metadata) values ($1, 'festival_debut', $2)", [user, JSON.stringify({ evidence: { group: FEST, shows: [DAY_ONE] } })])
    await q("insert into public.journal_cards (id, user_id, show_id, facts, layout, last_save) values (gen_random_uuid(), $1, $2, '{\"showName\":\"Day One\"}', '{\"format\":1,\"items\":[]}', gen_random_uuid())", [user, DAY_ONE])
  }
  const set = (await one("insert into public.show_schedule_items (show_id, kind, label, stage, starts_at) values ($1, 'set', 'Nova Lane', 'Main', '2026-07-10T21:00:00Z') returning id", [DAY_ONE])).id
  await q('insert into public.companion_set_picks (user_id, item_id) values ($1, $2)', [MIA, set])
  await q("insert into public.festival_branding (series_id, accent) values ($1, '#d9480f')", [FEST])
  await q("insert into public.festival_info_items (series_id, kind, title, body) values ($1, 'transport', 'Shuttle', 'From the station') ", [FEST])

  const tables = (await q("select tablename t from pg_tables where schemaname = 'public' and tablename <> 'shows' order by 1")).map((row) => row.t)
  /** Every row of every table of the application, and every column of the shows but their group. */
  const records = async () => JSON.stringify(await Promise.all([...tables.map((t) => `select '${t}' t, count(*)::int n, md5(coalesce(string_agg(to_jsonb(x)::text, '' order by to_jsonb(x)::text), '')) h from public.${t} x`),
    "select 'shows' t, count(*)::int n, md5(string_agg((to_jsonb(x) - 'series_id' - 'updated_at')::text, '' order by x.id)) h from public.shows x"].map((sql) => one(sql))))
  const groupOf = async (show) => (await one('select series_id g from public.shows where id = $1', [show])).g
  const put = (show, group) => q('update public.shows set series_id = $2 where id = $1 returning id', [show, group])
  const refused = (error) => error?.code === '42501' && error.message === REFUSED && error.hint === 'group_administrators'
  const before = await records()

  await step('MIG-143: a member cannot add an existing show to a group, move it or take it out with a direct write, and nothing changes', async () => {
    const tries = [await failure(() => member(MIA, () => put(LOOSE, TOUR))), await failure(() => member(MIA, () => put(DAY_ONE, TOUR))), await failure(() => member(NOA, () => put(DAY_ONE, null)))]
    return (tries.every(refused) && await groupOf(LOOSE) === null && await groupOf(DAY_ONE) === FEST) || tries.map((error) => error && [error.code, error.message])
  })
  await step('MIG-143: nor through the save functions, which refuse the whole save', async () => {
    const fields = JSON.stringify({ title: 'Renamed', series_id: TOUR })
    const tries = [
      await failure(() => member(MIA, () => q('select public.save_show($1, $2, null)', [DAY_ONE, fields]))),
      await failure(() => member(MIA, () => q("select public.save_show_checked($1, $2, null, null, '{}')", [DAY_ONE, fields]))),
      await failure(() => member(MIA, () => q("select public.save_show_details($1, $2, null, null, '{}', '[]', null)", [DAY_ONE, fields])))]
    return (tries.every(refused) && (await one('select title from public.shows where id = $1', [DAY_ONE])).title === 'Day One') || tries.map((error) => error && [error.code, error.message])
  })
  await step('a signed-out caller and an account without a profile change nothing either', async () => {
    const anon = await failure(() => as('anon', null, () => put(DAY_ONE, null)))
    const outside = await member(OUTSIDER, () => put(DAY_ONE, null))
    return (anon?.code === '42501' && outside.length === 0 && await groupOf(DAY_ONE) === FEST) || JSON.stringify([anon?.code, outside])
  })
  ok('the refused writes left every record as it was', await records() === before)

  await step('an administrator adds, moves and removes shows, directly and through a save', async () => {
    const done = []
    await member(ADA, () => put(LOOSE, TOUR)); done.push(await groupOf(LOOSE) === TOUR)
    await member(ADA, () => put(DAY_ONE, TOUR)); done.push(await groupOf(DAY_ONE) === TOUR)
    await member(ADA, () => q('select public.save_show($1, $2, null)', [LOOSE, JSON.stringify({ series_id: null })])); done.push(await groupOf(LOOSE) === null)
    return done.every(Boolean) || done
  })
  ok('moving a festival day to a tour keeps every attendance, ticket, expense, review, Journal card, badge, plan and festival record, row by row', await records() === before)
  await step('the festival still holds what belongs to it, for its owner, and the day comes back to all of it', async () => {
    const mine = await member(MIA, () => q('select amount_minor from public.festival_costs where series_id = $1', [FEST]))
    await member(ADA, () => put(DAY_ONE, FEST))
    return (mine.length === 1 && mine[0].amount_minor === 41000 && await records() === before && await groupOf(DAY_ONE) === FEST) || JSON.stringify(mine)
  })

  await step('a member still edits every other field of a show in a group, also when the save names the group it has', async () => {
    await member(MIA, () => q('select public.save_show($1, $2, null)', [DAY_ONE, JSON.stringify({ title: 'Day One, renamed', series_id: FEST })]))
    await member(MIA, () => q("update public.shows set notes = 'Gate B', series_id = series_id where id = $1", [DAY_TWO]))
    const rows = await q('select title, notes, series_id from public.shows where id in ($1, $2) order by id', [DAY_ONE, DAY_TWO])
    return (rows[0].title === 'Day One, renamed' && rows[1].notes === 'Gate B' && rows.every((row) => row.series_id === FEST)) || JSON.stringify(rows)
  })
  await step('a member still adds a new show inside a group or outside one, and makes a group', async () => {
    const fields = (title, group) => JSON.stringify({ title, date_time: '2026-07-12T20:00:00Z', time_local: '16:00', venue: 'Grounds', city: 'City', series_id: group })
    const inside = await member(MIA, () => one('select (public.save_show(null, $1, null)).series_id g', [fields('Day Three', FEST)]))
    const direct = await member(MIA, () => one("insert into public.shows (title, date_time, time_local, venue, series_id) values ('Day Four', '2026-07-13T20:00:00Z', '16:00', 'Grounds', $1) returning series_id g", [FEST]))
    const outside = await member(MIA, () => one('select (public.save_show(null, $1, null)).series_id g', [fields('Alone', null)]))
    const made = await member(MIA, () => one("insert into public.show_series (name, type) values ('Made by Mia', 'tour') returning id"))
    return (inside.g === FEST && direct.g === FEST && outside.g === null && Boolean(made.id)) || JSON.stringify({ inside, direct, outside })
  })
  await step('the service role and the database owner are not asked: jobs, imports and corrections work', async () => {
    await server(() => put(LOOSE, SPARE))
    const served = await groupOf(LOOSE)
    await put(LOOSE, null)
    return (served === SPARE && await groupOf(LOOSE) === null) || served
  })
  await step('deleting a group stays an administrator’s, and releases its shows', async () => {
    await member(ADA, () => put(LOOSE, SPARE))
    const kept = await member(MIA, () => q('delete from public.show_series where id = $1 returning id', [SPARE]))
    await member(ADA, () => q('delete from public.show_series where id = $1', [SPARE]))
    return (kept.length === 0 && await groupOf(LOOSE) === null) || kept.length
  })
  await step('the trigger function can be called by nobody', async () => {
    const rights = await q("select r, has_function_privilege(r, 'private.require_group_administrator()', 'execute') can from unnest(array['anon', 'authenticated', 'service_role']) r")
    return rights.every((row) => row.can === false) || JSON.stringify(rights)
  })
}
