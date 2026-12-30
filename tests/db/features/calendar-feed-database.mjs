import { dbSession } from '../../helpers/database/db-session.mjs'
import { seedMembers } from '../../helpers/database/synthetic-members.mjs'
// FT-0053: the personal Going calendar feed. Synthetic data only. The rules under test: a credential is the digest of a token
// and nothing else; only the owner issues, replaces or revokes theirs; a feed answers only for a digest that is currently
// stored, only for an active member, and then returns the Going shows of that member in a fixed, minimal shape; a replaced or
// revoked credential and a frozen or removed member answer null; nothing is readable through any API role.

const ADA = 'fe530000-0000-4000-8000-000000000001'
const BEN = 'fe530000-0000-4000-8000-000000000002'
const CAL = 'fe530000-0000-4000-8000-000000000003'
const OUTSIDER = 'fe530000-0000-4000-8000-0000000000ff'
const PEOPLE = [
  { id: ADA, email: 'ft53-0@example.test', name: 'Ada Feed' },
  { id: BEN, email: 'ft53-1@example.test', name: 'Ben Feed' },
  { id: CAL, email: 'ft53-2@example.test', name: 'Cal Feed' },
]
const hash = (c) => c.repeat(64).slice(0, 64)
const [H_A1, H_A2, H_B1, H_C1] = [hash('a'), hash('b'), hash('c'), hash('d')]
const show = (n) => `fe531000-0000-4000-8000-${String(n).padStart(12, '0')}`

