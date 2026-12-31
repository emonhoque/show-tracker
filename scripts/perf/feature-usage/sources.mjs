// What Feature Usage can count from records that exist: one entry for each figure, and nowhere else. Every option of the benchmark is made from this list.
//
//   key       the figure
//   feature   its switch in private.feature_settings, where it has one: who may use it
//   hides     its name in member_preferences.feature_visibility, where members can hide it
//   parts     the tables: `user` and `at` are columns, `show` a column whose show may be in the recycling bin, `where` which rows count,
//             `amount` how many records one row holds (1 without it), `raw` and `count` the same for the independent count in JavaScript
//   dated     created: when the record was made. changed: only the last change is known. none: no date at all
//   moves     true when time alone changes the figure (a coming show becomes a past one): no trigger can keep such a total
const table = (name, at, more = {}) => ({ table: name, user: 'user_id', at, ...more })
const preference = (column, amount, raw, count) => ({ table: 'public.member_preferences', user: 'user_id', at: null, amount, raw: raw ?? column, count })
const keys = (column) => `(select count(*) from pg_catalog.jsonb_object_keys(${column}))`

export const SOURCES = [
  { key: 'answers', dated: 'changed', parts: [table('public.rsvps', 'updated_at', { show: 'show_id' })] },
  { key: 'attended', dated: 'changed', moves: true, parts: [table('public.rsvps', 'updated_at', { show: 'show_id', where: "status = 'going'", past: true })] },
  { key: 'artists_seen', dated: 'changed', parts: [table('public.show_attendance_selections', 'updated_at', { show: 'show_id' })] },
  { key: 'reviews', dated: 'changed', parts: [table('public.attendance_reviews', 'reviewed_at', { show: 'show_id', where: "status = 'confirmed'" })] },
  { key: 'guests', dated: 'changed', parts: [table('public.rsvp_guests', 'updated_at', { show: 'show_id' })] },
  { key: 'tickets', dated: 'created', parts: [table('public.show_ticket_private', 'created_at', { show: 'show_id' })] },
  { key: 'spending', feature: 'spending', hides: 'spending', dated: 'created', parts: [table('public.show_costs', 'created_at', { show: 'show_id' }), table('public.festival_costs', 'created_at')] },
  { key: 'merch', feature: 'merch', hides: 'merch', dated: 'created', parts: [table('public.merch_items', 'created_at', { show: 'show_id' })] },
  { key: 'goals', feature: 'goals', hides: 'goals', dated: 'created', parts: [table('public.member_goals', 'created_at')] },
  { key: 'bucket_list', feature: 'bucket_list', hides: 'bucket_list', dated: 'created', parts: [table('public.artist_bucket_list', 'created_at')] },
  { key: 'badges_earned', feature: 'badges', dated: 'created', parts: [table('public.user_badges', 'unlocked_at')] },
  { key: 'journal_cards', feature: 'journal', hides: 'journal', dated: 'created', parts: [table('public.journal_cards', 'created_at')] },
  { key: 'ticket_stubs', feature: 'ticket_stubs', hides: 'studio', dated: 'created', parts: [table('public.studio_creations', 'created_at', { where: "kind = 'stub'" })] },
  { key: 'dream_festivals', feature: 'dream_festivals', hides: 'studio', dated: 'created', parts: [table('public.studio_creations', 'created_at', { where: "kind = 'festival'" })] },
  { key: 'top_picks', feature: 'top_picks', dated: 'none', parts: [preference('hall_of_fame', '(select coalesce(sum(jsonb_array_length(e.value)), 0) from pg_catalog.jsonb_each(hall_of_fame) e)', 'hall_of_fame', (v) => Object.values(v).flat().length)] },
  { key: 'help_me_choose', feature: 'help_me_choose', dated: 'none', parts: [preference('showdown', keys('showdown'), 'showdown', (v) => Object.keys(v).length)] },
  { key: 'passport_stamps', feature: 'passport', dated: 'none', parts: [preference('passport_stamped', 'coalesce(cardinality(passport_stamped), 0)', 'to_jsonb(passport_stamped)', (v) => v?.length ?? 0)] },
  { key: 'recap_posters', feature: 'recap', dated: 'none', parts: [preference('recap_posters', keys('recap_posters'), 'recap_posters', (v) => Object.keys(v).length)] },
  { key: 'set_of_the_night', feature: 'set_of_the_night', dated: 'created', parts: [table('public.sets_of_the_night', 'chosen_at', { show: 'show_id' })] },
  { key: 'follows', dated: 'created', parts: [table('public.user_artists', 'added_at')] },
  { key: 'planned_sets', feature: 'festival_mode', dated: 'created', parts: [table('public.companion_set_picks', 'created_at')] },
  { key: 'arrivals', feature: 'concert_day', dated: 'created', parts: [table('public.companion_arrivals', 'arrived_at', { show: 'show_id' })] },
  { key: 'checklist', feature: 'concert_day', dated: 'created', parts: [table('public.companion_checklist_items', 'created_at', { show: 'show_id' })] },
  { key: 'notification_choices', dated: 'changed', parts: [table('public.notification_preferences', 'updated_at')] },
  { key: 'push_devices', dated: 'created', parts: [table('public.push_subscriptions', 'created_at')] },
  { key: 'calendar_links', feature: 'calendar_feed', dated: 'created', parts: [table('private.calendar_feed_credentials', 'created_at')] },
  { key: 'explore_guides', feature: 'explore', dated: 'created', parts: [table('public.explore_progress', 'explored_at')] },
  { key: 'corrections', feature: 'corrections', dated: 'created', parts: [{ table: 'private.correction_requests', user: 'requester', at: 'created_at' }] },
  { key: 'shows_added', dated: 'created', parts: [{ table: 'private.show_creators', user: 'created_by', at: 'registered_at', show: 'show_id' }] },
]
/** What a trigger can keep up to date. */
export const KEPT = SOURCES.filter((source) => !source.moves)
/** List B of the plan: finished actions that leave no record. Only the hybrid counts them, as made-up figures. */
export const ACTIONS = ['replay_finished', 'profile_card_made', 'recap_card_made', 'choice_round_finished', 'search_used', 'offline_opened', 'music_opened', 'picture_shared']

