--
-- MIG-188 (V2.3.9, DR-550): a finished deletion outlives a restored backup, also when the application was opened too early.
--
--   * private.reapply_account_records refuses a list that contradicts a finished deletion, whichever side knows of it. The owner's tool says so before.
--   * A database seals itself only at a comparison with both stores that finds nothing about a deletion it does not know. No longer with its first plan.
--     The seal is what allows older files in the stores to be taken away, and accounts to be deleted.
--
-- Order: this file alone; the application stays as it is. Existing rows and an existing seal are not touched.
-- Way back: the two functions, the function private.seal_with_first_plan and its trigger as they are in MIG-178.
begin;
set local lock_timeout = '5s';

-- ---- The seal -------------------------------------------------------------------------------------------------------------------------------

-- With the first plan nobody has looked at the stores yet.
drop trigger account_deletions_seal on private.account_deletions;
drop function private.seal_with_first_plan();

create or replace function public.compare_account_records(p_supabase text[], p_second text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ahead integer;
  v_unknown integer;
  v_missing integer := 0;
  v_more integer;
  v_strange integer;
  v_remove jsonb;
  v_sealed boolean;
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

  -- A database is sealed by its first comparison, if the stores hold nothing about a deletion but what it says itself: nothing newer, and no other version either.
  -- Otherwise it is an older one, or it has a past that nobody can tell from the names. Then only the step after a restore makes the seal.
  select count(*) into v_unknown from pg_temp.record_files f
   where f.kind = 'deletion' and not exists (select 1 from private.account_records() r where r.kind = f.kind and r.user_sha256 = f.user_sha256 and r.version = f.version);
  if v_ahead = 0 and v_unknown = 0 and not exists (select 1 from private.database_seal s) and not exists (select 1 from private.account_deletions d) then perform private.seal_database(); end if;
  v_sealed := private.database_is_sealed();

  select jsonb_build_object('supabase', coalesce(jsonb_agg(f.name) filter (where f.store = 'supabase'), '[]'::jsonb), 'second', coalesce(jsonb_agg(f.name) filter (where f.store = 'second'), '[]'::jsonb)) into v_remove
    from pg_temp.record_files f join private.account_records() r on r.kind = f.kind and r.user_sha256 = f.user_sha256
   where v_ahead = 0 and v_sealed and (r.is_over or (f.version < r.version and r.written_at is not null));

  -- A record that is over leaves the database last, once no store has it.
  if v_ahead = 0 and v_sealed then
    delete from private.deletion_records d using private.account_records() r where r.kind = 'deletion' and r.user_sha256 = d.user_sha256 and r.is_over
      and not exists (select 1 from pg_temp.record_files f where f.kind = r.kind and f.user_sha256 = r.user_sha256);
    delete from private.suspension_records d using private.account_records() r where r.kind = 'suspension' and r.user_sha256 = d.user_sha256 and r.is_over
      and not exists (select 1 from pg_temp.record_files f where f.kind = r.kind and f.user_sha256 = r.user_sha256);
  end if;

  if v_ahead > 0 then
    perform private.record_problem('behind');
  elsif not v_sealed then
    perform private.record_problem('restored');
  else
    update private.account_record_check c set agreed = v_missing = 0, problem = null, since = null where c.id;
  end if;
  update private.account_record_check c set compared_at = now() where c.id;
  return jsonb_build_object('ahead', v_ahead, 'missing', v_missing, 'strange', v_strange, 'remove', v_remove);
end;
$$;

-- ---- After a restored backup ----------------------------------------------------------------------------------------------------------------

create or replace function private.reapply_account_records(p_records jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_one record;
  v_id uuid;
  v_locked timestamp with time zone;
  v_deleted integer := 0;
  v_planned integer := 0;
  v_kept integer := 0;
  v_suspended integer := 0;
  v_lifted integer := 0;
  v_held integer := 0;
  v_administrators integer := 0;
  v_started timestamp with time zone := clock_timestamp();
begin
  if jsonb_typeof(p_records) is distinct from 'array' then raise exception using errcode = '22023', message = 'A list of records is needed.'; end if;
  if exists (select 1 from jsonb_to_recordset(p_records) r (kind text, user_sha256 text, state text, by_member boolean, due_at timestamp with time zone, noted_at timestamp with time zone)
              where r.noted_at is null or r.user_sha256 is null or r.user_sha256 !~ '^[0-9a-f]{64}$' or not coalesce(
                (r.kind = 'deletion' and r.by_member is not null and (r.state in ('stopped', 'done') or (r.state = 'planned' and r.due_at is not null))) or (r.kind = 'suspension' and r.state in ('suspended', 'lifted')), false)) then
    raise exception using errcode = '22023', message = 'A record cannot be read. Nothing was changed.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('show_tracker.member_removal', 0));
  -- A deletion is final. Where the list or this database has something else about the same account that is not earlier, a person has to decide.
  if exists (
    with every_record as (
      select x.user_sha256, x.state, x.noted_at from jsonb_to_recordset(p_records) x (kind text, user_sha256 text, state text, noted_at timestamp with time zone) where x.kind = 'deletion'
      union all select d.user_sha256, d.state, d.noted_at from private.deletion_records d)
    select 1 from every_record e join every_record o on o.user_sha256 = e.user_sha256 and o.noted_at >= e.noted_at where e.state = 'done' and o.state <> 'done') then
    raise exception using errcode = '22023', message = 'An account was deleted, and a later record says it was not. Nothing was changed.';
  end if;
  -- Whoever restores turns them on again, once everything is settled.
  update private.account_functions f set is_on = false where f.is_on;
  -- Sessions and codes of the backup are over: also one that was signed out since, or belonged to somebody with an older password.
  delete from auth.sessions s where s.id is not null;
  update private.account_codes c set expires_at = least(c.expires_at, now()), pass_until = case when c.pass_until is null then null else least(c.pass_until, now()) end where c.expires_at > now() or c.pass_until > now();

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
          restored_at = null, reviewed_at = null, reviewed_by = null,
          reason = case when excluded.by_member then null else coalesce(private.account_deletions.reason, excluded.reason) end,
          feedback = case when excluded.by_member then private.account_deletions.feedback end;
      update auth.users u set raw_app_meta_data = coalesce(u.raw_app_meta_data, '{}'::jsonb) || '{"account": "leaving"}'::jsonb where u.id = v_id;
      perform private.end_sessions(v_id);
      v_planned := v_planned + 1;
    elsif v_one.state = 'suspended' then
      insert into private.account_suspensions (user_id, suspended_at, reason, locked_until)
        values (v_id, v_one.noted_at, 'Suspended before a backup was restored.', (select u.banned_until from auth.users u where u.id = v_id and u.banned_until > now())) on conflict (user_id) do nothing;
      continue when not found;
      update auth.users u set banned_until = now() + interval '100 years' where u.id = v_id;
      perform private.end_sessions(v_id);
      v_suspended := v_suspended + 1;
    else
      delete from private.account_suspensions s where s.user_id = v_id returning s.locked_until into v_locked;
      continue when not found;
      update auth.users u set banned_until = case when v_locked > now() then v_locked end where u.id = v_id;
      perform private.end_sessions(v_id);
      update private.account_codes c set expires_at = now(), pass_until = case when c.pass_until is null then null else now() end where c.user_id = v_id and c.action = 'appeal';
      perform private.close_appeals(v_id, 'suspension', 'Your suspension was lifted.');
      v_lifted := v_lifted + 1;
    end if;
  end loop;

  -- The step itself is no decision: a suspension it repeated keeps the time of the decision. So a record that turns up later, of something that was not copied
  -- in time, still counts when this is run again with it.
  update private.suspension_records k set noted_at = r.noted_at, written_at = null
    from (select distinct on (x.user_sha256) x.* from jsonb_to_recordset(p_records) x (kind text, user_sha256 text, state text, noted_at timestamp with time zone)
           where x.kind = 'suspension' order by x.user_sha256, x.noted_at desc, array_position(array['suspended', 'lifted'], x.state)) r
   where k.user_sha256 = r.user_sha256 and k.state = r.state and k.noted_at >= v_started and r.noted_at < v_started;

  -- Every deletion that is planned waits for an administrator. The member may have kept the account in the hours nobody has a record of, and no date can know that.
  update private.account_deletions d set restored_at = clock_timestamp(), review_told_at = null, reminded_at = null, reminder_fails = 0, failed_at = null, failure = null
   where private.deletion_held(d.user_id) is distinct from 'restored';
  get diagnostics v_held = row_count;

  -- The stores beside a restored database may be new and empty: every record is copied again, and nothing is deleted before that.
  update private.deletion_records r set written_at = null where r.written_at is not null;
  update private.suspension_records r set written_at = null where r.written_at is not null;
  update private.account_record_check c set agreed = false, compared_at = null, problem = null, since = null where c.id;
  perform private.seal_database();
  return jsonb_build_object('deleted', v_deleted, 'planned_again', v_planned, 'kept', v_kept, 'suspended_again', v_suspended, 'lifted_again', v_lifted, 'on_hold', v_held, 'administrators_left', v_administrators);
end;
$$;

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

