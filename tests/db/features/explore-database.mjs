import { dbSession } from '../../helpers/database/db-session.mjs'
// V2.2 WS-K (FT-0329, MIG-097): Explore Show Tracker inside the canonical database suite. A member's progress is their own (no other member,
// not even an administrator, can read it; nobody writes another's row), a revision only moves forward, the Home dismissal is the member's own,
// Show Tracker Expert is awarded only by the server function (never by a member), only once, never for an empty list or an incomplete one, and
// never removed; administrators read counts only (a count under five is hidden). All data is synthetic.
// PGlite is one session: real roles are covered by `npm run test:auth`.

const id = (n) => `f3290000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ADA = id(0xad)
const BEN = id(1)
const CAL = id(2)
const PEOPLE = [{ id: ADA, email: 'ex0@example.test', name: 'Ada Admin' }, { id: BEN, email: 'ex1@example.test', name: 'Ben Member' }, { id: CAL, email: 'ex2@example.test', name: 'Cal Member' }]

export async function exploreChecks(db, ok) {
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
  for (const [user, username] of [[BEN, 'ben_ex'], [CAL, 'cal_ex']]) await member(user, () => one('select public.set_my_username($1)', [username]))
  const as_ = (user, sql, args = []) => member(user, () => q(sql, args))
  const open = (user, key, revision = 1) => as_(user, 'insert into public.explore_progress (guide_key, revision) values ($1, $2) on conflict (user_id, guide_key) do update set revision = excluded.revision returning revision', [key, revision])
  // MIG-101: Explore ships off. While it is off nothing new is recorded and nothing is awarded; an administrator turns it on, a member cannot.
  ok('explore: it is off by default, and any signed-in member can read that (a signed-out caller reads off)',
    (await member(BEN, () => one("select public.feature_enabled('explore') r"))).r === false && (await q("select public.feature_enabled('explore') r"))[0].r === false)
  ok('explore: an unknown feature reads as off and cannot be set', (await member(BEN, () => one("select public.feature_enabled('nope') r"))).r === false
    && (await failure(() => member(ADA, () => one("select public.set_feature_enabled('nope', true)"))))?.code === '22023')
  ok('explore: while off, no progress is recorded (even for the member themselves)', (await failure(() => open(BEN, 'mark-going')))?.code === '42501')
  ok('explore: while off, the Expert award is not made', (await q("select public.award_show_tracker_expert($1, $2::jsonb) r", [BEN, '[{"key":"mark-going","revision":1}]']))[0].r === 'disabled')
  ok('explore: a member cannot change the setting', (await failure(() => member(BEN, () => one("select public.set_feature_enabled('explore', true)"))))?.code === '42501'
    && (await member(BEN, () => one("select public.feature_enabled('explore') r"))).r === false)
  ok('explore: an administrator turns it on, and it is recorded; the same value again changes nothing',
    (await member(ADA, () => one("select public.set_feature_enabled('explore', true) r"))).r.status === 'updated'
    && (await member(ADA, () => one("select public.set_feature_enabled('explore', true) r"))).r.status === 'unchanged'
    && (await q("select count(*)::int c from private.audit_changes where entity_type = 'feature_setting' and entity_label = 'Explore Show Tracker'"))[0].c === 1)

  ok('explore: a member records a guide as opened; the row is theirs', (await open(BEN, 'mark-going')).length === 1
    && (await as_(BEN, 'select user_id from public.explore_progress'))[0].user_id === BEN)
  ok('explore: another member and an administrator read nothing of it', (await as_(CAL, 'select 1 from public.explore_progress')).length === 0 && (await as_(ADA, 'select 1 from public.explore_progress')).length === 0)
  ok('explore: nobody writes a row for another member',
    !!(await failure(() => as_(CAL, 'insert into public.explore_progress (user_id, guide_key, revision) values ($1, $2, 1)', [BEN, 'recap']))))
  ok('explore: a guide key must be well formed and a revision positive',
    !!(await failure(() => open(BEN, 'Bad Key'))) && !!(await failure(() => open(BEN, 'fine-key', 0))))
  const lower = await open(BEN, 'mark-going', 1)
  ok('explore: opening again keeps the stored revision and time', lower[0].revision === 1)
  await open(BEN, 'recap', 1)
  const bumped = await open(BEN, 'recap', 2)
  ok('explore: a newer revision moves the row forward, never back', bumped[0].revision === 2 && (await open(BEN, 'recap', 1))[0].revision === 2)
  ok('explore: only the revision can be edited, not the owner or the time',
    !!(await failure(() => as_(BEN, "update public.explore_progress set explored_at = now() - interval '1 day' where guide_key = 'recap'")))
    && !!(await failure(() => as_(BEN, 'update public.explore_progress set user_id = $1', [CAL]))))
  ok('explore: a member cannot delete progress', !!(await failure(() => as_(BEN, 'delete from public.explore_progress'))))

  ok('explore: the Home entry is closed by the member alone, once',
    (await as_(BEN, 'insert into public.explore_home_dismissal (dismissed_at) values (now()) on conflict (user_id) do nothing returning user_id')).length === 1
    && (await as_(BEN, 'insert into public.explore_home_dismissal (dismissed_at) values (now()) on conflict (user_id) do nothing returning user_id')).length === 0
    && (await as_(CAL, 'select 1 from public.explore_home_dismissal')).length === 0 && (await as_(ADA, 'select 1 from public.explore_home_dismissal')).length === 0)

  // Show Tracker Expert.
  const guides = JSON.stringify([{ key: 'mark-going', revision: 1 }, { key: 'recap', revision: 2 }])
  const award = (user, list) => db.query('select public.award_show_tracker_expert($1, $2::jsonb) r', [user, list]).then((r) => r.rows[0].r)
  ok('explore: a member cannot call the award function', (await failure(() => member(BEN, () => one('select public.award_show_tracker_expert($1, $2::jsonb)', [BEN, guides]))))?.code === '42501')
  ok('explore: an empty list never awards', (await award(BEN, '[]')) === 'empty' && (await q("select count(*)::int c from public.user_badges where badge_key = 'show_tracker_expert'"))[0].c === 0)
  ok('explore: an incomplete list does not award (a guide not opened, or opened at an older revision)',
    (await award(BEN, JSON.stringify([{ key: 'mark-going', revision: 1 }, { key: 'concert-day', revision: 1 }]))) === 'incomplete'
    && (await award(BEN, JSON.stringify([{ key: 'recap', revision: 3 }]))) === 'incomplete')
  ok('explore: a complete list awards exactly once', (await award(BEN, guides)) === 'awarded' && (await award(BEN, guides)) === 'already'
    && (await q("select count(*)::int c from public.user_badges where badge_key = 'show_tracker_expert' and user_id = $1", [BEN]))[0].c === 1)
  ok('explore: the award is in the badge registry and carries its rule', (await q("select count(*)::int c from private.badge_registry() where key = 'show_tracker_expert' and status = 'active' and scope = 'lifetime'"))[0].c === 1
    && (await q("select metadata ->> 'rule' r from public.user_badges where badge_key = 'show_tracker_expert'"))[0].r === 'show_tracker_expert@1')
  ok('explore: a new or revised guide afterwards does not take the badge away',
    (await award(BEN, JSON.stringify([{ key: 'mark-going', revision: 1 }, { key: 'recap', revision: 2 }, { key: 'brand-new', revision: 1 }]))) === 'already'
    && (await q("select count(*)::int c from public.user_badges where badge_key = 'show_tracker_expert' and user_id = $1", [BEN]))[0].c === 1)
  ok('explore: a malformed list is refused', !!(await failure(() => award(CAL, '"x"'))) && !!(await failure(() => award(CAL, '[1]'))))
  ok('explore: only a member can be awarded', !!(await failure(() => award(id(0x999), guides))))

  // Administrator counts.
  for (let n = 10; n < 15; n++) {
    await db.query(`insert into auth.users (id, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data) values ($1, $2, now(), '{"provider":"email"}', '{"display_name":"Extra"}')`, [id(n), `exx${n}@example.test`])
    await member(id(n), () => one('select public.set_my_username($1)', [`extra_ex_${n}`]))
    await open(id(n), 'mark-going')
  }
  const counts = await member(ADA, () => one('select public.admin_explore_counts() r'))
  const byKey = Object.fromEntries(counts.r.guides.map((g) => [`${g.key}@${g.revision}`, g.members]))
  ok('explore: administrators read counts, a count of five or more as a number and fewer as hidden', byKey['mark-going@1'] === 6 && byKey['recap@2'] === null, JSON.stringify(byKey))
  ok('explore: the counts name no member', !JSON.stringify(counts.r).includes(BEN) && !JSON.stringify(counts.r).includes('ben_ex'))
  ok('explore: a member cannot read the counts', (await failure(() => member(BEN, () => one('select public.admin_explore_counts()'))))?.code === '42501')
  // Turning it off keeps what was recorded and stops anything new; turning it on again restores it.
  await member(ADA, () => one("select public.set_feature_enabled('explore', false)"))
  ok('explore: off again keeps the recorded progress and refuses new progress',
    (await q("select count(*)::int c from public.explore_progress where user_id = $1", [BEN]))[0].c >= 1 && !!(await failure(() => open(BEN, 'new-guide'))))
  ok('explore: off again makes no award', (await q("select public.award_show_tracker_expert($1, $2::jsonb) r", [CAL, '[{"key":"mark-going","revision":1}]']))[0].r === 'disabled')
  await member(ADA, () => one("select public.set_feature_enabled('explore', true)"))
  ok('explore: on again restores the progress', (await member(BEN, () => q('select 1 from public.explore_progress'))).length >= 1)
}
