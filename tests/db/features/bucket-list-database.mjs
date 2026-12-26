import { dbSession } from '../../helpers/database/db-session.mjs'
// V2.2 WS-G (FT-0140, D-19, MIG-092): the artist bucket list inside the canonical database suite. Own-data privacy (no other member, not even
// an administrator, can read, change or remove an entry; a member cannot write another member's row), alerts off by default and the only
// writable column after creation, cascade with the artist and the member, and the service-role alert read (upcoming, not recycled,
// not already answered, alerts on, service role only). All data is synthetic. Real roles through PostgREST are in `npm run test:auth`.

const id = (n) => `f1400000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const BEN = id(1)
const CAL = id(2)
const ARTIST_A = id(0x10)
const ARTIST_B = id(0x11)
const FUTURE = id(0x21)
const PAST = id(0x22)
const RECYCLED = id(0x23)
const ANSWERED = id(0x24)
const PEOPLE = [{ id: ADA, email: 'bl0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'bl1@example.test', name: 'Ben Member' }, { id: CAL, email: 'bl2@example.test', name: 'Cal Member' }]

export async function bucketListChecks(db, ok) {
  const { q, one, member, as, failure } = dbSession(db, { headers: true })
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const { id: user, email, name } of PEOPLE) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, email, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  for (const [user, username] of [[BEN, 'ben_bl'], [CAL, 'cal_bl']]) await member(user, () => one('select public.set_my_username($1)', [username]))

  await db.query(`insert into public.artists (id, artist_name, is_active) values ($1, 'Synthetic Band A', false), ($2, 'Synthetic Band B', false)`, [ARTIST_A, ARTIST_B])
  const show = (sid, title, when, extra = '') => db.query(`insert into public.shows (id, title, date_time, time_local, venue, city) values ($1, $2, ${when}, '20:00', 'Hall', 'City')`, [sid, title])
  await show(FUTURE, 'Future Show', "now() + interval '30 days'")
  await show(PAST, 'Past Show', "now() - interval '30 days'")
  await show(RECYCLED, 'Recycled Show', "now() + interval '40 days'")
  await show(ANSWERED, 'Answered Show', "now() + interval '50 days'")
  for (const sid of [FUTURE, PAST, RECYCLED, ANSWERED]) {
    await db.query(`insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id) values ($1, 0, 'Synthetic Band A', 'Headliner', $2)`, [sid, ARTIST_A])
  }
  await db.query(`update public.shows set recycled_at = now() where id = $1`, [RECYCLED])
  await member(BEN, () => q("select * from public.set_my_rsvp($1, 'going')", [ANSWERED]))

  const as_ = (user, sql, args = []) => member(user, () => q(sql, args))
  await as_(BEN, 'insert into public.artist_bucket_list (artist_id) values ($1)', [ARTIST_A])
  const mine = await as_(BEN, 'select artist_id, alerts, user_id from public.artist_bucket_list')
  ok('bucket list: a member adds an artist; the row is theirs and alerts are off by default', mine.length === 1 && mine[0].user_id === BEN && mine[0].alerts === false, JSON.stringify(mine))

  ok('bucket list: another member sees nothing', (await as_(CAL, 'select 1 from public.artist_bucket_list')).length === 0)
  ok('bucket list: an administrator sees nothing either (private by design, D-19)', (await as_(ADA, 'select 1 from public.artist_bucket_list')).length === 0)
  const forged = await failure(() => as_(CAL, 'insert into public.artist_bucket_list (user_id, artist_id) values ($1, $2)', [BEN, ARTIST_B]))
  ok('bucket list: a member cannot write a row for another member', !!forged, String(forged))
  const upd = await as_(CAL, 'update public.artist_bucket_list set alerts = true where artist_id = $1 returning 1', [ARTIST_A])
  const del = await as_(CAL, 'delete from public.artist_bucket_list where artist_id = $1 returning 1', [ARTIST_A])
  ok('bucket list: another member can neither change nor remove an entry', upd.length === 0 && del.length === 0 && (await db.query('select 1 from public.artist_bucket_list')).rows.length === 1)
  const dup = await failure(() => as_(BEN, 'insert into public.artist_bucket_list (artist_id) values ($1)', [ARTIST_A]))
  ok('bucket list: the same artist twice is refused', !!dup)
  const moved = await failure(() => as_(BEN, 'update public.artist_bucket_list set created_at = now() - interval \'1 year\' where artist_id = $1', [ARTIST_A]))
  ok('bucket list: only alerts can be changed after creation', !!moved)
  const alerts = await as_(BEN, 'update public.artist_bucket_list set alerts = true where artist_id = $1 returning alerts', [ARTIST_A])
  ok('bucket list: the owner turns alerts on', alerts[0]?.alerts === true)

  const candidates = () => as('service_role', null, () => q('select user_id, artist_id, show_id, title, venue, city from public.notification_bucket_list_candidates(now())'))
  const found = await candidates()
  ok('bucket list alerts: an upcoming show listing the artist is a candidate; past, recycled and already-answered shows are not',
    found.length === 1 && found[0].show_id === FUTURE && found[0].user_id === BEN && found[0].title === 'Future Show', JSON.stringify(found))
  await as_(BEN, 'update public.artist_bucket_list set alerts = false where artist_id = $1', [ARTIST_A])
  ok('bucket list alerts: nothing for an entry with alerts off', (await candidates()).length === 0)
  const direct = await failure(() => as_(BEN, 'select * from public.notification_bucket_list_candidates(now())'))
  ok('bucket list alerts: members cannot call the alert read', !!direct)

  // Listing an artist again (MIG-107): the earlier listing is closed with its dates, never replaced.
  const relist = async (user, artist = ARTIST_A) => (await as_(user, 'select public.relist_bucket_artist($1) r', [artist]))[0].r
  const history = () => db.query('select user_id, artist_id, listed_at, ended_at from public.artist_bucket_history order by listed_at').then((r) => r.rows)
  const entry = async () => (await db.query('select alerts, created_at from public.artist_bucket_list where user_id = $1 and artist_id = $2', [BEN, ARTIST_A])).rows[0]
  await as_(BEN, 'update public.artist_bucket_list set alerts = true where artist_id = $1', [ARTIST_A])
  await db.query("update public.artist_bucket_list set created_at = now() - interval '60 days' where user_id = $1", [BEN])
  const listed = (await entry()).created_at
  ok('listing again: refused while no show since the entry was attended (the entry keeps its date)', (await relist(BEN)) === false && (await history()).length === 0 && +(await entry()).created_at === +listed)
  await db.query("insert into public.rsvps (show_id, user_id, status) values ($1, $2, 'maybe')", [PAST, BEN])
  ok('listing again: a Maybe is not attendance', (await relist(BEN)) === false)
  await db.query("update public.rsvps set status = 'going' where show_id = $1 and user_id = $2", [PAST, BEN])
  ok('listing again: another member cannot do it for them', (await relist(CAL)) === false && (await history()).length === 0)
  ok('listing again: after an attended show it starts a new entry', (await relist(BEN)) === true)
  const [closed, ...more] = await history(), now = await entry()
  ok('listing again: the closed listing keeps the original date and ends where the new one starts; the alert choice stays',
    more.length === 0 && closed.user_id === BEN && closed.artist_id === ARTIST_A && +closed.listed_at === +listed && +closed.ended_at === +now.created_at && +now.created_at > +listed && now.alerts === true, JSON.stringify({ closed, now }))
  ok('listing again: a second press changes nothing (the new entry has no show of its own)', (await relist(BEN)) === false && (await history()).length === 1)
  ok('earlier listings: private to the member, with no administrator exception',
    (await as_(BEN, 'select 1 from public.artist_bucket_history')).length === 1 && (await as_(CAL, 'select 1 from public.artist_bucket_history')).length === 0 && (await as_(ADA, 'select 1 from public.artist_bucket_history')).length === 0)
  const written = [
    await failure(() => as_(BEN, "insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values ($1, $2, '2020-01-01', '2021-01-01')", [BEN, ARTIST_B])),
    await failure(() => as_(BEN, "update public.artist_bucket_history set listed_at = '2020-01-01'")),
  ]
  ok('earlier listings: nobody can invent or change one, their own included', written.every((e) => /permission denied/.test(e?.message ?? '')), JSON.stringify(written))
  const anon = [await failure(() => as('anon', null, () => q('select * from public.artist_bucket_history'))), await failure(() => as('anon', null, () => q('select public.relist_bucket_artist($1)', [ARTIST_A]))),
    await failure(() => as('service_role', null, () => q('select public.relist_bucket_artist($1)', [ARTIST_A])))]
  ok('earlier listings: a signed-out caller and the service role reach neither', anon.every((e) => /permission denied/.test(e?.message ?? '')), JSON.stringify(anon))
  await as_(BEN, 'delete from public.artist_bucket_list where artist_id = $1', [ARTIST_A])
  ok('earlier listings: removing the open entry leaves them', (await history()).length === 1)
  await as_(CAL, 'delete from public.artist_bucket_history')
  ok('earlier listings: another member cannot remove one', (await history()).length === 1)
  await as_(BEN, 'delete from public.artist_bucket_history')
  ok('earlier listings: the member removes their own', (await history()).length === 0)

  await as_(BEN, 'insert into public.artist_bucket_list (artist_id) values ($1)', [ARTIST_B])
  await db.query("insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values ($1, $2, '2025-01-01', '2026-01-01')", [BEN, ARTIST_B])
  await db.query('delete from public.artists where id = $1', [ARTIST_B])
  ok('bucket list: removing the artist removes its entries', (await db.query('select 1 from public.artist_bucket_list where artist_id = $1', [ARTIST_B])).rows.length === 0 && (await history()).length === 0)

  // MIG-110: at most 200 artists, also for a direct or a simultaneous insert.
  await db.query("insert into public.artists (id, artist_name, is_active) select ('f1400000-0000-4000-9000-' || lpad(n::text, 12, '0'))::uuid, 'Limit ' || n, false from generate_series(1, 201) n")
  await db.query("insert into public.artist_bucket_list (user_id, artist_id) select $1, id from public.artists where artist_name like 'Limit %' and artist_name <> 'Limit 201' order by id limit (200 - (select count(*) from public.artist_bucket_list where user_id = $1))", [CAL])
  const over = await failure(() => as_(CAL, "insert into public.artist_bucket_list (artist_id) values ('f1400000-0000-4000-9000-000000000201')"))
  const again = await failure(() => as_(CAL, "insert into public.artist_bucket_list (artist_id) select artist_id from public.artist_bucket_list limit 1"))
  ok('bucket list: the 201st artist is refused, and one already listed is answered as before', over?.code === '23514' && again?.code === '23505', JSON.stringify([over?.code, again?.code]))
  await db.query("delete from public.artists where artist_name like 'Limit %'")

  // MIG-109: an alert is sent once, also after its notification has been deleted (90 days).
  await as_(BEN, 'insert into public.artist_bucket_list (artist_id, alerts) values ($1, true)', [ARTIST_A])
  await db.query('delete from public.rsvps where user_id = $1', [BEN])
  const forFuture = async () => (await candidates()).filter((row) => row.show_id === FUTURE && row.user_id === BEN).length
  ok('alerts: an alert not yet sent is a candidate', (await forFuture()) === 1)
  // MIG-120: hiding the bucket list pauses its alerts; the list and the choice for each artist stay, and showing it again resumes them.
  const listing = async () => JSON.stringify((await db.query('select * from public.artist_bucket_list order by user_id, artist_id')).rows)
  const visible = (feature, shown) => as_(BEN, 'select public.set_my_feature_visibility($1, $2)', [feature, shown])
  const kept = await listing()
  await visible('goals', false)
  ok('alerts: hiding another feature changes nothing', (await forFuture()) === 1)
  await visible('bucket_list', false)
  ok('alerts: none while the member hides the bucket list', (await forFuture()) === 0)
  await as_(CAL, "select public.set_my_feature_visibility('bucket_list', false)")
  await visible('bucket_list', true)
  ok('alerts: shown again, a show still ahead is a candidate again; another member\'s choice does not matter, and the list never changed', (await forFuture()) === 1 && (await listing()) === kept)
  const alert = () => db.query(`insert into public.notifications (user_id, category, kind, title, reason, dedup_key) values ($1, 'bucket_list', 'bucket_list.artist_announced', 'Announced', 'Your bucket list', $2)`, [BEN, `bucket-list:${BEN}:${ARTIST_A}:${FUTURE}`])
  await alert()
  await db.query('delete from public.notifications where user_id = $1', [BEN])
  ok('alerts: the deleted notification does not bring the alert back', (await forFuture()) === 0)
  await as_(BEN, 'delete from public.artist_bucket_list where artist_id = $1', [ARTIST_A])
  await as_(BEN, 'insert into public.artist_bucket_list (artist_id, alerts) values ($1, true)', [ARTIST_A])
  ok('alerts: listing the artist again does not repeat it', (await forFuture()) === 0)
  const readers = []
  for (const role of ['anon', 'authenticated', 'service_role']) readers.push(await failure(() => as(role, role === 'authenticated' ? BEN : null, () => q('select * from private.bucket_list_alerts'))))
  ok('alerts: no API role reads the record', readers.every((e) => /permission denied/.test(e?.message ?? '')), JSON.stringify(readers))
  await db.query('delete from public.shows where id = $1', [FUTURE])
  ok('alerts: the record goes with its show', (await db.query('select 1 from private.bucket_list_alerts where show_id = $1', [FUTURE])).rows.length === 0)
}
