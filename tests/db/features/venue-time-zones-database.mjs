import { dbSession } from '../../helpers/database/db-session.mjs'
// Venue time zones (MIG-090, FT-0321): the optional zone of a venue, who may set it, what it must be, and that the calendar feed returns it.
// All data is synthetic. PGlite is one session: real roles are covered by `npm run test:auth`.

const id = (n) => `f3210000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const BEN = id(1)
const VENUE = id(0x100)
const OTHER_VENUE = id(0x101)
const SHOW = id(0x200)
const TOKEN = 'c'.repeat(64)

export async function venueTimeZoneChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db, { headers: true })
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const [user, email, name] of [[ADA, 'vz0@example.test', 'Ada Admin'], [BEN, 'vz1@example.test', 'Ben Member']]) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, email, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  await member(BEN, () => one('select public.set_my_username($1)', ['ben_vz']))
  await db.query(`insert into public.venues (id, name, city, slug) values ($1, 'Synthetic Hall', 'Austin', 'synthetic-hall'), ($2, 'Other Hall', 'Boston', 'other-hall')`, [VENUE, OTHER_VENUE])
  ok('venue time zones: an existing venue has no zone (unknown) and nothing is backfilled',
    (await q('select count(*)::int c from public.venues where time_zone is not null'))[0].c === 0)

  const asMember = await failure(() => member(BEN, () => one('select public.set_venue_time_zone($1, $2)', [VENUE, 'America/Chicago'])))
  ok('venue time zones: a member cannot set a zone through the function', asMember?.code === '42501', JSON.stringify(asMember))
  const direct = await failure(() => member(BEN, () => q('update public.venues set time_zone = $2 where id = $1', [VENUE, 'America/Chicago'])))
  ok('venue time zones: a member cannot write the column directly', direct?.code === '42501', JSON.stringify(direct))

  const set = await member(ADA, () => one('select public.set_venue_time_zone($1, $2) r', [VENUE, ' America/Chicago ']))
  ok('venue time zones: an administrator sets a valid zone, which is stored trimmed', set.r.status === 'updated' && set.r.time_zone === 'America/Chicago', JSON.stringify(set))
  const same = await member(ADA, () => one('select public.set_venue_time_zone($1, $2) r', [VENUE, 'America/Chicago']))
  ok('venue time zones: setting the same zone again changes nothing', same.r.status === 'unchanged')
  const bad = await failure(() => member(ADA, () => one('select public.set_venue_time_zone($1, $2)', [VENUE, 'Mars/Olympus'])))
  ok('venue time zones: a name that is not a time zone is refused and the stored zone is kept',
    bad?.code === '22023' && (await q('select time_zone from public.venues where id = $1', [VENUE]))[0].time_zone === 'America/Chicago', JSON.stringify(bad))
  const missing = await member(ADA, () => one('select public.set_venue_time_zone($1, $2) r', [id(0x999), 'Europe/London']))
  ok('venue time zones: an unknown venue answers not_found', missing.r.status === 'not_found')

  // From here the venue has a show, so its clock changes only together with the start times (MIG-127, tests/db/features/venue-dates-application.mjs).
  await db.query(`insert into public.shows (id, title, date_time, time_local, venue, city, venue_id) values ($1, 'Zone Show', now() + interval '10 days', '20:00', 'Synthetic Hall', 'Austin', $2)`, [SHOW, VENUE])
  await db.query('insert into private.calendar_feed_credentials (user_id, token_hash) values ($1, $2)', [BEN, TOKEN])
  await db.query(`insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'going')`, [SHOW, BEN])

  const feed = await q('select public.calendar_feed_events($1) r', [TOKEN])
  const row = feed[0].r[0]
  ok('venue time zones: the calendar feed returns the venue zone with its show, and only the documented fields',
    row.time_zone === 'America/Chicago' && Object.keys(row).sort().join() === 'city,country,date_time,id,lifecycle_status,region,schedule,time_local,time_zone,title,venue', JSON.stringify(row))

  const refused = await failure(() => member(ADA, () => one('select public.set_venue_time_zone($1, $2)', [VENUE, ''])))
  ok('venue time zones: clearing the zone of a venue with shows is refused', refused?.code === 'PT409' && /has shows/.test(refused.message), JSON.stringify(refused))
  await db.exec(`begin; select set_config('show_tracker.venue_dates', '${VENUE}', true); update public.venues set time_zone = null where id = '${VENUE}'; commit`)
  const cleared = (await q('select public.calendar_feed_events($1) r', [TOKEN]))[0].r[0]
  ok('venue time zones: a venue without a zone is null in the feed', cleared.time_zone === null)

  const audit = await q(`select count(*)::int c from private.audit_changes where entity_type = 'venue' and entity_id = $1 and changes ? 'time_zone'`, [VENUE])
  ok('venue time zones: changes of the zone are written to the audit log', audit[0].c >= 1)
}
