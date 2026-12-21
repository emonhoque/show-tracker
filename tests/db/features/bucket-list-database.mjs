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

  await as_(BEN, 'insert into public.artist_bucket_list (artist_id) values ($1)', [ARTIST_B])
  await db.query('delete from public.artists where id = $1', [ARTIST_B])
  ok('bucket list: removing the artist removes its entries', (await db.query('select 1 from public.artist_bucket_list where artist_id = $1', [ARTIST_B])).rows.length === 0)
}
