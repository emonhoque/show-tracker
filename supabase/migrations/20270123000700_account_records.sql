-- MIG-178 (V2.3.7, FT-0022, DR-550): what happened to an account is recorded in two stores outside the database, suspensions too.
--
--   * Records: a suspension and its end are recorded like a planned, stopped or finished deletion. A record is a hash of the account's number, a state and
--     dates: no name, no address, no reason. One row for each account and kind, always the latest.
--   * Two stores: the private bucket of this Supabase project and a private store at another provider. A record counts as copied once it is in both.
--   * Comparison: the scheduled job compares both stores with this table, daily and right before a deletion. A record that is missing there is written again.
--     A record there that is newer than the one here means that this database is an older one, brought back from a backup: nothing is deleted then.
--   * Restoring: private.reapply_account_records brings a restored backup up to date, before the application is opened.
--   * Three accounts of one person, joined one after the other: the first is no longer recorded as deleted when the second is removed (R-21).
--
-- Order: this file, then the application. The application before it wrote to one store only; the comparison finds what it left out.
-- Existing rows: suspensions that exist get their record. Nothing else is changed.
-- Way back: the application of 2.3.6 runs unchanged on it.
begin;
set local lock_timeout = '5s';

create table private.suspension_records (
  user_sha256 text not null,
  state       text not null,
  noted_at    timestamp with time zone not null default clock_timestamp(),
  written_at  timestamp with time zone,
  constraint suspension_records_pkey primary key (user_sha256),
  constraint suspension_records_state check (state in ('suspended', 'lifted')),
  constraint suspension_records_hash check (user_sha256 ~ '^[0-9a-f]{64}$')
);
comment on table private.suspension_records is
  'For each account that was ever suspended: a hash of its number, suspended or lifted, and when. No name and no reason. written_at: copied to both stores outside the database.';

create table private.account_record_check (
  id          boolean not null default true,
  compared_at timestamp with time zone,
  agreed      boolean not null default false,
  problem     text,
  since       timestamp with time zone,
  constraint account_record_check_pkey primary key (id),
  constraint account_record_check_one_row check (id),
  constraint account_record_check_problem check (problem is null or problem ~ '^[a-z_]{1,40}$')
);
insert into private.account_record_check (id) values (true) on conflict (id) do nothing;
comment on table private.account_record_check is
  'The last comparison of the records of accounts with their two stores. One row. Without one that agreed in the last ten minutes no account is deleted. problem, since: what is wrong, and how long already.';

alter table private.suspension_records enable row level security;
alter table private.account_record_check enable row level security;
revoke all on table private.suspension_records, private.account_record_check from public, anon, authenticated, service_role;

-- ---- Records --------------------------------------------------------------------------------------------------------------------------------

-- Every newer state gets a later time than the one before, whatever the clock of a new server says: the latest record is the one that counts.
create function private.note_suspension()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into private.suspension_records (user_sha256, state)
    values (encode(sha256(convert_to(coalesce(new.user_id, old.user_id)::text, 'UTF8')), 'hex'), case when tg_op = 'INSERT' then 'suspended' else 'lifted' end)
  on conflict (user_sha256) do update set state = excluded.state, written_at = null,
    noted_at = greatest(clock_timestamp(), private.suspension_records.noted_at + interval '1 microsecond');
  return null;
end;
$$;
revoke all on function private.note_suspension() from public, anon, authenticated, service_role;
create trigger account_suspensions_noted after insert or delete on private.account_suspensions for each row execute function private.note_suspension();
insert into private.suspension_records (user_sha256, state, noted_at)
  select encode(sha256(convert_to(s.user_id::text, 'UTF8')), 'hex'), 'suspended', s.suspended_at from private.account_suspensions s
  on conflict (user_sha256) do nothing;

