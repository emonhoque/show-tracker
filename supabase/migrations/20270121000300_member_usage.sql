-- MIG-163 (provisional number): how much one member adds in an hour and in a day, observed only.
--
-- What it counts: pictures uploaded for posters and merchandise (60 an hour, 200 a day); new shows, venues and groups together (100 a day); new
-- artists (300 a day, apart because one festival can bring 200). "A day" is the last 24 hours. Administrators are not counted, nor is work with no
-- signed-in member behind it (jobs, restores, the owner's own imports).
--
-- OBSERVATION ONLY: every limit starts on `watch`. It notes what would have been over and refuses nothing, and an error while counting never stops
-- the save it counts. A limit refuses only on `on`, which the table accepts only together with the day the owner approved it.
--
-- private.usage_limits  the policy, one row.
-- private.usage_marks   a time and a number for each member's uploads and new records of the last 24 hours. Goes with the account.
-- private.usage_notes   what the observation is for: how high the use of a day was and how often it was over, with no member in it. Kept 60 days.
-- public.begin_upload() the upload routes ask it before they store a picture: 0, or the seconds to wait. It takes no argument, so nobody can count for
--                       somebody else. No role can read or write the three tables.
--
-- The member is the session's own, or, for a write of the server on a member's behalf, the one the audit log names (private.audit_actor, which takes
-- that name from the service role alone).
--
-- Compatibility: additive; the previous application does not call begin_upload and its saves are counted without a difference it can see.
-- Rollback: drop the four triggers, the functions of this file and the three tables.
begin;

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
  constraint usage_marks_user_id_fkey foreign key (user_id) references auth.users(id) on delete cascade,
  constraint usage_marks_kind_check check (kind in ('upload', 'records', 'artists')),
  constraint usage_marks_amount_check check (amount > 0)
);
create index usage_marks_member on private.usage_marks (user_id, kind, made_at);
create index usage_marks_made_at on private.usage_marks (made_at);
comment on table private.usage_marks is
  'When a member uploaded a picture or added shared records in the last 24 hours, and how many: never which. Older rows go when anybody''s next one is written.';

create table private.usage_notes (
  day date not null default current_date,
  limit_kind text not null,
  used integer not null,
  over boolean not null,
  first_over boolean not null
);
create index usage_notes_day on private.usage_notes (day);
comment on table private.usage_notes is
  'Uses at or above half of a limit: how high, whether over it, and whether that was the member''s first time over it that day. Names no member. Kept 60 days.';

alter table private.usage_limits enable row level security;
alter table private.usage_marks enable row level security;
alter table private.usage_notes enable row level security;
revoke all on table private.usage_limits, private.usage_marks, private.usage_notes from public, anon, authenticated, service_role;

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

-- Counts p_amount for that member. Answers the seconds to wait; always 0 while no limit of this kind is `on`.
create function private.count_use(p_kind text, p_amount integer)
returns integer
language plpgsql
security definer
set search_path = ''
set lock_timeout = '3s'
as $$
declare
  v_user uuid;
  v_enforced boolean := false;
  v_wait integer := 0;
  v_over text[] := '{}';
  v_used integer;
  v_first timestamp with time zone;
  v_state text;
  v_mode text;
  l record;
begin
  if coalesce(p_amount, 0) <= 0 then return 0; end if;
  v_user := private.counted_member();
  if v_user is null then return 0; end if;
  select case p_kind when 'upload' then x.upload_mode when 'records' then x.records_mode else x.artists_mode end into v_mode from private.usage_limits x;
  if coalesce(v_mode, 'off') = 'off' then return 0; end if;
  v_enforced := v_mode = 'on';
  if v_enforced then
    -- One at a time for a member, so that requests sent together cannot all take the last place. While only observing nobody waits for anybody.
    perform pg_advisory_xact_lock(hashtextextended('show_tracker.usage.' || p_kind, 0) # hashtextextended(v_user::text, 0));
  end if;

  delete from private.usage_marks m where m.ctid in (select o.ctid from private.usage_marks o
    where o.made_at <= now() - interval '24 hours' order by o.made_at limit 500 for update skip locked);

  for l in select c.kind, c.most, c.span from private.usage_limits x cross join lateral (values
             ('upload', 'upload_hour', x.upload_hour, interval '1 hour'), ('upload', 'upload_day', x.upload_day, interval '24 hours'),
             ('records', 'records_day', x.records_day, interval '24 hours'), ('artists', 'artists_day', x.artists_day, interval '24 hours')) c(what, kind, most, span)
            where c.what = p_kind loop
    -- What was over while the limit only observed does not count against the member once it refuses.
    select coalesce(sum(m.amount), 0), min(m.made_at) into v_used, v_first from private.usage_marks m
     where m.user_id = v_user and m.kind = p_kind and m.made_at > now() - l.span and (not v_enforced or not l.kind = any (m.over));
    v_used := v_used + p_amount;
    if v_used * 2 >= l.most then
      insert into private.usage_notes (limit_kind, used, over, first_over) values (l.kind, v_used, v_used > l.most, v_used > l.most and not exists (
        select 1 from private.usage_marks m where m.user_id = v_user and m.kind = p_kind and m.made_at >= date_trunc('day', now()) and l.kind = any (m.over)));
    end if;
    if v_used > l.most then
      v_over := v_over || l.kind;
      if v_enforced then
        v_wait := greatest(v_wait, 1, ceil(extract(epoch from coalesce(v_first, now()) + l.span - now()))::integer);
      end if;
    end if;
  end loop;

  if v_wait = 0 then
    insert into private.usage_marks (user_id, kind, amount, over) values (v_user, p_kind, p_amount, v_over);
    if v_over <> '{}' then
      delete from private.usage_notes n where n.ctid in (select o.ctid from private.usage_notes o where o.day < current_date - 60 for update skip locked);
    end if;
  end if;
  return v_wait;
exception
  when lock_not_available then
    if v_enforced then return 5; end if; -- so many at once that the member's own requests hold each other up
    return 0;
  when others then
    if v_enforced then raise; end if;
    get stacked diagnostics v_state = returned_sqlstate;
    raise warning 'use not counted (%): %', p_kind, v_state;
    return 0;
end;
$$;

create function public.begin_upload()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can upload pictures.';
  end if;
  return private.count_use('upload', 1);
end;
$$;
comment on function public.begin_upload() is
  'Members: counts one picture about to be uploaded and answers 0, or the seconds to wait once a limit is on. No parameter for anyone else.';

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

revoke all on function private.counted_member(), private.count_use(text, integer), private.count_new_records(), public.begin_upload()
  from public, anon, authenticated, service_role;
grant execute on function public.begin_upload() to authenticated;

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
