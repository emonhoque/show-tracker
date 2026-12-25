import { dbSession } from '../../helpers/database/db-session.mjs'
// V2.2 WS-J (FT-0201, MIG-093): personal goals inside the canonical database suite. Own-data privacy (no other member, not even an
// administrator, can read, change or remove a goal; a member cannot write another member's row), the period and kind rules, one goal per
// kind, artist and period, at most twelve goals, a goal that never changes after creation, a celebration that can be claimed exactly once
// (a second claim from another device finds nothing to claim), and cascade with the artist (a member's goals go with the account through the Remove member flow, which the account tests cover). All data is synthetic.

const id = (n) => `f2010000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const BEN = id(1)
const CAL = id(2)
const ARTIST = id(0x10)
const PEOPLE = [{ id: ADA, email: 'gl0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'gl1@example.test', name: 'Ben Member' }, { id: CAL, email: 'gl2@example.test', name: 'Cal Member' }]

export async function goalsChecks(db, ok) {
  const { q, one, member, failure } = dbSession(db, { headers: true })
  await db.exec(`alter table auth.users add column if not exists banned_until timestamptz;
    create table if not exists auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users (id) on delete cascade,
      created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);`)
  await db.query("update private.registration_policy set mode = 'open'")
  for (const { id: user, email, name } of PEOPLE) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', $3)`,
      [user, email, JSON.stringify({ display_name: name })])
  }
  await db.query('insert into public.app_admins (user_id) values ($1)', [ADA])
  for (const [user, username] of [[BEN, 'ben_gl'], [CAL, 'cal_gl']]) await member(user, () => one('select public.set_my_username($1)', [username]))
  await db.query(`insert into public.artists (id, artist_name, is_active) values ($1, 'Synthetic Goal Band', false)`, [ARTIST])

  const as_ = (user, sql, args = []) => member(user, () => q(sql, args))
  const add = (user, kind, target, period = ['year', '2027-01-01', '2027-12-31'], artist = null) => as_(user,
    'insert into public.member_goals (kind, target, artist_id, period_kind, period_start, period_end) values ($1, $2, $3, $4, $5, $6) returning id', [kind, target, artist, ...period])

  const [mine] = await add(BEN, 'shows', 10)
  const own = await as_(BEN, 'select user_id, celebrated_at from public.member_goals')
  ok('goals: a member adds a goal; the row is theirs and nothing is celebrated', own.length === 1 && own[0].user_id === BEN && own[0].celebrated_at === null, JSON.stringify(own))
  ok('goals: another member sees nothing', (await as_(CAL, 'select 1 from public.member_goals')).length === 0)
  ok('goals: an administrator sees nothing either (private by design)', (await as_(ADA, 'select 1 from public.member_goals')).length === 0)
  const forged = await failure(() => as_(CAL, 'insert into public.member_goals (user_id, kind, target, period_kind) values ($1, $2, 3, $3)', [BEN, 'shows', 'lifetime']))
  ok('goals: a member cannot write a goal for another member', !!forged, String(forged))
  const upd = await as_(CAL, 'update public.member_goals set celebrated_at = now() where id = $1 returning 1', [mine.id])
  const del = await as_(CAL, 'delete from public.member_goals where id = $1 returning 1', [mine.id])
  ok('goals: another member can neither claim a celebration nor remove a goal', upd.length === 0 && del.length === 0 && (await db.query('select 1 from public.member_goals')).rows.length === 1)

  for (const [name, run] of [
    ['an unknown kind', () => add(BEN, 'budget', 5)],
    ['a target of zero', () => add(BEN, 'cities', 0)],
    ['a target above 10000', () => add(BEN, 'cities', 10001)],
    ['an artist goal without an artist', () => add(BEN, 'artist', 1)],
    ['an artist on a goal that is not about one', () => add(BEN, 'new_venues', 1, ['year', '2027-01-01', '2027-12-31'], ARTIST)],
    ['a year goal that is not a whole calendar year', () => add(BEN, 'new_venues', 1, ['year', '2027-02-01', '2027-12-31'])],
    ['a lifetime goal with dates', () => add(BEN, 'new_venues', 1, ['lifetime', '2027-01-01', '2027-12-31'])],
    ['a custom period that ends before it starts', () => add(BEN, 'new_venues', 1, ['custom', '2027-05-01', '2027-04-01'])],
    ['a custom period without dates', () => add(BEN, 'new_venues', 1, ['custom', null, null])],
  ]) ok(`goals: ${name} is refused`, !!(await failure(run)))
  ok('goals: a custom range of one day and a leap day are accepted', (await add(BEN, 'festivals', 1, ['custom', '2028-02-29', '2028-02-29'])).length === 1)

  const dup = await failure(() => add(BEN, 'shows', 12))
  ok('goals: the same kind and period twice is refused', !!dup)
  ok('goals: the same kind in another period, and an artist goal for each artist, are separate goals',
    (await add(BEN, 'shows', 12, ['lifetime', null, null])).length === 1 && (await add(BEN, 'artist', 1, ['year', '2027-01-01', '2027-12-31'], ARTIST)).length === 1)
  const edited = await as_(BEN, 'update public.member_goals set target = 11 where id = $1 returning target', [mine.id])
  ok('goals: a member edits the target, kind and period of their own goal', edited.length === 1 && edited[0].target === 11
    && (await as_(BEN, "update public.member_goals set kind = 'unique_artists', period_kind = 'lifetime', period_start = null, period_end = null where id = $1 returning id", [mine.id])).length === 1
    && (await as_(BEN, "update public.member_goals set kind = 'shows', target = 10, period_kind = 'year', period_start = '2027-01-01', period_end = '2027-12-31' where id = $1 returning id", [mine.id])).length === 1)
  ok('goals: another member cannot edit it', (await as_(CAL, 'update public.member_goals set target = 99 where id = $1 returning id', [mine.id])).length === 0)
  ok('goals: an edit into an invalid period, an out-of-range target or a duplicate is refused',
    !!(await failure(() => as_(BEN, "update public.member_goals set period_kind = 'custom', period_start = '2027-05-01', period_end = '2027-04-01' where id = $1", [mine.id])))
    && !!(await failure(() => as_(BEN, 'update public.member_goals set target = 0 where id = $1', [mine.id])))
    && !!(await failure(() => as_(BEN, "update public.member_goals set kind = 'festivals', period_kind = 'custom', period_start = '2028-02-29', period_end = '2028-02-29' where id = $1", [mine.id]))))
  ok('goals: the owner column cannot be edited', !!(await failure(() => as_(BEN, 'update public.member_goals set user_id = $2 where id = $1', [mine.id, CAL]))))

  const claim = (user) => as_(user, 'update public.member_goals set celebrated_at = now() where id = $1 and celebrated_at is null returning id', [mine.id])
  ok('goals: the first claim of a celebration wins', (await claim(BEN)).length === 1)
  ok('goals: a second claim (another device, another session) finds nothing to claim', (await claim(BEN)).length === 0)
  const reset = await failure(() => as_(BEN, 'update public.member_goals set celebrated_at = null where id = $1', [mine.id]))
  const move = await failure(() => as_(BEN, "update public.member_goals set celebrated_at = now() + interval '1 day' where id = $1", [mine.id]))
  ok('goals: a claimed celebration can neither be reset nor moved', !!reset && !!move)
  const keep = await as_(BEN, 'update public.member_goals set target = 4 where id = $1 returning celebrated_at', [mine.id])
  ok('goals: editing a celebrated goal keeps its celebration unless the update clears it', keep.length === 1 && keep[0].celebrated_at !== null)
  ok('goals: the celebration can be cleared only together with a change to what the goal counts',
    !!(await failure(() => as_(BEN, 'update public.member_goals set celebrated_at = null where id = $1', [mine.id])))
    && (await as_(BEN, 'update public.member_goals set target = 30, celebrated_at = null where id = $1 returning celebrated_at', [mine.id]))[0].celebrated_at === null
    && (await claim(BEN)).length === 1)
  ok('goals: an edit cannot move a claimed celebration to another time',
    !!(await failure(() => as_(BEN, "update public.member_goals set target = 31, celebrated_at = now() + interval '2 day' where id = $1", [mine.id]))))

  for (let n = 0; n < 12; n++) {
    const existing = Number((await as_(BEN, 'select count(*)::int c from public.member_goals'))[0].c)
    if (existing >= 12) break
    await add(BEN, 'cities', n + 1, ['custom', '2030-01-01', `2030-01-${String(n + 1).padStart(2, '0')}`])
  }
  const thirteenth = await failure(() => add(BEN, 'cities', 99, ['custom', '2031-01-01', '2031-01-02']))
  ok('goals: a thirteenth goal is refused, and another member is not affected by it', !!thirteenth && (await add(CAL, 'shows', 3)).length === 1)

  await as_(BEN, 'delete from public.member_goals where id = $1', [mine.id])
  ok('goals: the owner removes a goal', (await as_(BEN, 'select 1 from public.member_goals where id = $1', [mine.id])).length === 0)

  await db.query('delete from public.artists where id = $1', [ARTIST])
  ok('goals: removing the artist removes the goals about them', (await db.query('select 1 from public.member_goals where artist_id = $1', [ARTIST])).rows.length === 0)
}