create or replace function private.note_deletion(p_user uuid, p_state text, p_by_member boolean, p_due timestamp with time zone)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into private.deletion_records (user_sha256, state, by_member, due_at)
  select h.hash, case when p_state = 'done' and exists (select 1 from private.account_consolidations c where c.secondary_sha256 = h.hash) then 'stopped' else p_state end, p_by_member, p_due
    from (select encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex') as hash) h
  on conflict (user_sha256) do update set state = excluded.state, by_member = excluded.by_member, due_at = excluded.due_at, written_at = null,
    noted_at = greatest(clock_timestamp(), private.deletion_records.noted_at + interval '1 microsecond')
$$;

-- An account that goes and was itself joined into another: its person is still here, so what had been joined into it now belongs to that other account. It goes
-- for good with that one, not before. Otherwise with this account.
create or replace function private.note_joined_deletions(p_user uuid, p_by_member boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_heir uuid;
begin
  select c.canonical_user_id into v_heir from private.account_consolidations c
   where c.secondary_sha256 = encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex') order by c.performed_at desc limit 1;
  if v_heir is not null then
    update private.account_consolidations c set canonical_user_id = v_heir
     where c.canonical_user_id = p_user and not exists (select 1 from private.account_consolidations x where x.canonical_user_id = v_heir and x.secondary_sha256 = c.secondary_sha256);
    return;
  end if;
  insert into private.deletion_records (user_sha256, state, by_member)
  select c.secondary_sha256, 'done', p_by_member from private.account_consolidations c
   where c.canonical_user_id = p_user and not exists (select 1 from auth.users u where encode(sha256(convert_to(u.id::text, 'UTF8')), 'hex') = c.secondary_sha256)
  on conflict (user_sha256) do update set state = excluded.state, by_member = excluded.by_member, due_at = null, written_at = null,
    noted_at = greatest(clock_timestamp(), private.deletion_records.noted_at + interval '1 microsecond');
end;
$$;

-- ---- Copying and comparing (the server only) ------------------------------------------------------------------------------------------------

-- A record's version is its time to the microsecond, in UTC: a later one sorts after an earlier one. It is part of the name of the file, so that a slow
-- writer can never put an older state over a newer one.
create function private.record_version(p_noted_at timestamp with time zone)
returns text
language sql
stable
set search_path = ''
as $$ select to_char(p_noted_at at time zone 'UTC', 'YYYYMMDD"T"HH24MISSUS') $$;
revoke all on function private.record_version(timestamp with time zone) from public, anon, authenticated, service_role;

-- A suspension that ended and a deletion that was stopped are forgotten after 400 days. The others stay as long as they are true; a deletion is always true.
create function private.account_records()
returns table (kind text, user_sha256 text, version text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone, written_at timestamp with time zone, is_over boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select 'deletion', r.user_sha256, private.record_version(r.noted_at), r.state, r.by_member, r.due_at, r.noted_at, r.written_at, r.state = 'stopped' and r.noted_at < now() - interval '400 days'
    from private.deletion_records r
  union all
  select 'suspension', r.user_sha256, private.record_version(r.noted_at), r.state, null, null, r.noted_at, r.written_at, r.state = 'lifted' and r.noted_at < now() - interval '400 days'
    from private.suspension_records r
$$;
revoke all on function private.account_records() from public, anon, authenticated, service_role;

drop function public.deletion_records_to_write(integer);
drop function public.deletion_record_written(text, timestamp with time zone);

create function public.account_records_to_write(p_limit integer default 100)
returns table (name text, record jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select r.kind || '-' || r.user_sha256 || '-' || r.version || '.json',
         jsonb_strip_nulls(jsonb_build_object('kind', r.kind, 'user_sha256', r.user_sha256, 'state', r.state, 'by_member', r.by_member, 'due_at', r.due_at, 'noted_at', r.noted_at))
    from private.account_records() r where r.written_at is null and not r.is_over order by r.noted_at limit least(greatest(coalesce(p_limit, 100), 1), 500)
$$;
comment on function public.account_records_to_write(integer) is 'Server only: records of suspensions and deletions that are not yet in both stores outside the database, and the name of the file for each.';

create function public.account_record_written(p_name text)
returns void
language sql
security definer
set search_path = ''
as $$
  update private.deletion_records r set written_at = now() where p_name = 'deletion-' || r.user_sha256 || '-' || private.record_version(r.noted_at) || '.json';
  update private.suspension_records r set written_at = now() where p_name = 'suspension-' || r.user_sha256 || '-' || private.record_version(r.noted_at) || '.json';
$$;
comment on function public.account_record_written(text) is 'Server only: this version of a record is in both stores. A newer one still waits.';

create function public.account_records_next()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('due', d.is_due, 'compare', d.is_due or not exists (select 1 from private.account_record_check c where c.compared_at > now() - interval '23 hours'))
    from (select private.function_is_on('deletion') and exists (select 1 from private.account_deletions x
      where x.due_at <= now() and (x.failed_at is null or x.failed_at < now() - interval '1 day') and not private.appeal_is_open(x.user_id)) as is_due) d
$$;
comment on function public.account_records_next() is 'Server only: whether the day of an account has come (due), and whether the stores of records are to be compared now: before a deletion, and once a day.';

create function private.record_problem(p_problem text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_since timestamp with time zone;
begin
  update private.account_record_check c set agreed = false, problem = p_problem, since = case when c.problem is null then now() else c.since end where c.id returning c.since into v_since;
  -- A store that does not answer once is no news: administrators hear of it after six hours. That the database is behind they hear at once. While there is no
  -- second store and deletion is off, nothing is missing that anybody was promised.
  if p_problem <> 'behind' and v_since > now() - interval '6 hours' then return; end if;
  if p_problem = 'not_set_up' and not private.function_is_on('deletion') then return; end if;
  insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key)
    select a.user_id, 'system', 'account.records', case p_problem when 'behind' then 'Account deletions are on hold' else 'A safety copy isn’t working' end,
           case p_problem when 'behind' then 'The safety copy knows of newer decisions about accounts than the app. This happens after a backup was restored. Nobody is deleted until that is settled.'
             else 'Suspensions and deletions can’t be copied to their safe place. It is tried again every hour. Nobody is deleted until it works.' end,
           '/profile/settings/admin/registration?tab=members', 'You are an administrator.', 'account-records:' || p_problem || ':' || to_char(now() at time zone 'UTC', 'YYYY-MM-DD')
      from public.app_admins a where private.account_is_active(a.user_id)
    on conflict (user_id, dedup_key) do nothing;
end;
$$;
revoke all on function private.record_problem(text) from public, anon, authenticated, service_role;

create function public.account_records_failed(p_problem text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_problem is null or p_problem not in ('not_set_up', 'copying', 'comparing') then raise exception using errcode = '22023', message = 'Unknown problem.'; end if;
  perform private.record_problem(p_problem);
end;
$$;
comment on function public.account_records_failed(text) is 'Server only: the records could not be copied or compared. No account is deleted until a comparison agrees; administrators are told when it lasts.';

-- p_supabase and p_second: the names of all files in each store. Answers what the server may take away there: older versions of a record that is safe in both, and
-- records that are over.
create function public.compare_account_records(p_supabase text[], p_second text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahead integer;
  v_missing integer := 0;
  v_more integer;
  v_strange integer;
  v_remove jsonb;
begin
  if p_supabase is null or p_second is null then raise exception using errcode = '22023', message = 'The names of both stores are needed.'; end if;
  create temporary table if not exists record_files (store text, name text, kind text, user_sha256 text, version text) on commit drop;
  truncate pg_temp.record_files;
  insert into pg_temp.record_files
    select f.store, f.name, m[1], m[2], m[3] from (select 'supabase' as store, unnest(p_supabase) as name union all select 'second', unnest(p_second)) f
      left join lateral regexp_match(f.name, '^(deletion|suspension)-([0-9a-f]{64})-([0-9]{8}T[0-9]{12})\.json$') m on true;
  select count(*) into v_strange from pg_temp.record_files f where f.kind is null;

  select count(distinct (f.kind, f.user_sha256)) into v_ahead from pg_temp.record_files f left join private.account_records() r on r.kind = f.kind and r.user_sha256 = f.user_sha256
   where f.kind is not null and (r.version is null or r.version < f.version);

  -- Copied once, and not there any more.
  update private.deletion_records r set written_at = null where r.written_at is not null and exists (select 1 from private.account_records() x where x.kind = 'deletion' and x.user_sha256 = r.user_sha256
    and not x.is_over and (select count(distinct f.store) from pg_temp.record_files f where f.kind = x.kind and f.user_sha256 = x.user_sha256 and f.version = x.version) < 2);
  get diagnostics v_more = row_count; v_missing := v_missing + v_more;
  update private.suspension_records r set written_at = null where r.written_at is not null and exists (select 1 from private.account_records() x where x.kind = 'suspension' and x.user_sha256 = r.user_sha256
    and not x.is_over and (select count(distinct f.store) from pg_temp.record_files f where f.kind = x.kind and f.user_sha256 = x.user_sha256 and f.version = x.version) < 2);
  get diagnostics v_more = row_count; v_missing := v_missing + v_more;

  select jsonb_build_object('supabase', coalesce(jsonb_agg(f.name) filter (where f.store = 'supabase'), '[]'::jsonb), 'second', coalesce(jsonb_agg(f.name) filter (where f.store = 'second'), '[]'::jsonb)) into v_remove
    from pg_temp.record_files f join private.account_records() r on r.kind = f.kind and r.user_sha256 = f.user_sha256
   where v_ahead = 0 and (r.is_over or (f.version < r.version and r.written_at is not null));

  -- A record that is over leaves the database last, once no store has it.
  if v_ahead = 0 then
    delete from private.deletion_records d using private.account_records() r where r.kind = 'deletion' and r.user_sha256 = d.user_sha256 and r.is_over
      and not exists (select 1 from pg_temp.record_files f where f.kind = r.kind and f.user_sha256 = r.user_sha256);
    delete from private.suspension_records d using private.account_records() r where r.kind = 'suspension' and r.user_sha256 = d.user_sha256 and r.is_over
      and not exists (select 1 from pg_temp.record_files f where f.kind = r.kind and f.user_sha256 = r.user_sha256);
  end if;

  if v_ahead > 0 then
    perform private.record_problem('behind');
  else
    update private.account_record_check c set agreed = v_missing = 0, problem = null, since = null where c.id;
  end if;
  update private.account_record_check c set compared_at = now() where c.id;
  return jsonb_build_object('ahead', v_ahead, 'missing', v_missing, 'strange', v_strange, 'remove', v_remove);
end;
$$;
comment on function public.compare_account_records(text[], text[]) is
  'Server only: compares the names of all files in both stores with the records here. ahead: accounts of which a store knows something newer, so this database is an older one and nobody is deleted. missing: records that are written again.';

create or replace function public.delete_due_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_plan private.account_deletions;
  v_email text;
  v_name text;
  v_state text;
  v_table text;
  v_failed integer := 0;
begin
  if not private.function_is_on('deletion') then return jsonb_build_object('status', 'off'); end if;
  -- Both stores of records were compared a moment ago and knew nothing newer than this database. After a restored backup they do.
  if not exists (select 1 from private.account_record_check c where c.agreed and c.compared_at > now() - interval '10 minutes') then
    return jsonb_build_object('status', 'unchecked');
  end if;
  for v_user in
    select d.user_id from private.account_deletions d
      join private.deletion_records r on r.user_sha256 = encode(sha256(convert_to(d.user_id::text, 'UTF8')), 'hex')
     where d.due_at <= now() and r.state = 'planned' and r.written_at is not null
       and (d.failed_at is null or d.failed_at < now() - interval '1 day')
       and not private.appeal_is_open(d.user_id)
       and not exists (select 1 from public.app_admins a where a.user_id = d.user_id)
     order by d.due_at limit 20
  loop
    -- The order of every change of an account: first the one lock of all of them, then the account. After the wait everything is asked again, so that
    -- "Keep my account", a stop or an appeal in the last second counts.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.member_removal', 0));
    continue when not private.lock_account(v_user);
    select * into v_plan from private.account_deletions d where d.user_id = v_user and d.due_at <= now() for update;
    continue when not found;
    continue when private.appeal_is_open(v_user);
    continue when exists (select 1 from public.app_admins a where a.user_id = v_user);
    select u.email, p.display_name into v_email, v_name from auth.users u join public.profiles p on p.id = u.id where u.id = v_user;
    -- One that cannot be deleted does not hold up the others. Nothing of it is changed; it is tried again a day later, and administrators are told.
    begin
      perform private.erase_account(v_user, v_plan.by_member);
    exception when query_canceled or others then -- 'others' leaves out an account that takes longer than a call may
      get stacked diagnostics v_state = returned_sqlstate, v_table = table_name;
      update private.account_deletions d set failed_at = now(), failure = left(v_state || coalesce(' ' || nullif(v_table, ''), ''), 200) where d.user_id = v_user;
      insert into public.notifications (user_id, category, kind, title, body, url, reason, dedup_key)
        select a.user_id, 'system', 'account.deletion_failed', 'An account could not be deleted', 'Its day has come, but something still depends on it. It is tried again every day.',
               '/profile/settings/admin/registration?tab=members', 'You are an administrator.', 'deletion-failed:' || v_plan.id::text
          from public.app_admins a where private.account_is_active(a.user_id)
        on conflict (user_id, dedup_key) do nothing;
      v_failed := v_failed + 1;
      continue;
    end;
    return jsonb_build_object('status', 'deleted', 'email', v_email, 'name', v_name, 'failed', v_failed);
  end loop;
  return jsonb_build_object('status', 'none', 'failed', v_failed);
end;
$$;

-- ---- After a restored backup ----------------------------------------------------------------------------------------------------------------

drop function private.reapply_deletions(jsonb);
-- For whoever restores a backup, before the application is opened again. p_records: the records of both stores and, if there is one, of the replaced database:
-- [{kind, user_sha256, state, by_member, due_at, noted_at}], in any order and also twice. For each account and kind only the latest counts, and only when it is
-- newer than what the restored database knows. Run it with an empty list too.
create function private.reapply_account_records(p_records jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_one record;
  v_id uuid;
  v_due timestamp with time zone;
  v_deleted integer := 0;
  v_planned integer := 0;
  v_kept integer := 0;
  v_suspended integer := 0;
  v_lifted integer := 0;
  v_postponed integer := 0;
  v_administrators integer := 0;
begin
  if jsonb_typeof(p_records) is distinct from 'array' then raise exception using errcode = '22023', message = 'A list of records is needed.'; end if;
  if exists (select 1 from jsonb_to_recordset(p_records) r (kind text, user_sha256 text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone)
              where r.noted_at is null or r.user_sha256 is null or r.user_sha256 !~ '^[0-9a-f]{64}$' or not coalesce(
                (r.kind = 'deletion' and r.by_member is not null and (r.state in ('stopped', 'done') or (r.state = 'planned' and r.due_at is not null))) or (r.kind = 'suspension' and r.state in ('suspended', 'lifted')), false)) then
    raise exception using errcode = '22023', message = 'A record cannot be read. Nothing was changed.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.member_removal', 0));
  -- Whoever restores turns it on again, once everything is settled.
  update private.account_functions f set is_on = false where f.name = 'deletion';

  for v_one in
    select distinct on (r.kind, r.user_sha256) r.* from jsonb_to_recordset(p_records) r (kind text, user_sha256 text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone)
     where not exists (select 1 from private.account_records() k where k.kind = r.kind and k.user_sha256 = r.user_sha256 and k.noted_at >= r.noted_at)
     -- Deletions first. Two states of one moment cannot happen; if they do, the stricter one counts.
     order by r.kind, r.user_sha256, r.noted_at desc, array_position(array['done', 'planned', 'suspended', 'stopped', 'lifted'], r.state)
  loop
    select u.id into v_id from auth.users u where encode(sha256(convert_to(u.id::text, 'UTF8')), 'hex') = v_one.user_sha256;
    -- A full administrator in the backup is left as they are and counted. Take the role away and run this again: their record still counts.
    if v_id is not null and v_one.state in ('done', 'planned', 'suspended') and exists (select 1 from public.app_admins a where a.user_id = v_id) then
      v_administrators := v_administrators + 1;
      continue;
    end if;

    -- The database learns every record, also of accounts that the backup does not know.
    if v_one.kind = 'deletion' then
      insert into private.deletion_records (user_sha256, state, by_member, due_at, noted_at) values (v_one.user_sha256, v_one.state, v_one.by_member, case when v_one.state = 'planned' then v_one.due_at end, v_one.noted_at)
        on conflict (user_sha256) do update set state = excluded.state, by_member = excluded.by_member, due_at = excluded.due_at, noted_at = excluded.noted_at, written_at = null
        where private.deletion_records.noted_at < excluded.noted_at;
    else
      insert into private.suspension_records (user_sha256, state, noted_at) values (v_one.user_sha256, v_one.state, v_one.noted_at)
        on conflict (user_sha256) do update set state = excluded.state, noted_at = excluded.noted_at, written_at = null where private.suspension_records.noted_at < excluded.noted_at;
    end if;
    continue when v_id is null;

    if v_one.state = 'done' then
      perform private.erase_account(v_id, v_one.by_member);
      v_deleted := v_deleted + 1;
    elsif v_one.state = 'stopped' then
      continue when not private.is_leaving(v_id);
      delete from private.account_deletions d where d.user_id = v_id;
      update auth.users u set raw_app_meta_data = u.raw_app_meta_data - 'account' where u.id = v_id;
      perform private.close_appeals(v_id, 'deletion', 'The deletion was stopped.');
      v_kept := v_kept + 1;
    elsif v_one.state = 'planned' then
      insert into private.account_deletions (user_id, by_member, planned_at, due_at, reason)
        values (v_id, v_one.by_member, least(now(), v_one.due_at - interval '14 days'), v_one.due_at, case when v_one.by_member then null else 'Planned before a backup was restored.' end)
        on conflict (user_id) do update set due_at = excluded.due_at, by_member = excluded.by_member, planned_at = excluded.planned_at, reminded_at = null,
          reason = case when excluded.by_member then null else coalesce(private.account_deletions.reason, excluded.reason) end,
          feedback = case when excluded.by_member then private.account_deletions.feedback end;
      update auth.users u set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"account": "leaving"}'::jsonb where u.id = v_id;
      perform private.end_sessions(v_id);
      v_planned := v_planned + 1;
    elsif v_one.state = 'suspended' then
      insert into private.account_suspensions (user_id, suspended_at, reason) values (v_id, v_one.noted_at, 'Suspended before a backup was restored.') on conflict (user_id) do nothing;
      continue when not found;
      update auth.users u set banned_until = now() + interval '100 years' where u.id = v_id;
      perform private.end_sessions(v_id);
      v_suspended := v_suspended + 1;
    else
      delete from private.account_suspensions s where s.user_id = v_id;
      continue when not found;
      update auth.users u set banned_until = null where u.id = v_id;
      perform private.end_sessions(v_id);
      update private.account_codes c set expires_at = now(), pass_until = case when c.pass_until is null then null else now() end where c.user_id = v_id and c.action = 'appeal';
      perform private.close_appeals(v_id, 'suspension', 'Your suspension was lifted.');
      v_lifted := v_lifted + 1;
    end if;
  end loop;

  -- Whoever would go within six days gets a week: an appeal, or a member's change of mind, may be lost with what the backup does not have. Running this again
  -- on the same day does not move the day again.
  for v_one in update private.account_deletions d set due_at = now() + interval '7 days', reminded_at = null, reminder_fails = 0, failed_at = null, failure = null
                where d.due_at < now() + interval '6 days' returning d.user_id, d.by_member, d.due_at loop
    perform private.note_deletion(v_one.user_id, 'planned', v_one.by_member, v_one.due_at);
    v_postponed := v_postponed + 1;
  end loop;

  -- The stores beside a restored database may be new and empty: every record is copied again, and nothing is deleted before that.
  update private.deletion_records r set written_at = null where r.written_at is not null;
  update private.suspension_records r set written_at = null where r.written_at is not null;
  update private.account_record_check c set agreed = false, compared_at = null, problem = null, since = null where c.id;
  return jsonb_build_object('deleted', v_deleted, 'planned_again', v_planned, 'kept', v_kept, 'suspended_again', v_suspended, 'lifted_again', v_lifted, 'postponed', v_postponed, 'administrators_left', v_administrators);
end;
$$;
comment on function private.reapply_account_records(jsonb) is
  'For the operator, after a backup was restored and before it is opened: deletes again who was deleted since, plans and suspends again, and leaves alone who had kept the account or was let in again. Turns deletion off. administrators_left: full administrators with such a record; take the role away and run it again.';
revoke all on function private.reapply_account_records(jsonb) from public, anon, authenticated, service_role;

revoke all on function public.account_records_to_write(integer), public.account_record_written(text), public.account_records_next(), public.account_records_failed(text),
  public.compare_account_records(text[], text[]) from public, anon, authenticated, service_role;
grant execute on function public.account_records_to_write(integer), public.account_record_written(text), public.account_records_next(), public.account_records_failed(text),
  public.compare_account_records(text[], text[]) to service_role;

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