const month = (at) => `date_trunc('month', ${at} at time zone 'UTC')::date`

/** The rows of a figure as (u, at, n), for one member when `member` is given. */
export const rowsOf = (source, { member, bin = 'select s.id from public.shows s where s.recycled_at is not null' } = {}) => source.parts.map((part) =>
  `select t.${part.user} as u, ${part.at ? `t.${part.at}` : 'null::timestamptz'} as at, ${part.amount ?? 1}::bigint as n from ${part.table} t${part.past ? ' join public.shows w on w.id = t.show_id and w.date_time < now()' : ''} where ${[
    member ? `t.${part.user} = ${member}` : `t.${part.user} is not null`,
    part.where && `t.${part.where}`,
    // For all members the few shows in the bin are read once; for one member each show is looked up, because no index leads to the bin.
    part.show && (member ? `not exists (select 1 from public.shows s where s.id = t.${part.show} and s.recycled_at is not null)` : `(t.${part.show} is null or t.${part.show} not in (${bin}))`),
  ].filter(Boolean).join(' and ')}`).join(' union all ')

/** Active members, as private.account_is_active answers for one, in one pass. */
export const ACTIVE = `select p.id from public.profiles p join auth.users u on u.id = p.id
   where (u.banned_until is null or u.banned_until <= statement_timestamp())
     and not exists (select 1 from private.account_suspensions s where s.user_id = p.id) and not exists (select 1 from private.account_deletions d where d.user_id = p.id)
     and (not exists (select 1 from private.account_consolidations) or not exists (select 1 from private.account_consolidations c where c.secondary_sha256 = encode(sha256(convert_to(p.id::text, 'UTF8')), 'hex')))`

