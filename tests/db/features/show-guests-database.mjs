import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0315: optional guest attendance. Synthetic data only. The rules under test: a member who is Going sets 1 to 5 guests (0
// clears); only that member writes their own count, only through set_my_guests; members read each other's counts; the count
// disappears whenever the member stops being Going, by any writer; it can change until 24 hours after the start and stays
// readable; and a guest is never an RSVP, so nothing that reads attendance can count one.

const BEN = 'f3150000-0000-4000-8000-000000000001'
const CAL = 'f3150000-0000-4000-8000-000000000002'
const OUTSIDER = 'f3150000-0000-4000-8000-0000000000ff' // an Auth account with no profile
const UPCOMING = 'f3151000-0000-4000-8000-000000000001'
const SECOND = 'f3151000-0000-4000-8000-000000000002'
const JUST_STARTED = 'f3151000-0000-4000-8000-000000000003'
const LONG_PAST = 'f3151000-0000-4000-8000-000000000004'
const MISSING = 'f3151000-0000-4000-8000-0000000000ff'
const PEOPLE = [{ id: BEN, email: 'ft315-1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ft315-2@example.test', name: 'Cal Member' }]

export async function showGuestChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, PEOPLE)
  await db.query("update private.registration_policy set mode = 'open'")
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'ft315-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values
    ($1, 'Guest Fixture', now() + interval '3 days', '20:00', 'Hall', 'City'),
    ($2, 'Second Fixture', now() + interval '4 days', '20:00', 'Hall', 'City'),
    ($3, 'Just Started', now() - interval '3 hours', '20:00', 'Hall', 'City'),
    ($4, 'Long Past', now() - interval '25 hours', '20:00', 'Hall', 'City')`, [UPCOMING, SECOND, JUST_STARTED, LONG_PAST])

  const rsvp = (user, show, status) => member(user, () => one('select * from public.set_my_rsvp($1, $2)', [show, status]))
  const guests = (user, show, count) => member(user, () => one('select public.set_my_guests($1, $2) n', [show, count])).then((r) => r.n)
  const stored = (show, user) => q('select guests from public.rsvp_guests where show_id = $1 and user_id = $2', [show, user]).then((rows) => rows[0]?.guests ?? 0)
  const code = (error) => error?.code ?? null

  await step('a Going member sets, changes and clears a guest count; zero stores no row', async () => {
    await rsvp(BEN, UPCOMING, 'going')
    const set = await guests(BEN, UPCOMING, 2)
    const changed = await guests(BEN, UPCOMING, 5)
    const rowAfterChange = await stored(UPCOMING, BEN)
    const cleared = await guests(BEN, UPCOMING, 0)
    const rows = await q('select count(*)::int c from public.rsvp_guests where show_id = $1', [UPCOMING])
    return (set === 2 && changed === 5 && rowAfterChange === 5 && cleared === 0 && rows[0].c === 0) || JSON.stringify([set, changed, rowAfterChange, cleared, rows])
  })
  await step('the count is refused outside 0 to 5 (22023) and without being Going (55000), and nothing is stored', async () => {
    const tooMany = await failure(() => guests(BEN, UPCOMING, 6))
    const negative = await failure(() => guests(BEN, UPCOMING, -1))
    const empty = await failure(() => member(BEN, () => q('select public.set_my_guests($1, null)', [UPCOMING])))
    await rsvp(CAL, UPCOMING, 'maybe')
    const maybe = await failure(() => guests(CAL, UPCOMING, 1))
    const noRsvp = await failure(() => guests(CAL, SECOND, 1))
    const rows = await q('select count(*)::int c from public.rsvp_guests')
    return (code(tooMany) === '22023' && code(negative) === '22023' && code(empty) === '22023' && code(maybe) === '55000' && code(noRsvp) === '55000' && rows[0].c === 0)
      || JSON.stringify([code(tooMany), code(negative), code(empty), code(maybe), code(noRsvp), rows])
  })
  await step('a missing show is P0002; an account that is not a member is told the same; anon may not call it (42501)', async () => {
    const missing = await failure(() => guests(BEN, MISSING, 1))
    const outsider = await failure(() => guests(OUTSIDER, UPCOMING, 1))
    const anon = await failure(() => as('anon', null, () => q('select public.set_my_guests($1, 1)', [UPCOMING])))
    return (code(missing) === 'P0002' && code(outsider) === 'P0002' && code(anon) === '42501' && (await stored(UPCOMING, OUTSIDER)) === 0) || JSON.stringify([code(missing), code(outsider), code(anon)])
  })
  await step('members read each other\'s counts; nobody writes the table directly (42501); non-members and anon read nothing', async () => {
    await guests(BEN, UPCOMING, 3)
    const seen = await member(CAL, () => q('select user_id, guests from public.rsvp_guests where show_id = $1', [UPCOMING]))
    const insert = await failure(() => member(CAL, () => q('insert into public.rsvp_guests (show_id, user_id, guests) values ($1, $2, 1)', [UPCOMING, CAL])))
    const update = await failure(() => member(BEN, () => q('update public.rsvp_guests set guests = 5 where show_id = $1', [UPCOMING])))
    const remove = await failure(() => member(BEN, () => q('delete from public.rsvp_guests')))
    const outsiderRead = await member(OUTSIDER, () => q('select guests from public.rsvp_guests'))
    const anon = await failure(() => as('anon', null, () => q('select * from public.rsvp_guests')))
    return (seen.length === 1 && seen[0].user_id === BEN && seen[0].guests === 3 && code(insert) === '42501' && code(update) === '42501' && code(remove) === '42501'
      && outsiderRead.length === 0 && code(anon) === '42501') || JSON.stringify([seen, code(insert), code(update), code(remove), outsiderRead.length, code(anon)])
  })
  await step('each member writes only their own row', async () => {
    await rsvp(CAL, UPCOMING, 'going')
    await guests(CAL, UPCOMING, 1)
    return ((await stored(UPCOMING, BEN)) === 3 && (await stored(UPCOMING, CAL)) === 1) || JSON.stringify([await stored(UPCOMING, BEN), await stored(UPCOMING, CAL)])
  })

  // -- No stale count ---------------------------------------------------------------------------------------------------
  await step('moving away from Going (Maybe, Not going) clears the count; going again starts with none', async () => {
    await rsvp(BEN, UPCOMING, 'maybe')
    const afterMaybe = await stored(UPCOMING, BEN)
    await rsvp(BEN, UPCOMING, 'going')
    const afterGoing = await stored(UPCOMING, BEN)
    await guests(BEN, UPCOMING, 2)
    await rsvp(BEN, UPCOMING, 'not_going')
    const afterNot = await stored(UPCOMING, BEN)
    await rsvp(BEN, UPCOMING, 'going')
    return (afterMaybe === 0 && afterGoing === 0 && afterNot === 0 && (await stored(UPCOMING, BEN)) === 0) || JSON.stringify([afterMaybe, afterGoing, afterNot])
  })
  await step('staying Going keeps the count', async () => {
    await guests(BEN, UPCOMING, 4)
    await rsvp(BEN, UPCOMING, 'going')
    return (await stored(UPCOMING, BEN)) === 4
  })
  await step('removing the RSVP (the member\'s own delete) removes the count', async () => {
    await member(BEN, () => q('delete from public.rsvps where show_id = $1 and user_id = $2', [UPCOMING, BEN]))
    return (await stored(UPCOMING, BEN)) === 0
  })
  await step('any other writer clears it too: a direct status change, a name-only supersede (user set to null), a move to another member or show', async () => {
    const results = []
    await rsvp(BEN, UPCOMING, 'going'); await guests(BEN, UPCOMING, 2)
    await db.query("update public.rsvps set status = 'maybe' where show_id = $1 and user_id = $2", [UPCOMING, BEN])
    results.push(await stored(UPCOMING, BEN))
    await db.query("update public.rsvps set status = 'going' where show_id = $1 and user_id = $2", [UPCOMING, BEN])
    await guests(BEN, UPCOMING, 2)
    await db.query("update public.rsvps set user_id = null, name = 'Old Ben' where show_id = $1 and user_id = $2", [UPCOMING, BEN])
    results.push((await q('select count(*)::int c from public.rsvp_guests where show_id = $1 and user_id = $2', [UPCOMING, BEN]))[0].c)
    await db.query("delete from public.rsvps where show_id = $1 and name = 'Old Ben'", [UPCOMING])
    await rsvp(BEN, SECOND, 'going'); await guests(BEN, SECOND, 3)
    await db.query('update public.rsvps set user_id = $3 where show_id = $1 and user_id = $2', [SECOND, BEN, OUTSIDER])
    results.push((await q('select count(*)::int c from public.rsvp_guests where show_id = $1', [SECOND]))[0].c)
    await db.query('delete from public.rsvps where show_id = $1', [SECOND])
    await rsvp(BEN, SECOND, 'going'); await guests(BEN, SECOND, 3)
    await db.query('update public.rsvps set show_id = $1 where show_id = $2 and user_id = $3', [LONG_PAST, SECOND, BEN])
    results.push((await q('select count(*)::int c from public.rsvp_guests where user_id = $1', [BEN]))[0].c)
    await db.query('delete from public.rsvps where user_id = $1', [BEN])
    return results.every((n) => n === 0) || JSON.stringify(results)
  })
  await step('deleting a member\'s RSVPs (member removal) deletes their counts with them', async () => {
    await rsvp(BEN, UPCOMING, 'going'); await guests(BEN, UPCOMING, 1)
    await db.query('delete from public.rsvps where user_id = $1', [BEN])
    return (await q('select count(*)::int c from public.rsvp_guests where user_id = $1', [BEN]))[0].c === 0
  })

  // -- The window ---------------------------------------------------------------------------------------------------------
  await step('the count can change until 24 hours after the start, then is read-only but still readable', async () => {
    await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going'), ($3, $2, 'going')", [JUST_STARTED, BEN, LONG_PAST])
    const during = await guests(BEN, JUST_STARTED, 2)
    const late = await failure(() => guests(BEN, LONG_PAST, 1))
    const lateClear = await failure(() => guests(BEN, LONG_PAST, 0))
    // A count saved while the show was in its window stays visible afterwards.
    await db.query('insert into public.rsvp_guests (show_id, user_id, guests) values ($1, $2, 2)', [LONG_PAST, BEN])
    const visible = await member(CAL, () => q('select guests from public.rsvp_guests where show_id = $1 and user_id = $2', [LONG_PAST, BEN]))
    return (during === 2 && code(late) === '55000' && code(lateClear) === '55000' && visible[0]?.guests === 2) || JSON.stringify([during, code(late), code(lateClear), visible])
  })

  // -- A guest is never attendance ------------------------------------------------------------------------------------------
  await step('a count adds no RSVP, attendance entry or attendance-summary change', async () => {
    await db.query('delete from public.rsvp_guests'); await db.query('delete from public.rsvps')
    await rsvp(BEN, UPCOMING, 'going'); await rsvp(CAL, UPCOMING, 'going')
    const read = () => one(`select (select count(*) from public.rsvps where show_id = $1 and status = 'going')::int going,
      (select count(*) from public.rsvps)::int total, (select count(*) from public.show_attendance_entries)::int entries,
      (select coalesce(jsonb_agg(to_jsonb(s) order by s::text), '[]'::jsonb) from public.show_attendance_public_summary s where s.show_id = $1)::text summary`, [UPCOMING])
    const before = await read()
    await guests(BEN, UPCOMING, 5)
    const after = await read()
    return (JSON.stringify(before) === JSON.stringify(after) && after.going === 2) || JSON.stringify([before, after])
  })
  await step('deleting a show removes its counts; the API roles hold only SELECT on three columns for authenticated; the trigger function is executable by nobody', async () => {
    await db.query('delete from public.shows where id = $1', [UPCOMING])
    const left = (await q('select count(*)::int c from public.rsvp_guests where show_id = $1', [UPCOMING]))[0].c
    const whole = await q(`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = 'rsvp_guests'
      and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')`)
    const grants = await q(`select string_agg(grantee || ' ' || privilege_type || ' ' || column_name, ',' order by column_name) g from information_schema.column_privileges
      where table_schema = 'public' and table_name = 'rsvp_guests' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')`)
    const functions = await one(`select has_function_privilege('authenticated', 'public.set_my_guests(uuid, integer)', 'execute') a, has_function_privilege('anon', 'public.set_my_guests(uuid, integer)', 'execute') n,
      has_function_privilege('service_role', 'public.set_my_guests(uuid, integer)', 'execute') s, has_function_privilege('authenticated', 'private.clear_rsvp_guests()', 'execute') t`)
    return (left === 0 && whole.length === 0 && grants[0].g === 'authenticated SELECT guests,authenticated SELECT show_id,authenticated SELECT user_id'
      && functions.a === true && functions.n === false && functions.s === false && functions.t === false) || JSON.stringify([left, grants, functions])
  })
}