export async function calendarFeedChecks(db, ok) {
  const { q, one, member, server, as, failure } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  const code = (error) => error?.code ?? null

  await db.exec('alter table auth.users add column if not exists banned_until timestamptz')
  await seedMembers(db, PEOPLE, [])
  await db.query("update private.registration_policy set mode = 'open'")
  await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, 'ft53-out@example.test', now(), '{"provider":"email"}', '{}') on conflict do nothing`, [OUTSIDER])
  await db.query('delete from public.profiles where id = $1', [OUTSIDER])

  const insertShow = (n, title, interval, extra = {}) => db.query(
    `insert into public.shows (id, title, date_time, venue, city, time_local, notes, ticket_url) values ($1, $2, now() + $3::interval, $4, $5, $6, $7, $8)`,
    [show(n), title, interval, extra.venue ?? 'The Hall', extra.city ?? 'Boston', extra.time ?? '20:00', extra.notes ?? 'private note', extra.ticket ?? 'https://tickets.example.test/x'])
  await insertShow(1, 'Soon', '5 days')
  await insertShow(2, 'Later, with; punctuation', '40 days', { time: '17:30' })
  await insertShow(3, 'Maybe Show', '6 days')
  await insertShow(4, 'Not Going Show', '7 days')
  await insertShow(5, 'Last Year', '-200 days')
  await insertShow(6, 'Too Old', '-400 days')
  await insertShow(7, 'Cal Only', '8 days')
  const rsvp = (user, n, status) => db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, $3)
    on conflict (show_id, user_id) do update set status = excluded.status`, [show(n), user, status])
  for (const n of [1, 2, 5, 6]) await rsvp(ADA, n, 'going')
  await rsvp(ADA, 3, 'maybe'); await rsvp(ADA, 4, 'not_going')
  await rsvp(BEN, 1, 'going'); await rsvp(CAL, 7, 'going')
  await db.query("insert into public.rsvps (show_id, name, status) values ($1, 'Legacy Name', 'going')", [show(1)])

  const feed = (digest) => server(() => one('select public.calendar_feed_events($1) as v', [digest])).then((r) => r.v)
  const status = (user) => member(user, () => one('select public.get_my_calendar_feed() as v')).then((r) => r.v)
  const rotate = (user, digest) => member(user, () => one('select public.rotate_my_calendar_feed($1) as v', [digest])).then((r) => r.v)
  const revoke = (user) => member(user, () => one('select public.revoke_my_calendar_feed() as v')).then((r) => r.v)

  // -- Owner controls ---------------------------------------------------------------------------------------------------
  await step('a show at a venue with a region and country carries them; one without a venue record carries none (MIG-133)', async () => {
    const venue = (await one(`insert into public.venues (name, city, region, country) values ('Feed Hall Toronto', 'Toronto', 'ON', 'CA') returning id`)).id
    await q('update public.shows set venue_id = $2, city = \'Toronto\' where id = $1', [show(2), venue])
    await q('update public.shows set venue_id = null where id = $1', [show(1)])
    await rotate(CAL, H_C1); await rsvp(CAL, 2, 'going'); await rsvp(CAL, 1, 'going')
    const rows = Object.fromEntries((await feed(H_C1)).map((e) => [e.id, [e.city, e.region, e.country]]))
    await revoke(CAL); await rsvp(CAL, 2, 'not_going'); await rsvp(CAL, 1, 'not_going')
    return JSON.stringify([rows[show(2)], rows[show(1)]]) === JSON.stringify([['Toronto', 'ON', 'CA'], ['Boston', null, null]]) || JSON.stringify(rows)
  })
  await step('a member with no credential has an inactive status and a feed digest answers null', async () => {
    const s = await status(ADA)
    return (s.active === false && (await feed(H_A1)) === null) || JSON.stringify(s)
  })
  await step('issuing stores only the 64-hex digest, for the caller, and reports the issue time', async () => {
    const s = await rotate(ADA, H_A1)
    const rows = await q('select user_id, token_hash, last_fetched_at from private.calendar_feed_credentials')
    return (s.active === true && s.last_fetched_at === null && typeof s.created_at === 'string' && rows.length === 1 && rows[0].user_id === ADA && rows[0].token_hash === H_A1) || JSON.stringify([s, rows])
  })
  await step('a digest that is not 64 lowercase hex characters is refused (22023), nothing stored', async () => {
    const bad = []
    for (const value of [null, '', 'short', H_B1.toUpperCase(), `${H_B1}0`, `${H_B1.slice(0, 63)}z`]) bad.push(code(await failure(() => rotate(BEN, value))))
    return (bad.every((c) => c === '22023') && (await q('select 1 from private.calendar_feed_credentials where user_id = $1', [BEN])).length === 0) || JSON.stringify(bad)
  })
  await step('two members may not hold the same digest (unique), and the second is refused without changing the first', async () => {
    const error = await failure(() => rotate(BEN, H_A1))
    return (code(error) === '23505' && (await q('select token_hash from private.calendar_feed_credentials where user_id = $1', [ADA]))[0].token_hash === H_A1) || String(error?.message)
  })
  await step('replacing the credential changes the digest at once: the old digest answers null, the new one works', async () => {
    const before = await feed(H_A1)
    const s = await rotate(ADA, H_A2)
    return (Array.isArray(before) && s.active === true && (await feed(H_A1)) === null && Array.isArray(await feed(H_A2))) || 'rotation not immediate'
  })
  await step('revoking deletes the credential, is repeatable, and the digest answers null afterwards', async () => {
    const first = await revoke(ADA)
    const second = await revoke(ADA)
    const none = (await status(ADA)).active === false && (await feed(H_A2)) === null
    await rotate(ADA, H_A1)
    return (first.active === false && second.active === false && none) || JSON.stringify([first, second])
  })
  await step('a member revoking or reading acts on their own credential only', async () => {
    await rotate(BEN, H_B1)
    await revoke(CAL)
    return ((await status(BEN)).active === true && (await status(ADA)).active === true && (await status(CAL)).active === false) || 'cross-member effect'
  })

  // -- The feed ---------------------------------------------------------------------------------------------------------
  await step('the feed lists only the owner\'s Going shows, from twelve months ago onward, in time order', async () => {
    const events = await feed(H_A1)
    const titles = events.map((e) => e.title)
    return (JSON.stringify(titles) === JSON.stringify(['Last Year', 'Soon', 'Later, with; punctuation'])) || JSON.stringify(titles)
  })
  await step('every event has exactly the id, title, venue, city, start, local time, zone, timetable times and status: no notes, ticket link, member or RSVP data', async () => {
    const events = await feed(H_A1)
    const keys = events.map((e) => Object.keys(e).sort().join(','))
    const text = JSON.stringify(events)
    return (keys.every((k) => k === 'city,country,date_time,id,lifecycle_status,region,schedule,time_local,time_zone,title,venue') && !/private note|tickets\.example|Legacy Name|Ben Feed|Cal Feed/.test(text)) || JSON.stringify(keys)
  })
  await step('the timetable of a show is its kinds, starts and ends in time order, without labels or stages; a show without one has an empty list', async () => {
    await db.query(`insert into public.show_schedule_items (show_id, kind, label, stage, starts_at, ends_at)
      select $1, k, 'private label', 'private stage', s.date_time + a::interval, s.date_time + b::interval
        from public.shows s, (values ('set', '2 hours', '3 hours'), ('doors', '-1 hour', null)) t(k, a, b) where s.id = $1`, [show(1)])
    const events = await feed(H_A1)
    const soon = events.find((e) => e.title === 'Soon')
    const hours = soon.schedule.map((i) => [i.kind, ...[i.starts_at, i.ends_at].map((at) => at === null ? null : (new Date(at) - new Date(soon.date_time)) / 3600000)])
    await db.query('delete from public.show_schedule_items where show_id = $1', [show(1)])
    return (JSON.stringify(hours) === JSON.stringify([['doors', -1, null], ['set', 2, 3]]) && soon.schedule.every((i) => Object.keys(i).sort().join(',') === 'ends_at,kind,starts_at')
      && !/private (label|stage)/.test(JSON.stringify(events)) && events.filter((e) => e !== soon).every((e) => e.schedule.length === 0)) || JSON.stringify(soon.schedule)
  })
  await step('another member\'s digest returns that member\'s shows only', async () => {
    const ben = (await feed(H_B1)).map((e) => e.title)
    return (JSON.stringify(ben) === JSON.stringify(['Soon'])) || JSON.stringify(ben)
  })
  await step('an RSVP change shows on the next fetch: Maybe becomes Going, Going becomes Not going', async () => {
    await rsvp(ADA, 3, 'going'); await rsvp(ADA, 1, 'not_going')
    const titles = (await feed(H_A1)).map((e) => e.title)
    await rsvp(ADA, 3, 'maybe'); await rsvp(ADA, 1, 'going')
    return (titles.includes('Maybe Show') && !titles.includes('Soon')) || JSON.stringify(titles)
  })
  await step('an edited show and a deleted show are reflected on the next fetch', async () => {
    await db.query("update public.shows set title = 'Soon (moved)', date_time = date_time + interval '1 day' where id = $1", [show(1)])
    const edited = (await feed(H_A1)).find((e) => e.id === show(1))
    await db.query('delete from public.shows where id = $1', [show(2)])
    const titles = (await feed(H_A1)).map((e) => e.title)
    return (edited?.title === 'Soon (moved)' && !titles.includes('Later, with; punctuation')) || JSON.stringify([edited, titles])
  })
  await step('an active credential with nothing Going is an empty array, not null', async () => {
    await rotate(CAL, H_C1)
    await db.query('delete from public.rsvps where user_id = $1', [CAL])
    const empty = await feed(H_C1)
    await rsvp(CAL, 7, 'going')
    return (Array.isArray(empty) && empty.length === 0) || JSON.stringify(empty)
  })
  await step('malformed digests answer null and never error', async () => {
    const answers = []
    for (const value of [null, '', 'x', H_A1.toUpperCase(), `${H_A1} `, `${H_A1}' or true --`]) answers.push(await feed(value))
    return answers.every((a) => a === null) || JSON.stringify(answers)
  })
  await step('a frozen account and a removed profile answer null; the credential returns with the account', async () => {
    await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [BEN])
    const frozen = await feed(H_B1)
    await db.query('update auth.users set banned_until = null where id = $1', [BEN])
    const back = await feed(H_B1)
    await db.query('delete from public.profiles where id = $1', [CAL])
    const removed = await feed(H_C1)
    const gone = (await q('select 1 from private.calendar_feed_credentials where user_id = $1', [CAL])).length === 0
    return (frozen === null && Array.isArray(back) && removed === null && gone) || JSON.stringify([frozen, back, removed, gone])
  })
  await step('last_fetched_at records a use, and writes at most every 30 minutes', async () => {
    await db.query('update private.calendar_feed_credentials set last_fetched_at = null where user_id = $1', [ADA])
    await feed(H_A1)
    const first = (await one('select last_fetched_at t from private.calendar_feed_credentials where user_id = $1', [ADA])).t
    await db.query("update private.calendar_feed_credentials set last_fetched_at = now() - interval '10 minutes' where user_id = $1", [ADA])
    const recent = (await one('select last_fetched_at t from private.calendar_feed_credentials where user_id = $1', [ADA])).t
    await feed(H_A1)
    const skipped = (await one('select last_fetched_at t from private.calendar_feed_credentials where user_id = $1', [ADA])).t
    await db.query("update private.calendar_feed_credentials set last_fetched_at = now() - interval '31 minutes' where user_id = $1", [ADA])
    await feed(H_A1)
    const refreshed = (await one("select last_fetched_at > now() - interval '1 minute' as fresh from private.calendar_feed_credentials where user_id = $1", [ADA])).fresh
    const shown = (await status(ADA)).last_fetched_at
    return (first !== null && String(skipped) === String(recent) && refreshed === true && typeof shown === 'string') || JSON.stringify([first, recent, skipped, refreshed])
  })
  await step('issuing again clears the last-use time, so Settings shows "not checked yet" for the new link', async () => {
    const s = await rotate(ADA, H_A2)
    await rotate(ADA, H_A1)
    return s.last_fetched_at === null || JSON.stringify(s)
  })
  await step('concurrent feed requests all succeed and the credential is unchanged', async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => feed(H_A1)))
    return (results.every((r) => Array.isArray(r) && r.length === results[0].length) && (await one('select token_hash h from private.calendar_feed_credentials where user_id = $1', [ADA])).h === H_A1) || 'concurrent feed failure'
  })

  // -- Who can reach what -----------------------------------------------------------------------------------------------
  await step('no API role can read or write the credential table, and it has row-level security', async () => {
    const failures = []
    for (const [role, sub] of [['anon', null], ['authenticated', ADA], ['service_role', null]]) {
      for (const sql of ['select * from private.calendar_feed_credentials', 'delete from private.calendar_feed_credentials', "update private.calendar_feed_credentials set token_hash = '0'"]) {
        const e = await failure(() => as(role, sub, () => q(sql)))
        if (code(e) !== '42501') failures.push(`${role}: ${sql} -> ${e?.message}`)
      }
    }
    const rls = (await one("select relrowsecurity r from pg_class where oid = 'private.calendar_feed_credentials'::regclass")).r
    return (failures.length === 0 && rls === true) || JSON.stringify(failures)
  })
  await step('the feed function runs for the server role alone; members and anonymous callers cannot call it', async () => {
    const denied = []
    for (const [role, sub] of [['anon', null], ['authenticated', ADA]]) {
      const e = await failure(() => as(role, sub, () => q('select public.calendar_feed_events($1)', [H_A1])))
      denied.push(code(e))
    }
    return denied.every((c) => c === '42501') || JSON.stringify(denied)
  })
  await step('the member functions are for members: anon and the server role cannot call them, and an account without a profile is refused', async () => {
    const results = []
    for (const [role, sub] of [['anon', null], ['service_role', null]]) {
      for (const sql of ['select public.get_my_calendar_feed()', 'select public.revoke_my_calendar_feed()', `select public.rotate_my_calendar_feed('${H_A2}')`]) {
        results.push(code(await failure(() => as(role, sub, () => q(sql)))))
      }
    }
    const outsider = [code(await failure(() => status(OUTSIDER))), code(await failure(() => rotate(OUTSIDER, H_A2))), code(await failure(() => revoke(OUTSIDER)))]
    return ([...results, ...outsider].every((c) => c === '42501')) || JSON.stringify([results, outsider])
  })
  await step('all four functions are SECURITY DEFINER with an empty search path and no PUBLIC execute', async () => {
    const fns = await q(`select p.proname, p.prosecdef, p.proconfig, has_function_privilege('public', p.oid, 'execute') pub
      from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('get_my_calendar_feed','rotate_my_calendar_feed','revoke_my_calendar_feed','calendar_feed_events')`)
    return (fns.length === 4 && fns.every((f) => f.prosecdef && (f.proconfig ?? []).includes('search_path=""') && !f.pub)) || JSON.stringify(fns)
  })
  await step('a member removed from Show Tracker takes the credential with them', async () => {
    await db.query('delete from public.profiles where id = $1', [BEN])
    return (await q('select 1 from private.calendar_feed_credentials where user_id = $1', [BEN])).length === 0
  })
}