const guard = "if not (select private.is_admin()) then raise exception using errcode = '42501', message = 'Only full administrators see how features are used.'; end if;"
/** Compiling these statements to machine code (JIT) costs PostgreSQL more than running them: 0.2 to 0.4 s with 1,000 members. So every reader turns it off. */
const reader = (name, declare, body, volatility = 'stable') => `create or replace function bench.${name} returns jsonb language plpgsql ${volatility} security definer set search_path = '' set jit = off as $f$
${declare ? `declare ${declare}\n` : ''}begin
  ${guard}
  ${body}
end; $f$;
grant execute on function bench.${name} to authenticated;`

/** Who could use a feature, and who has hidden it. Every option needs this fresh, because a switch or a hidden feature is no record of use. */
const AUDIENCE = `create or replace function bench.audience() returns jsonb language sql stable security definer set search_path = '' as $f$
  with active as materialized (select a.id, coalesce(m.feature_visibility, '{}') as hides from (${ACTIVE}) a left join public.member_preferences m on m.user_id = a.id),
  -- Whether a feature, and what it is part of, is for everyone, for selected members or for nobody. Only selected members have to be looked up.
  given as (select f.feature, f.audience, case when f.audience = 'everyone' and coalesce(p.audience, 'everyone') = 'everyone' then (select count(*) from active)
       when f.audience = 'nobody' or p.audience = 'nobody' then 0
       else (select count(*) from active a where (f.audience = 'everyone' or exists (select 1 from private.feature_access x where x.feature = f.feature and x.user_id = a.id))
                                              and (coalesce(p.audience, 'everyone') = 'everyone' or exists (select 1 from private.feature_access x where x.feature = p.feature and x.user_id = a.id))) end as may
     from private.feature_settings f left join private.feature_settings p on p.feature = f.part_of)
  select jsonb_build_object('members', (select count(*) from active),
    'hidden', (select coalesce(jsonb_object_agg(h.feature, h.n), '{}') from (select e.key as feature, count(*) as n from active a cross join lateral pg_catalog.jsonb_each(a.hides) e where e.value = 'false' group by 1) h),
    'features', (select jsonb_object_agg(g.feature, jsonb_build_object('audience', g.audience, 'may', g.may)) from given g));
$f$;`

/** Option 1: everything is counted when the page opens, in one pass over each table. The periods come with it, so filtering asks nothing again. */
const ON_DEMAND = `create or replace function bench.count_now() returns jsonb language sql stable security definer set search_path = '' as $f$
  with active as materialized (${ACTIVE}), bin as materialized (select s.id from public.shows s where s.recycled_at is not null),
  counted as (
${SOURCES.map((source) => `    select '${source.key}'::text as k, r.u, ${source.dated === 'none' ? 'null::date' : month('r.at')} as m, sum(r.n)::bigint as n, max(r.at) as latest,
      ${[30, 90, 365].map((days) => `coalesce(sum(r.n) filter (where r.at >= now() - interval '${days} days'), 0)::bigint as n${days}`).join(', ')} from (${rowsOf(source, { bin: 'select b.id from bin b' })}) r where r.n > 0 group by r.u, 3`).join('\n    union all\n')}
  ), theirs as materialized (select c.* from counted c join active a on a.id = c.u),
  each_member as (select k, u, sum(n) as n, sum(n30) as n30, sum(n90) as n90, sum(n365) as n365 from theirs group by k, u),
  figures as (select k, count(*) as members, sum(n) as records, count(*) filter (where n30 > 0) as m30, sum(n30) as r30, count(*) filter (where n90 > 0) as m90, sum(n90) as r90, count(*) filter (where n365 > 0) as m365, sum(n365) as r365 from each_member group by k),
  course as (select k, jsonb_object_agg(to_char(m, 'YYYY-MM'), n) as months from (select k, m, sum(n) as n from theirs where m is not null group by k, m) x group by k)
  select jsonb_object_agg(s.k, jsonb_build_object('members', coalesce(f.members, 0), 'records', coalesce(f.records, 0), 'months', coalesce(c.months, '{}'),
      'recent', case when s.dated then jsonb_build_object('30', jsonb_build_array(coalesce(f.m30, 0), coalesce(f.r30, 0)), '90', jsonb_build_array(coalesce(f.m90, 0), coalesce(f.r90, 0)), '365', jsonb_build_array(coalesce(f.m365, 0), coalesce(f.r365, 0))) end))
    from (values ${SOURCES.map(({ key, dated }) => `('${key}', ${dated !== 'none'})`).join(', ')}) s(k, dated) left join figures f on f.k = s.k left join course c on c.k = s.k;
$f$;
${reader('open_now()', '', "return jsonb_build_object('at', now(), 'audience', bench.audience(), 'figures', bench.count_now());")}`

