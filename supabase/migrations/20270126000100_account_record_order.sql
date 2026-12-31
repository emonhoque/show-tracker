-- PROVISIONAL, without a MIG number: the file name and the number are given when the branch is integrated.
--
-- Which records of accounts are copied next when more are waiting than one run takes (public.account_records_to_write, MIG-178). A record waits until
-- both stores have it, so while one store is missing or does not answer nothing leaves the list, and a run that always began with the oldest offered
-- the same ones every time. Now half of a run is the newest records, and the other half is drawn from all the others, so that every record gets its turn.
--
-- When a record counts as copied stays as it is (public.account_record_written), and so does everything else while all that wait fit into one run.
-- Same name, arguments, answer and grants. No row changes. The function is volatile now, because it draws.
-- Order: independent of the application. Way back: create the function again from MIG-178.
begin;
set local lock_timeout = '5s';

create or replace function public.account_records_to_write(p_limit integer default 100)
returns table (name text, record jsonb)
language sql
volatile
security definer
set search_path = ''
as $$
  with size as (
    select least(greatest(coalesce(p_limit, 100), 1), 500) as n
  ), waiting as (
    select r.*, row_number() over (order by r.noted_at desc) as newest from private.account_records() r where r.written_at is null and not r.is_over
  ), taken as (
    select w.* from waiting w order by w.newest > (select n / 2 from size), random() limit (select n from size)
  )
  select t.kind || '-' || t.user_sha256 || '-' || t.version || '.json',
         jsonb_strip_nulls(jsonb_build_object('kind', t.kind, 'user_sha256', t.user_sha256, 'state', t.state, 'by_member', t.by_member, 'due_at', t.due_at, 'noted_at', t.noted_at))
    from taken t order by t.noted_at
$$;
comment on function public.account_records_to_write(integer) is
  'Server only: records of suspensions and deletions that are not yet in both stores outside the database, and the name of the file for each. When more wait than are asked for: the newest, and some of the others in turn.';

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

