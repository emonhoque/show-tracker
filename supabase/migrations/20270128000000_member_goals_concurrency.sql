-- MIG-191 (V2.3.9).
--
-- DR-560, point 2: serialize concurrent goal insertions per member so at most 12 goals are kept under READ COMMITTED.
-- Runs as the inserting member (SECURITY INVOKER, RLS: own rows only), matching private.limit_companion_checklist().
-- Compatibility: safe replacement; application behaviour is unchanged except removing the >12 concurrent insert race.
-- Rollback: restore private.member_goals_guard() without pg_advisory_xact_lock from baseline r2 logic.
begin;
set local lock_timeout = '5s';

create or replace function private.member_goals_guard()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  if tg_op = 'INSERT' then
    -- Two concurrent requests for the same member serialize before counting so the 12-goal cap holds under READ COMMITTED.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('member_goals:' || new.user_id::text, 0));
    if (select count(*) from public.member_goals g where g.user_id = new.user_id) >= 12 then
      raise exception using errcode = '23514', message = 'You can keep at most 12 goals.';
    end if;
    new.celebrated_at := null;
    return new;
  end if;
  if old.celebrated_at is not null and new.celebrated_at is distinct from old.celebrated_at then
    if new.celebrated_at is not null
       or (new.kind, new.target, new.artist_id, new.period_kind, new.period_start, new.period_end)
          is not distinct from (old.kind, old.target, old.artist_id, old.period_kind, old.period_start, old.period_end) then
      raise exception using errcode = '23514', message = 'A celebration is acknowledged once.';
    end if;
  end if;
  return new;
end;
$function$;
comment on function private.member_goals_guard() is
  'BEFORE INSERT OR UPDATE trigger on public.member_goals: serializes per-member inserts via pg_advisory_xact_lock, enforces the 12-goal cap, and protects claimed celebrations.';
revoke all on function private.member_goals_guard() from public, anon, authenticated, service_role;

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