/** Option 2: the same answer, kept in one row for as long as asked. One administrator counts; others who come meanwhile get the last answer. */
const CACHED = `create table bench.snapshot (id boolean primary key default true check (id), taken_at timestamptz not null, answer jsonb not null);
${reader('open_cached(p_keep interval)', 'v bench.snapshot;', `select * into v from bench.snapshot;
  if v.taken_at > now() - p_keep then return v.answer; end if;
  if not pg_try_advisory_xact_lock(41204120) then
    if v.answer is not null then return v.answer; end if;
    perform pg_advisory_xact_lock(41204120);
    select * into v from bench.snapshot;
    if v.taken_at > now() - p_keep then return v.answer; end if;
  end if;
  v.answer := bench.open_now();
  insert into bench.snapshot (taken_at, answer) values (now(), v.answer) on conflict (id) do update set taken_at = excluded.taken_at, answer = excluded.answer;
  return v.answer;`, 'volatile')}`

const ALL = "'-infinity'::date"

/**
 * Option 3: totals kept with every change, in the three forms that are possible.
 *   totals   one row for each figure and month, changed in the member's own transaction (the plain form)
 *   split    the changes are only added as small rows and summed when read, so that members do not wait for each other
 *   members  a number for each member and figure: the plan's helper table. IT IS A SMALL USE PROFILE OF EVERY MEMBER, which DEC-1065 rules out.
 *            It is here on made-up members only, to show what it would cost and save; it is not a candidate.
 * totals and split hold no member. Whether a record is a member's first or last is looked up in the records themselves, under a lock for that member,
 * because two saves at the same moment would otherwise both be the first.
 */
const INCREMENTAL = `create table bench.totals (k text not null, m date not null, members bigint not null default 0, records bigint not null default 0, primary key (k, m));
create table bench.changes (k text not null, m date not null, members integer not null, records integer not null);
create table bench.member_counts (u uuid not null, k text not null, n bigint not null, primary key (u, k));
create function bench.add_total(p_split boolean, p_key text, p_month date, p_members numeric, p_records numeric) returns void language plpgsql set search_path = '' as $f$
begin
  if p_split then insert into bench.changes values (p_key, p_month, p_members, p_records);
  else insert into bench.totals as t values (p_key, p_month, p_members, p_records) on conflict (k, m) do update set members = t.members + excluded.members, records = t.records + excluded.records; end if;
end; $f$;
${KEPT.map((source) => `create function bench.rows_${source.key}(p_user uuid) returns table (at timestamptz, n bigint) language sql stable set search_path = '' as $f$ select r.at, r.n from (${rowsOf(source, { member: 'p_user' })}) r where r.n > 0 $f$;`).join('\n')}
${KEPT.flatMap((source) => source.parts.map((part, index) => {
  const name = `${source.key}_${index}`
  const changed = (from, sign) => `select t.${part.user} as u, ${part.at ? month(`t.${part.at}`) : 'null::date'} as m, ${sign}(${part.amount ?? 1})::bigint as n from ${from} t where t.${part.user} is not null${part.where ? ` and t.${part.where}` : ''}`
  const events = [['insert', changed('added', '')], ['delete', changed('removed', '-')], ['update', `${changed('added', '')} union all ${changed('removed', '-')}`]]
  // The existence of other records is asked with a limit, so that a long history costs no more than a short one.
  const left = `(select count(*) from (select 1 from bench.rows_${source.key}(r.u) limit greatest(r.rows_changed, 0) + 1) x)`
  return events.map(([op, rows]) => {
    const referencing = `referencing ${[op !== 'delete' && 'new table as added', op !== 'insert' && 'old table as removed'].filter(Boolean).join(' ')}`
    const total = (split) => `create function bench.${split ? 'split' : 'totals'}_${name}_${op}() returns trigger language plpgsql security definer set search_path = '' as $f$