/** The unregistered MIG-037 prototype (DR-256) is removed when this file is applied over it: an empty table goes, a non-empty one stays. */
export async function calendarFeedPrototypeCleanupChecks(db, migrationSql, ok) {
  const { q, one } = dbSession(db)
  const step = async (title, fn) => { try { const r = await fn(); ok(title, r === true, r === true ? undefined : `step did not return true: ${JSON.stringify(r) ?? String(r)}`) } catch (e) { await db.exec('rollback').catch(() => {}); ok(title, false, e.stack ?? e.message) } }
  await seedMembers(db, [{ id: 'fe530000-0000-4000-8000-0000000000a1', email: 'ft53-proto@example.test', name: 'Proto Owner' }])
  const prototype = `
    create table private.calendar_subscriptions (user_id uuid primary key references public.profiles(id) on delete cascade, token_hash text not null unique);
    create function public.manage_calendar_subscription(p_action text, p_token_hash text default null) returns boolean language sql as 'select true';
    create function public.calendar_subscription_events(p_token_hash text) returns jsonb language sql as 'select null::jsonb';`
  await db.exec('drop table if exists private.calendar_feed_credentials cascade; drop function if exists public.get_my_calendar_feed(), public.rotate_my_calendar_feed(text), public.revoke_my_calendar_feed(), public.calendar_feed_events(text)')
  await db.exec(prototype)
  await db.exec(migrationSql)
  await step('over the prototype: both prototype functions and the empty prototype table are gone, the new objects exist', async () => {
    const left = await q(`select 1 from pg_proc where pronamespace = 'public'::regnamespace and proname in ('manage_calendar_subscription','calendar_subscription_events')`)
    const table = (await one("select to_regclass('private.calendar_subscriptions') as t")).t
    const fresh = (await one("select to_regclass('private.calendar_feed_credentials') as t")).t
    return (left.length === 0 && table === null && fresh !== null) || JSON.stringify([left, table, fresh])
  })
  await db.exec('drop table private.calendar_feed_credentials cascade; drop function public.get_my_calendar_feed(), public.rotate_my_calendar_feed(text), public.revoke_my_calendar_feed(), public.calendar_feed_events(text)')
  await db.exec(prototype)
  const owner = (await one('select id from public.profiles limit 1')).id
  await db.query(`insert into private.calendar_subscriptions values ($1, repeat('e', 64))`, [owner])
  await db.exec(migrationSql)
  await step('a prototype table that holds a row is left in place (a notice, not a failure) and the new objects still exist', async () => {
    const rows = await q('select 1 from private.calendar_subscriptions')
    return (rows.length === 1 && (await one("select to_regclass('private.calendar_feed_credentials') as t")).t !== null) || 'prototype table was removed or the migration failed'
  })
  await db.exec('drop table private.calendar_subscriptions')
}
