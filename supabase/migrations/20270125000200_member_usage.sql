-- MIG-182 (V2.3.9): how much one member adds in an hour and in a day, observed only.
--
-- What it counts: pictures uploaded for posters and merchandise (60 an hour, 200 a day); new shows, venues and groups together (100 a day); new
-- artists (300 a day, apart because one festival can bring 200). "A day" is the last 24 hours. Administrators are not counted, nor is work with no
-- signed-in member behind it (jobs, restores, the owner's own imports).
--
-- OBSERVATION ONLY: every limit starts on `watch`. It notes what would have been over and refuses nothing, and an error while counting never stops
-- the save it counts. Nothing in this file or in the application ever turns a limit on. The table itself accepts `on` only together with the day the owner
-- approved it, after 14 consecutive verified production days (private.usage_verified_days) and once the application says that it refuses an upload it
-- cannot count. Any change of a mode or a number begins a new observation.
--
-- WHEN COUNTING FAILS it is tried once more in the same transaction. If that fails too, an observing limit lets the save through and marks the day as
-- unhealthy; a limit that is on refuses for the moment (PT503). A second try can never count twice: what the first one wrote is gone with it, and an
-- upload carries a number of its own, so a request repeated because its answer was lost finds its first count.
--
-- private.usage_limits  the policy, one row.
-- private.usage_marks   a time and a number for each member's uploads and new records of the last 24 hours. Goes with the account.
-- private.usage_notes   what the observation is for: how high the use of a day was and how often it was over, with no member in it. Kept at least 60 days.
-- private.usage_health  one row for each day (UTC): whether the counting was tried and worked. Nothing about members or what they did.
-- public.begin_upload(uuid) the upload routes ask it before they store a picture: 0, or the seconds to wait. The number names the request, never a member.
-- public.check_usage_counting(boolean, boolean) the scheduled job tries every counter, on days without any use too, and undoes all of it.
-- public.note_uncounted_upload() the application reports an upload that it could not have counted. Both for the service role alone.
-- No role can read or write the four tables.
--
-- The member is the session's own, or, for a write of the server on a member's behalf, the one the audit log names (private.audit_actor, which takes
-- that name from the service role alone).
--
-- Compatibility: additive; the previous application does not call the new functions and its saves are counted without a difference it can see. Days count
-- only once the application with the check runs in production.
-- Rollback: drop the four triggers on the shared records, the functions of this file and the four tables.
begin;
set local lock_timeout = '5s';

create table private.usage_limits (
  id boolean not null default true,
  upload_hour integer not null default 60,
  upload_day integer not null default 200,
  records_day integer not null default 100,
  artists_day integer not null default 300,
  upload_mode text not null default 'watch',
  records_mode text not null default 'watch',
  artists_mode text not null default 'watch',
  since timestamp with time zone not null default now(),
  approved date,
  constraint usage_limits_pkey primary key (id),
  constraint usage_limits_single_row_check check (id),
  constraint usage_limits_most_check check (upload_hour > 0 and upload_day > 0 and records_day > 0 and artists_day > 0),
  constraint usage_limits_mode_check check (upload_mode in ('off', 'watch', 'on') and records_mode in ('off', 'watch', 'on') and artists_mode in ('off', 'watch', 'on')),
  constraint usage_limits_approved_check check (approved is not null or (upload_mode <> 'on' and records_mode <> 'on' and artists_mode <> 'on'))
);
comment on table private.usage_limits is
  'What one member may add, in one row. watch: note what would have been over, refuse nothing. on: refuse, only with the day the owner approved it. since: when the modes were last set.';
insert into private.usage_limits default values;

create table private.usage_marks (
  user_id uuid not null,
  kind text not null,
  made_at timestamp with time zone not null default now(),
  amount integer not null,
  over text[] not null default '{}',
  operation uuid,
  constraint usage_marks_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade,
  constraint usage_marks_kind_check check (kind in ('upload', 'records', 'artists')),
  constraint usage_marks_amount_check check (amount > 0)
);
create index usage_marks_member on private.usage_marks (user_id, kind, made_at);
create index usage_marks_made_at on private.usage_marks (made_at);
create unique index usage_marks_operation on private.usage_marks (user_id, operation) where operation is not null;
comment on table private.usage_marks is
  'When a member uploaded a picture or added shared records in the last 24 hours, and how many: never which. operation: a random number of an upload request, so that a repeated one counts once. Older rows go when anybody''s next one is written.';

create table private.usage_notes (
  day date not null default current_date,
  limit_kind text not null,
  used integer not null,
  over boolean not null,
  first_over boolean not null
);
create index usage_notes_day on private.usage_notes (day);
comment on table private.usage_notes is
  'Uses at or above half of a limit: how high, whether over it, and whether that was the member''s first time over it that day. Names no member. Kept at least 60 days.';

create table private.usage_health (
  day date not null,
  production boolean,
  checks integer not null default 0,
  quarters integer not null default 0,
  unhealthy integer not null default 0,
  failures integer not null default 0,
  problems text[] not null default '{}',
  app_refuses boolean not null default false,
  checked_at timestamp with time zone,
  constraint usage_health_pkey primary key (day),
  constraint usage_health_quarters_check check (quarters between 0 and 15)
);
comment on table private.usage_health is
  'Whether the counting worked on a day (UTC), nothing about members. quarters: one bit for each six hours with a healthy check. unhealthy: checks that found a problem. failures: saves that could not be counted. A day is verified in production with all four quarters and neither of the two.';

alter table private.usage_limits enable row level security;
alter table private.usage_health enable row level security;
alter table private.usage_marks enable row level security;
alter table private.usage_notes enable row level security;
revoke all on table private.usage_limits, private.usage_marks, private.usage_notes, private.usage_health from public, anon, authenticated, service_role;

-- Whom to count: null for an administrator and for work without a member. The one place to add a permission later.
create function private.counted_member()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.id from (select coalesce((select auth.uid()), (select a.id from private.audit_actor() a)) as id) m
   where m.id is not null and not exists (select 1 from public.app_admins x where x.user_id = m.id);
$$;

-- One try. Raises whatever goes wrong; count_use decides what that means.
create function private.count_once(p_kind text, p_amount integer, p_operation uuid, p_enforced boolean)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.counted_member();
  v_wait integer := 0;
  v_over text[] := '{}';
  v_notes jsonb := '[]';
  v_used integer;
  v_first timestamp with time zone;
  l record;
begin
  if v_user is null then return 0; end if;
  if p_enforced then
    -- One at a time for a member, so that requests sent together cannot all take the last place. While only observing nobody waits for anybody.
    perform pg_advisory_xact_lock(hashtextextended('show_tracker.usage.' || p_kind, 0) # hashtextextended(v_user::text, 0));
  end if;
  if exists (select 1 from private.usage_marks m where m.user_id = v_user and m.operation = p_operation) then return 0; end if;

  delete from private.usage_marks m where m.ctid in (select o.ctid from private.usage_marks o
    where o.made_at <= now() - interval '24 hours' order by o.made_at limit 500 for update skip locked);

  for l in select c.kind, c.most, c.span from private.usage_limits x cross join lateral (values
             ('upload', 'upload_hour', x.upload_hour, interval '1 hour'), ('upload', 'upload_day', x.upload_day, interval '24 hours'),
             ('records', 'records_day', x.records_day, interval '24 hours'), ('artists', 'artists_day', x.artists_day, interval '24 hours')) c(what, kind, most, span)
            where c.what = p_kind loop
    -- What was over while the limit only observed does not count against the member once it refuses.
    select coalesce(sum(m.amount), 0), min(m.made_at) into v_used, v_first from private.usage_marks m
     where m.user_id = v_user and m.kind = p_kind and m.made_at > now() - l.span and (not p_enforced or not l.kind = any (m.over));
    v_used := v_used + p_amount;
    if v_used * 2 >= l.most then
      v_notes := v_notes || jsonb_build_object('kind', l.kind, 'used', v_used, 'over', v_used > l.most, 'first', v_used > l.most and not exists (
        select 1 from private.usage_marks m where m.user_id = v_user and m.kind = p_kind and m.made_at >= date_trunc('day', now()) and l.kind = any (m.over)));
    end if;
    if v_used > l.most then
      v_over := v_over || l.kind;
      if p_enforced then
        v_wait := greatest(v_wait, 1, ceil(extract(epoch from coalesce(v_first, now()) + l.span - now()))::integer);
      end if;
    end if;
  end loop;

  if v_wait = 0 then
    insert into private.usage_marks (user_id, kind, amount, over, operation) values (v_user, p_kind, p_amount, v_over, p_operation)
    on conflict (user_id, operation) where operation is not null do nothing;
    if not found then return 0; end if; -- the same upload, sent twice at once
    if v_over <> '{}' then
      delete from private.usage_notes n where n.ctid in (select o.ctid from private.usage_notes o where o.day < current_date - 60 for update skip locked);
    end if;
  end if;
  insert into private.usage_notes (limit_kind, used, over, first_over)
    select n ->> 'kind', (n ->> 'used')::integer, (n ->> 'over')::boolean, (n ->> 'first')::boolean from jsonb_array_elements(v_notes) n;
  return v_wait;
end;
$$;

-- A save that could not be counted makes its day unhealthy. Never stands in the way of that save.
create function private.note_uncounted()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.usage_health as h (day, failures) values ((now() at time zone 'utc')::date, 1)
  on conflict (day) do update set failures = h.failures + 1;
exception when others then
  raise warning 'uncounted use not noted: %', sqlstate;
end;
$$;

-- Counts p_amount for the member behind the statement. Answers the seconds to wait; always 0 while no limit of this kind is `on`.
create function private.count_use(p_kind text, p_amount integer, p_operation uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_mode text;
  v_state text;
begin
  if coalesce(p_amount, 0) <= 0 then return 0; end if;
  for v_try in 1..2 loop
    begin
      select case p_kind when 'upload' then x.upload_mode when 'records' then x.records_mode else x.artists_mode end into v_mode from private.usage_limits x;
      if coalesce(v_mode, 'off') = 'off' then return 0; end if;
      return private.count_once(p_kind, p_amount, p_operation, v_mode = 'on');
    exception when others then
      v_state := sqlstate;
      raise warning 'use not counted (%), try %: %', p_kind, v_try, v_state;
    end;
  end loop;
  if v_mode = 'on' then
    raise exception using errcode = 'PT503', message = 'New entries cannot be saved right now. Nothing was saved. Try again in a moment.', hint = 'usage_not_counted';
  end if;
  perform private.note_uncounted();
  return 0;
end;
$$;

create function public.begin_upload(p_operation uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can upload pictures.';
  end if;
  return private.count_use('upload', 1, coalesce(p_operation, gen_random_uuid()));
end;
$$;
comment on function public.begin_upload(uuid) is
  'Members: counts one picture about to be uploaded, once for each p_operation, and answers 0, or the seconds to wait once a limit is on. It cannot name anyone else.';

create function public.note_uncounted_upload()
returns void
language sql
security definer
set search_path = ''
as $$ select private.note_uncounted(); $$;
comment on function public.note_uncounted_upload() is
  'Service role: the application stored a picture that it could not have counted, so the day is not verified. Takes and keeps nothing about it.';

-- New shared records: once for each statement, whichever way it came.
create function private.count_new_records()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_wait integer := private.count_use(case when tg_table_name = 'artists' then 'artists' else 'records' end, (select count(*)::integer from added));
begin
  if v_wait > 0 then
    raise exception using errcode = 'PT429', message = 'You have added a lot in the last day. Try again later, or ask an administrator.', hint = 'usage_limit', detail = v_wait::text;
  end if;
  return null;
end;
$$;
create trigger shows_count_new after insert on public.shows referencing new table as added for each statement execute function private.count_new_records();
create trigger venues_count_new after insert on public.venues referencing new table as added for each statement execute function private.count_new_records();
create trigger show_series_count_new after insert on public.show_series referencing new table as added for each statement execute function private.count_new_records();
create trigger artists_count_new after insert on public.artists referencing new table as added for each statement execute function private.count_new_records();

-- How many days (UTC) in a row, up to yesterday, are verified since the observation began. The day it began is not a whole one. A day that is missing or
-- unhealthy, today included, begins the count again.
create function private.usage_verified_days()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  with span as (select (x.since at time zone 'utc')::date + 1 as first, (now() at time zone 'utc')::date as today from private.usage_limits x),
  broken as (select max(d.day) as day from span s cross join lateral generate_series(s.first::timestamp, (s.today - 1)::timestamp, interval '1 day') g(at)
    cross join lateral (select g.at::date as day) d
    where not exists (select 1 from private.usage_health h where h.day = d.day and h.production and h.quarters = 15 and h.unhealthy = 0 and h.failures = 0))
  select coalesce(max(case when exists (select 1 from private.usage_health h where h.day = s.today and (h.unhealthy > 0 or h.failures > 0)) then 0
                           else greatest(0, s.today - 1 - coalesce(b.day, s.first - 1)) end), 0)::integer
    from span s cross join broken b;
$$;

-- The policy guards itself: whoever changes it, a change begins a new observation, and refusing needs all of its conditions.
create function private.guard_usage_limits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer;
  v_modes_new text[] := array[new.upload_mode, new.records_mode, new.artists_mode];
  v_modes_old text[] := '{}';
  v_same_numbers boolean := false;
begin
  if tg_op = 'UPDATE' then
    v_modes_old := array[old.upload_mode, old.records_mode, old.artists_mode];
    v_same_numbers := (new.upload_hour, new.upload_day, new.records_day, new.artists_day) = (old.upload_hour, old.upload_day, old.records_day, old.artists_day);
  end if;
  if tg_op = 'INSERT' and 'on' = any (v_modes_new) then
    raise exception using errcode = '23514', message = 'Limits begin by observing. Nothing was changed.';
  end if;
  if tg_op = 'UPDATE' and ((new.upload_mode = 'on' and old.upload_mode <> 'on') or (new.records_mode = 'on' and old.records_mode <> 'on') or (new.artists_mode = 'on' and old.artists_mode <> 'on')) then
    v_days := private.usage_verified_days();
    if 'off' = any (v_modes_old) or not v_same_numbers then
      raise exception using errcode = '23514', message = 'Only limits that observed as they are can be turned on. Nothing was changed.';
    elsif v_days < 14 then
      raise exception using errcode = '23514', message = format('%s of 14 consecutive verified production days. Nothing was changed.', v_days);
    elsif not coalesce((select h.app_refuses from private.usage_health h where h.checked_at is not null order by h.checked_at desc limit 1), false) then
      raise exception using errcode = '23514', message = 'The application does not yet refuse an upload it cannot count (USAGE_LIMITS_ENFORCED). Nothing was changed.';
    elsif new.approved is null or new.approved < (old.since at time zone 'utc')::date + 14 or new.approved > (now() at time zone 'utc')::date then
      raise exception using errcode = '23514', message = 'The day of the owner''s approval is missing or lies before the end of the 14 days. Nothing was changed.';
    end if;
  end if;
  if not 'on' = any (v_modes_new) then new.approved := null; end if; -- an approval is for one activation
  if v_modes_new is distinct from v_modes_old or not v_same_numbers then new.since := now(); end if;
  return new;
end;
$$;
create trigger usage_limits_guard before insert or update on private.usage_limits for each row execute function private.guard_usage_limits();

-- The scheduled check. It adds a venue, a group, a show and an artist and asks for an upload as a member would, looks whether each was counted, and undoes
-- everything: no record, count, note, audit entry or notification of it remains. Only what it found is kept, for the day.
create function public.check_usage_counting(p_production boolean, p_refuses boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
set lock_timeout = '2s'
as $$
declare
  v_problems text[] := '{}';
  v_found text;
  v_member uuid;
  v_operation uuid := gen_random_uuid();
  v_waits integer[];
  v_records integer; v_artists integer; v_uploads integer; v_noted boolean;
  v_production boolean := coalesce(p_production, false) and exists (select 1 from private.deployment_identity i where i.environment = 'production');
  l private.usage_limits;
begin
  select * into l from private.usage_limits;
  if not found then v_problems := v_problems || 'no_policy'::text;
  elsif 'off' in (l.upload_mode, l.records_mode, l.artists_mode) then v_problems := v_problems || 'switched_off'::text; end if;
  if (select count(*) from pg_catalog.pg_trigger t where t.tgenabled in ('O', 'A') and t.tgfoid = 'private.count_new_records()'::regprocedure and t.tgrelid in
      ('public.shows'::regclass, 'public.venues'::regclass, 'public.show_series'::regclass, 'public.artists'::regclass)) <> 4 then v_problems := v_problems || 'trigger_off'::text; end if;
  if not has_function_privilege('authenticated', 'public.begin_upload(uuid)', 'execute') then v_problems := v_problems || 'upload_closed'::text; end if;

  -- Any active member who is no administrator lends the identity, for the length of the block below.
  select p.id into v_member from public.profiles p
   where not exists (select 1 from public.app_admins a where a.user_id = p.id) and private.account_is_active(p.id) order by p.id limit 1;
  if v_member is null then
    v_problems := v_problems || 'no_member'::text;
  elsif v_problems = '{}' then
    begin
      perform set_config('request.jwt.claim.sub', v_member::text, true),
              set_config('request.jwt.claims', jsonb_build_object('sub', v_member, 'role', 'authenticated', 'amr', jsonb_build_array(jsonb_build_object('method', 'password')))::text, true);
      delete from private.usage_marks m where m.user_id = v_member;
      insert into public.venues (name, city) values ('Counting check ' || v_operation, 'Nowhere');
      insert into public.show_series (name, type) values ('Counting check ' || v_operation, 'tour');
      insert into public.shows (title, date_time, time_local, venue, city) values ('Counting check', now() + interval '30 days', '20:00', 'Counting check', 'Nowhere');
      insert into public.artists (artist_name, is_active) values ('Counting check ' || v_operation, false);
      v_waits := array[public.begin_upload(v_operation), public.begin_upload(v_operation)];
      select coalesce(sum(m.amount) filter (where m.kind = 'records'), 0), coalesce(sum(m.amount) filter (where m.kind = 'artists'), 0), coalesce(sum(m.amount) filter (where m.kind = 'upload'), 0)
        into v_records, v_artists, v_uploads from private.usage_marks m where m.user_id = v_member;
      -- And one far over the limit: noted while observing, refused once on.
      insert into private.usage_marks (user_id, kind, amount) values (v_member, 'upload', 1000000);
      v_waits := v_waits || public.begin_upload(gen_random_uuid());
      v_noted := exists (select 1 from private.usage_notes n where n.limit_kind = 'upload_hour' and n.used > 1000000 and n.over);
      raise exception using errcode = 'U0163', message = 'undone', detail = array_to_string(array_remove(array[
        case when v_records <> 3 then 'records' end, case when v_artists <> 1 then 'artists' end, case when v_uploads <> 1 or v_waits[1] <> 0 or v_waits[2] <> 0 then 'uploads' end,
        case when not v_noted or (v_waits[3] > 0) <> (l.upload_mode = 'on') then 'limit' end], null), ',');
    exception
      when sqlstate 'U0163' then
        get stacked diagnostics v_found = pg_exception_detail;
        if v_found <> '' then v_problems := v_problems || string_to_array(v_found, ','); end if;
      when lock_not_available or deadlock_detected then
        return jsonb_build_object('busy', true); -- somebody was saving; the next check looks again
      when others then
        v_problems := v_problems || ('failed_' || lower(sqlstate));
    end;
  end if;

  insert into private.usage_health as h (day, production, checks, quarters, unhealthy, problems, app_refuses, checked_at)
  values ((now() at time zone 'utc')::date, v_production, 1, case when v_problems = '{}' then 1 << (extract(hour from now() at time zone 'utc')::integer / 6) else 0 end,
          case when v_problems = '{}' then 0 else 1 end, v_problems, coalesce(p_refuses, false), now())
  on conflict (day) do update set production = coalesce(h.production, true) and excluded.production, checks = h.checks + 1, quarters = h.quarters | excluded.quarters,
    unhealthy = h.unhealthy + excluded.unhealthy, app_refuses = excluded.app_refuses, checked_at = excluded.checked_at,
    problems = array(select distinct x from unnest(h.problems || excluded.problems) x order by x);
  return jsonb_build_object('healthy', v_problems = '{}', 'problems', to_jsonb(v_problems), 'production', v_production, 'verified_days', private.usage_verified_days());
end;
$$;
comment on function public.check_usage_counting(boolean, boolean) is
  'Service role, for the scheduled job: tries every counter of MIG-182 and undoes it, and keeps for the day whether it worked. p_production: the caller is the production deployment; p_refuses: it refuses an upload it cannot count. Never turns a limit on.';

revoke all on function private.counted_member(), private.count_once(text, integer, uuid, boolean), private.note_uncounted(), private.count_use(text, integer, uuid), private.count_new_records(),
  private.usage_verified_days(), private.guard_usage_limits(), public.begin_upload(uuid), public.note_uncounted_upload(), public.check_usage_counting(boolean, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.begin_upload(uuid) to authenticated;
grant execute on function public.note_uncounted_upload(), public.check_usage_counting(boolean, boolean) to service_role;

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