declare r record; v_left bigint; v_members integer; x record;
begin
  for r in select d.u, sum(d.n) as n, sum(sign(d.n))::integer as rows_changed from (${rows}) d where d.n <> 0 group by d.u order by d.u loop
    perform pg_advisory_xact_lock(hashtextextended('bench.usage', 0) # hashtextextended(r.u::text, 0));
    continue when not private.account_is_active(r.u) or current_setting('bench.gone', true) = r.u::text;
    v_left := ${left};
    v_members := case when r.rows_changed > 0 and v_left <= r.rows_changed then 1 when r.rows_changed < 0 and v_left = 0 then -1 else 0 end;
    if v_members <> 0 or r.n <> 0 then perform bench.add_total(${split}, '${source.key}', ${ALL}, v_members, r.n); end if;
    ${source.dated === 'none' ? '' : `for x in select d.m, sum(d.n) as n from (${rows}) d where d.u = r.u group by d.m having sum(d.n) <> 0 order by d.m loop perform bench.add_total(${split}, '${source.key}', x.m, 0, x.n); end loop;`}
  end loop;
  return null;
end; $f$;
create trigger bench_${split ? 'split' : 'totals'}_${name}_${op} after ${op} on ${part.table} ${referencing} for each statement execute function bench.${split ? 'split' : 'totals'}_${name}_${op}();
alter table ${part.table} disable trigger bench_${split ? 'split' : 'totals'}_${name}_${op};`
    return `${total(false)}
${total(true)}
create function bench.members_${name}_${op}() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  insert into bench.member_counts as c select d.u, '${source.key}', sum(d.n) from (${rows}) d group by d.u having sum(d.n) <> 0 order by d.u on conflict (u, k) do update set n = c.n + excluded.n;
  return null;
end; $f$;
create trigger bench_members_${name}_${op} after ${op} on ${part.table} ${referencing} for each statement execute function bench.members_${name}_${op}();
alter table ${part.table} disable trigger bench_members_${name}_${op};`
  }).join('\n')
})).join('\n')}

-- A member who is suspended, is leaving, or comes back takes all their figures along. A lock that ends by itself (banned_until) has no moment a trigger could see.
create function bench.move_member(p_split boolean, p_user uuid, p_sign integer) returns void language plpgsql set search_path = '' as $f$
declare x record;
begin
  for x in ${KEPT.map((source) => `select '${source.key}'::text as k, ${ALL} as m, 1 as members, sum(r.n) as records from bench.rows_${source.key}(p_user) r having count(*) > 0${source.dated === 'none' ? '' : `
    union all select '${source.key}', ${month('r.at')}, 0, sum(r.n) from bench.rows_${source.key}(p_user) r group by 2`}`).join('\n    union all ')} order by 1, 2 loop
    perform bench.add_total(p_split, x.k, x.m, p_sign * x.members, p_sign * x.records);
  end loop;
end; $f$;
create function bench.member_state() returns trigger language plpgsql security definer set search_path = '' as $f$
declare v_user uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
begin
  perform pg_advisory_xact_lock(hashtextextended('bench.usage', 0) # hashtextextended(v_user::text, 0));
  -- Only a member who was counted until now goes, and only one who counts from now on comes.
  if tg_op = 'INSERT' and (select count(*) from (select 1 from private.account_suspensions s where s.user_id = v_user union all select 1 from private.account_deletions d where d.user_id = v_user) r) > 1 then return null; end if;
  if tg_op = 'DELETE' and (not private.account_is_active(v_user) or current_setting('bench.gone', true) = v_user::text) then return null; end if;
  if exists (select 1 from auth.users u where u.id = v_user and u.banned_until > now()) then return null; end if;
  perform bench.move_member(tg_argv[0]::boolean, v_user, case when tg_op = 'INSERT' then -1 else 1 end);
  return null;
end; $f$;
-- The same when somebody locks or unlocks the account itself, in the table of Supabase Auth.
create function bench.member_lock() returns trigger language plpgsql security definer set search_path = '' as $f$
declare v_before boolean := coalesce(old.banned_until > now(), false); v_after boolean := coalesce(new.banned_until > now(), false);
begin
  if v_before = v_after or exists (select 1 from private.account_suspensions s where s.user_id = new.id) or exists (select 1 from private.account_deletions d where d.user_id = new.id) then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('bench.usage', 0) # hashtextextended(new.id::text, 0));
  perform bench.move_member(tg_argv[0]::boolean, new.id, case when v_after then -1 else 1 end);
  return null;
end; $f$;
-- When an account is deleted, the tables that go with it are emptied first and their triggers run last: by then nothing says any more that a leaving
-- member had stopped counting. So it is noted before.
create function bench.member_gone() returns trigger language plpgsql security definer set search_path = '' as $f$
begin
  if not private.account_is_active(old.id) then perform set_config('bench.gone', old.id::text, true); end if;
  return old;
end; $f$;
${['totals', 'split'].map((form) => `create trigger bench_${form}_lock after update of banned_until on auth.users for each row execute function bench.member_lock(${form === 'split'});
create trigger bench_${form}_gone before delete on auth.users for each row execute function bench.member_gone();
alter table auth.users disable trigger bench_${form}_lock; alter table auth.users disable trigger bench_${form}_gone;`).join('\n')}
${['totals', 'split'].flatMap((form) => ['account_suspensions', 'account_deletions'].map((name) => `create trigger bench_${form}_state after insert or delete on private.${name} for each row execute function bench.member_state(${form === 'split'});
alter table private.${name} disable trigger bench_${form}_state;`)).join('\n')}

-- Which forms are on: the triggers of the others rest.
create function bench.use(variadic p_forms text[]) returns void language plpgsql set search_path = '' as $f$
declare t record;
begin
  for t in select g.tgrelid::regclass as rel, g.tgname as name, split_part(g.tgname, '_', 2) = any (p_forms) as wanted from pg_catalog.pg_trigger g
            where g.tgname like 'bench\\_%' and (g.tgenabled <> 'D') <> (split_part(g.tgname, '_', 2) = any (p_forms)) loop
    execute format('alter table %s %s trigger %I', t.rel, case when t.wanted then 'enable' else 'disable' end, t.name);
  end loop;
end; $f$;
-- Writes the kept totals anew from the records: the start, and the repair after a restore or a drift.
create function bench.rebuild() returns void language plpgsql set search_path = '' as $f$
declare v jsonb := bench.count_now();
begin
  truncate bench.totals, bench.changes, bench.member_counts;
  insert into bench.totals select f.key, ${ALL}, (f.value ->> 'members')::bigint, (f.value ->> 'records')::bigint from jsonb_each(v) f where f.key <> all (array[${SOURCES.filter((s) => s.moves).map((s) => `'${s.key}'`).join(', ')}]);
  insert into bench.totals select f.key, (m.key || '-01')::date, 0, m.value::text::bigint from jsonb_each(v) f cross join lateral jsonb_each(f.value -> 'months') m where f.key <> all (array[${SOURCES.filter((s) => s.moves).map((s) => `'${s.key}'`).join(', ')}]);
  insert into bench.changes select k, m, members, records from bench.totals;
  insert into bench.member_counts ${KEPT.map((source) => `select r.u, '${source.key}', sum(r.n) from (${rowsOf(source)}) r where r.n > 0 group by 1`).join(' union all ')};
end; $f$;
create function bench.fold() returns void language sql set search_path = '' as $f$
  with gone as (delete from bench.changes returning *) insert into bench.changes select k, m, sum(members), sum(records) from gone group by k, m having sum(members) <> 0 or sum(records) <> 0;
$f$;
${['totals', 'split'].map((form) => reader(`open_${form}()`, '', `return jsonb_build_object('at', now(), 'audience', bench.audience(), 'figures', (select jsonb_object_agg(s.k, jsonb_build_object('members', coalesce(a.members, 0), 'records', coalesce(a.records, 0), 'months', coalesce(c.months, '{}')))
    from unnest(array[${KEPT.map(({ key }) => `'${key}'`).join(', ')}]) s(k)
    left join (select t.k, sum(t.members) as members, sum(t.records) as records from bench.${form === 'split' ? 'changes' : 'totals'} t where t.m = ${ALL} group by t.k) a on a.k = s.k
    left join (select t.k, jsonb_object_agg(to_char(t.m, 'YYYY-MM'), t.records) as months from (select t.k, t.m, sum(t.records) as records from bench.${form === 'split' ? 'changes' : 'totals'} t where t.m > ${ALL} group by t.k, t.m having sum(t.records) <> 0) t group by t.k) c on c.k = s.k));`)).join('\n')}
${reader('open_members()', '', `return jsonb_build_object('at', now(), 'audience', bench.audience(), 'figures', (with active as materialized (${ACTIVE})
    select jsonb_object_agg(s.k, jsonb_build_object('members', coalesce(a.members, 0), 'records', coalesce(a.records, 0))) from unnest(array[${KEPT.map(({ key }) => `'${key}'`).join(', ')}]) s(k)
    left join (select c.k, count(*) as members, sum(c.n) as records from bench.member_counts c join active on active.id = c.u where c.n > 0 group by c.k) a on a.k = s.k));`)}`

/**
 * The hybrid of the plan: list A is counted when the page opens; one small table without a member holds what records cannot tell, which is a number for each
 * day and finished action (list B) and, once a week, the figures of list A, so that their course survives records that members delete.
 */
const HYBRID = `create table bench.usage_daily (day date not null, k text not null, figure text not null, n bigint not null, primary key (k, figure, day));
create table bench.usage_actions (k text primary key);
insert into bench.usage_actions values ${ACTIONS.map((key) => `('${key}')`).join(', ')};
create function bench.note_action(p_key text) returns void language plpgsql security definer set search_path = '' as $f$
begin
  if not (select private.is_member()) then raise exception using errcode = '42501', message = 'Members only.'; end if;
  insert into bench.usage_daily as d select (now() at time zone 'UTC')::date, a.k, 'actions', 1 from bench.usage_actions a where a.k = p_key on conflict (k, figure, day) do update set n = d.n + 1;
  if not found then raise exception using errcode = '22023', message = 'Unknown action.'; end if;
end; $f$;
grant execute on function bench.note_action(text) to authenticated;
create function bench.keep_week() returns void language sql set search_path = '' as $f$
  insert into bench.usage_daily select date_trunc('week', now() at time zone 'UTC')::date, f.key, x.figure, (f.value ->> x.figure)::bigint from jsonb_each(bench.count_now()) f cross join (values ('members'), ('records')) x(figure)
  on conflict (k, figure, day) do update set n = excluded.n;
$f$;
${reader('open_hybrid()', '', `return jsonb_build_object('at', now(), 'audience', bench.audience(), 'figures', bench.count_now(),
    'course', (select jsonb_object_agg(x.k, x.figures) from (select w.k, jsonb_object_agg(w.figure, w.weeks) as figures from (
      select d.k, d.figure, jsonb_object_agg(d.week, d.n) as weeks from (select k, figure, date_trunc('week', day)::date as week, sum(n) as n from bench.usage_daily where day > current_date - 365 group by 1, 2, 3) d group by d.k, d.figure) w group by w.k) x));`)}`

export const SCHEMA = [AUDIENCE, ON_DEMAND, CACHED, INCREMENTAL, HYBRID, 'grant usage on schema bench to authenticated;'].join('\n\n')
