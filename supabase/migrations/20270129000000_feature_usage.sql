-- MIG-192: how much each feature is used, for full administrators (FT-0412, DEC-1065). Data Management shows it; lib/feature-usage has the words.
--
-- public.admin_feature_usage()  administrators: finished numbers, counted when the page opens. The owner chose this way after it was measured beside kept totals.
--
-- It reads records that exist for another reason. It adds no table, no trigger, no counter, no job and no note about a member, and the answer holds no member, name,
-- identifier, title or amount of money: how many members have at least one record, how many records there are, and how many of those members have the feature now.
-- Never read here: the audit log, the last sign-in, and private.usage_marks, which protects against misuse and is no record of what somebody likes.
--
-- What counts: active members as private.account_is_active has them (not suspended, locked, leaving or joined into another account); records of shows in the recycling
-- bin do not. Periods are the last 30, 90 and 365 days. `dated` says what a record's date means:
--   created   when it was made. Only these have a course by month (UTC)
--   changed   only its last change is known, so a period tells who changed something in it
--   none      there is no date, so there are no periods and no course
-- What the records cannot tell is not in the answer. The application says so in words and never as a zero.
--
-- A later feature is one line in `figure`, one in `counted`, and its words in lib/feature-usage/figures.ts.
--
-- Compatibility: additive; the previous application does not know it. Rollback: drop the function.
begin;
set local lock_timeout = '5s';

