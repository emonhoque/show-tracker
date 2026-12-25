-- MIG-095 (WS-J refinements, DEC-747): goals can be edited.
begin;

-- Goals: the Create goal form also edits. The kind, target, artist and period become updatable. A claimed celebration is still
-- never reset or moved by itself; it may be cleared only in the same update that changes what the goal counts, so a goal that
-- is changed to something not yet reached can be celebrated when it is reached.
create or replace function private.member_goals_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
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
$$;

grant update (kind, target, artist_id, period_kind, period_start, period_end) on table public.member_goals to authenticated;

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
