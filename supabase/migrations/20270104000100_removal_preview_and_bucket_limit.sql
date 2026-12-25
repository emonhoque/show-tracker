-- MIG-110 (V2.2.1): a new notification no longer blocks a member removal, and the limit of 200 bucket list artists holds (DR-485).
--
-- M1: private.member_removal_digest covered the counts of also_removed, rows that only go with the account through cascading foreign
-- keys (notifications and push devices among them). Any new notification before the administrator confirmed made the preview stale.
-- The digest now leaves also_removed out; the preview still shows it, and everything the removal itself deletes, detaches, releases,
-- retires or anonymises is still compared.
--
-- S4: the limit was checked only by the route, so simultaneous or direct requests could pass it. The database now refuses the entry
-- (23514), one insert per member at a time.
--
-- Compatibility: a preview made before this migration and confirmed after it is answered "changed after the preview" once. The
-- previous application answers a refused 201st artist as it answers any database error.
-- Rollback: restore the function from 20261231160000; drop the trigger and its function.
begin;

create or replace function private.member_removal_digest(p_plan jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to((p_plan - 'also_removed')::text, 'UTF8')), 'hex')
$$;

create function private.artist_bucket_list_limit() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('artist_bucket_list:' || new.user_id::text, 0));
  -- An artist already listed adds nothing: the primary key answers that.
  if (select count(*) from public.artist_bucket_list b where b.user_id = new.user_id) >= 200
     and not exists (select 1 from public.artist_bucket_list b where b.user_id = new.user_id and b.artist_id = new.artist_id) then
    raise exception using errcode = '23514', message = 'Your bucket list is full (200 artists).';
  end if;
  return new;
end;
$$;
revoke all on function private.artist_bucket_list_limit() from public, anon, authenticated, service_role;
create trigger artist_bucket_list_limit before insert on public.artist_bucket_list
  for each row execute function private.artist_bucket_list_limit();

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