create function public.admin_feature_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set jit = off
as $function$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only full administrators see how features are used.';
  end if;
  return (
  -- The same rule as private.account_is_active, for everybody in one pass.
  with active as materialized (
    select p.id from public.profiles p join auth.users u on u.id = p.id
     where (u.banned_until is null or u.banned_until <= statement_timestamp())
       and not exists (select 1 from private.account_suspensions s where s.user_id = p.id) and not exists (select 1 from private.account_deletions d where d.user_id = p.id)
       and (not exists (select 1 from private.account_consolidations) or not exists (select 1 from private.account_consolidations c where c.secondary_sha256 = encode(sha256(convert_to(p.id::text, 'UTF8')), 'hex')))
  ),
  bin as materialized (select s.id from public.shows s where s.recycled_at is not null),
  figure (k, feature, dated) as (values
    ('answers', null, 'changed'),
    ('attended', null, 'changed'),
    ('artists_seen', null, 'changed'),
    ('reviews', null, 'changed'),
    ('guests', null, 'changed'),
    ('tickets', null, 'created'),
    ('spending', 'spending', 'created'),
    ('merch', 'merch', 'created'),
    ('goals', 'goals', 'created'),
    ('bucket_list', 'bucket_list', 'created'),
    ('badges_earned', 'badges', 'created'),
    ('journal_cards', 'journal', 'created'),
    ('ticket_stubs', 'ticket_stubs', 'created'),
    ('dream_festivals', 'dream_festivals', 'created'),
    ('top_picks', 'top_picks', 'none'),
    ('help_me_choose', 'help_me_choose', 'none'),
    ('passport_stamps', 'passport', 'none'),
    ('recap_posters', 'recap', 'none'),
    ('set_of_the_night', 'set_of_the_night', 'created'),
    ('follows', null, 'created'),
    ('planned_sets', 'festival_mode', 'created'),
    ('arrivals', 'concert_day', 'created'),
    ('checklist', 'concert_day', 'created'),
    ('notification_choices', null, 'changed'),
    ('push_devices', null, 'created'),
    ('calendar_links', 'calendar_feed', 'created'),
    ('explore_guides', 'explore', 'created'),
    ('corrections', 'corrections', 'created'),
    ('shows_added', null, 'created')
  ),
  -- One line for each kind of record: figure, member, date, how many it stands for, and whether it still carries a name of the first version.
  counted (k, u, at, n, old) as (
    select 'answers'::text, t.user_id, t.updated_at, 1::bigint, t.name is not null from public.rsvps t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'attended', t.user_id, t.updated_at, 1, t.name is not null from public.rsvps t join public.shows w on w.id = t.show_id where t.user_id is not null and t.status = 'going' and w.date_time < now() and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'artists_seen', t.user_id, t.updated_at, 1, false from public.show_attendance_selections t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'reviews', t.user_id, t.reviewed_at, 1, false from public.attendance_reviews t where t.user_id is not null and t.status = 'confirmed' and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'guests', t.user_id, t.updated_at, 1, false from public.rsvp_guests t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'tickets', t.user_id, t.created_at, 1, false from public.show_ticket_private t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'spending', t.user_id, t.created_at, 1, t.legacy_user_name is not null from public.show_costs t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'spending', t.user_id, t.created_at, 1, false from public.festival_costs t where t.user_id is not null
    union all
    select 'merch', t.user_id, t.created_at, 1, t.legacy_user_name is not null from public.merch_items t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'goals', t.user_id, t.created_at, 1, false from public.member_goals t where t.user_id is not null
    union all
    select 'bucket_list', t.user_id, t.created_at, 1, false from public.artist_bucket_list t where t.user_id is not null
    union all
    select 'badges_earned', t.user_id, t.unlocked_at, 1, t.legacy_user_name is not null from public.user_badges t where t.user_id is not null
    union all
    select 'journal_cards', t.user_id, t.created_at, 1, false from public.journal_cards t where t.user_id is not null
    union all
    select 'ticket_stubs', t.user_id, t.created_at, 1, false from public.studio_creations t where t.user_id is not null and t.kind = 'stub'
    union all
    select 'dream_festivals', t.user_id, t.created_at, 1, false from public.studio_creations t where t.user_id is not null and t.kind = 'festival'
    union all
    select 'top_picks', t.user_id, null, (select coalesce(sum(jsonb_array_length(e.value)), 0) from pg_catalog.jsonb_each(t.hall_of_fame) e), false from public.member_preferences t where t.user_id is not null
    union all
    select 'help_me_choose', t.user_id, null, (select count(*) from pg_catalog.jsonb_object_keys(t.showdown)), false from public.member_preferences t where t.user_id is not null
    union all
    select 'passport_stamps', t.user_id, null, coalesce(cardinality(t.passport_stamped), 0), false from public.member_preferences t where t.user_id is not null
    union all
    select 'recap_posters', t.user_id, null, (select count(*) from pg_catalog.jsonb_object_keys(t.recap_posters)), false from public.member_preferences t where t.user_id is not null
    union all
    select 'set_of_the_night', t.user_id, t.chosen_at, 1, false from public.sets_of_the_night t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'follows', t.user_id, t.added_at, 1, t.legacy_user_name is not null from public.user_artists t where t.user_id is not null
    union all
    select 'planned_sets', t.user_id, t.created_at, 1, false from public.companion_set_picks t where t.user_id is not null
    union all
    select 'arrivals', t.user_id, t.arrived_at, 1, false from public.companion_arrivals t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'checklist', t.user_id, t.created_at, 1, false from public.companion_checklist_items t where t.user_id is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
    union all
    select 'notification_choices', t.user_id, t.updated_at, 1, false from public.notification_preferences t where t.user_id is not null
    union all
    select 'push_devices', t.user_id, t.created_at, 1, false from public.push_subscriptions t where t.user_id is not null
    union all
    select 'calendar_links', t.user_id, t.created_at, 1, false from private.calendar_feed_credentials t where t.user_id is not null
    union all
    select 'explore_guides', t.user_id, t.explored_at, 1, false from public.explore_progress t where t.user_id is not null
    union all
    select 'corrections', t.requester, t.created_at, 1, false from private.correction_requests t where t.requester is not null
    union all
    select 'shows_added', t.created_by, t.registered_at, 1, false from private.show_creators t where t.created_by is not null and (t.show_id is null or t.show_id not in (select b.id from bin b))
  ),
  -- Who has a feature: also what it belongs to has to be there. Only selected members have to be looked up.
  given as materialized (
    select f.feature, f.part_of, f.audience as own, coalesce(p.audience, 'everyone') as whole,
           case when f.audience = 'nobody' or p.audience = 'nobody' then 'nobody' when f.audience = 'selected' or p.audience = 'selected' then 'selected' else 'everyone' end as audience
      from private.feature_settings f left join private.feature_settings p on p.feature = f.part_of
  ),
  holder as materialized (
    select g.feature, a.id as u from given g cross join active a
     where g.audience = 'selected'
       and (g.own = 'everyone' or exists (select 1 from private.feature_access x where x.feature = g.feature and x.user_id = a.id))
       and (g.whole = 'everyone' or exists (select 1 from private.feature_access x where x.feature = g.part_of and x.user_id = a.id))
  ),
  each_month as materialized (
    select c.k, c.u, date_trunc('month', c.at at time zone 'UTC')::date as m, sum(c.n) as n, sum(c.n) filter (where c.old) as old,
           sum(c.n) filter (where c.at >= now() - interval '30 days') as n30, sum(c.n) filter (where c.at >= now() - interval '90 days') as n90,
           sum(c.n) filter (where c.at >= now() - interval '365 days') as n365
      from counted c join active a on a.id = c.u where c.n > 0 group by 1, 2, 3
  ),
  each_member as (
    select e.k, e.u, sum(e.n) as n, sum(e.old) as old, sum(e.n30) as n30, sum(e.n90) as n90, sum(e.n365) as n365,
           g.audience is null or g.audience = 'everyone' or (g.audience = 'selected' and exists (select 1 from holder h where h.feature = g.feature and h.u = e.u)) as has
      from each_month e join figure f on f.k = e.k left join given g on g.feature = f.feature group by e.k, e.u, g.feature, g.audience
  ),
  -- For each period: members with a record, records, and how many of those members have the feature now.
  used as (
    select k, sum(old) as old, jsonb_build_array(count(*), sum(n), count(*) filter (where has)) as ever,
           jsonb_build_array(count(n30), coalesce(sum(n30), 0), count(n30) filter (where has)) as d30,
           jsonb_build_array(count(n90), coalesce(sum(n90), 0), count(n90) filter (where has)) as d90,
           jsonb_build_array(count(n365), coalesce(sum(n365), 0), count(n365) filter (where has)) as d365
      from each_member group by k
  ),
  course as (select k, jsonb_object_agg(to_char(m, 'YYYY-MM'), n) as months from (select k, m, sum(n) as n from each_month where m is not null group by k, m) x group by k)
  select jsonb_build_object(
    'counted_at', now(),
    'members', (select count(*) from active),
    'features', (select jsonb_object_agg(g.feature, jsonb_build_object('audience', g.audience, 'have',
        case g.audience when 'everyone' then (select count(*) from active) when 'selected' then (select count(*) from holder h where h.feature = g.feature) else 0 end)) from given g),
    'hidden', (select coalesce(jsonb_object_agg(h.feature, h.n), '{}') from (
        select e.key as feature, count(*) as n from active a join public.member_preferences p on p.user_id = a.id cross join lateral jsonb_each(p.feature_visibility) e where e.value = 'false' group by 1) h),
    'figures', (select jsonb_object_agg(f.k, jsonb_build_object('dated', f.dated, 'all', coalesce(u.ever, '[0, 0, 0]'), 'old', coalesce(u.old, 0))
        || case when f.dated = 'none' then '{}' else jsonb_build_object('30', coalesce(u.d30, '[0, 0, 0]'), '90', coalesce(u.d90, '[0, 0, 0]'), '365', coalesce(u.d365, '[0, 0, 0]')) end
        || case when f.dated = 'created' then jsonb_build_object('months', coalesce(c.months, '{}')) else '{}' end)
      from figure f left join used u on u.k = f.k left join course c on c.k = f.k))
  );
end;
$function$;
comment on function public.admin_feature_usage() is
  'Full administrators: how many members use each feature and how many records there are, counted now from records that exist. Finished numbers; no member, name, identifier or amount.';
revoke all on function public.admin_feature_usage() from public, anon, authenticated, service_role;
grant execute on function public.admin_feature_usage() to authenticated;

-- Carriage-return guard (DR-144). Every incremental migration ends with this block, unchanged, just before its `commit;`.
-- It refuses the whole migration if a function this transaction created or replaced holds a carriage return: from a file
-- saved with CRLF endings, or from a paste into the SQL editor (how MIG-061 reached V2 Prod, DR-336). Functions written
-- by earlier transactions are not looked at.
do $guard$
declare
  v_functions text;
begin
  select string_agg(p.oid::regprocedure::text, ', ' order by p.oid::regprocedure::text) into v_functions
    from pg_catalog.pg_proc p
   where p.xmin = pg_catalog.pg_current_xact_id()::xid
     and position(pg_catalog.chr(13) in p.prosrc) > 0;
  if v_functions is not null then
    raise exception 'carriage returns in function bodies, nothing was applied: %', v_functions;
  end if;
end;
$guard$;

commit;
