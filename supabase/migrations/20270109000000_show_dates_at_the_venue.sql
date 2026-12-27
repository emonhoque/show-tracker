-- MIG-126 (V2.2.6, FT-0404): a concert's year is its year at the venue.
--
-- Recap's year list (started_show_years, MIG-086) named the America/New_York year of each start. A show now belongs to the date at its venue
-- everywhere (lib/show-calendar.ts showDay), so 10 PM on New Year's Eve in Los Angeles opens the old year and not the new one.
-- private.show_zone is the database's half of that rule: the venue's zone when it is a Region/City name, otherwise America/New_York, exactly as
-- isCalendarTimeZone decides in the application. A show without a venue record, and one whose venue has no zone, stay in New York.
--
-- Compatibility: the previous application reads the same list; only a show around New Year in another zone can move a year.
-- Rollback: recreate started_show_years from 20270103000100_baseline_r2_logic.sql, then drop function private.show_zone(text).
begin;

create function private.show_zone(p_venue_zone text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case when p_venue_zone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){1,2}$' then p_venue_zone else 'America/New_York' end
$function$;
comment on function private.show_zone(text) is
  'MIG-126: the zone a show''s date is read in: its venue''s, or America/New_York when the venue has none.';
revoke all on function private.show_zone(text) from public, anon, authenticated, service_role;
grant execute on function private.show_zone(text) to authenticated, service_role;

create or replace function public.started_show_years(p_before timestamp with time zone)
 returns setof integer
 language sql
 stable
 set search_path to ''
as $function$
  select distinct extract(year from s.date_time at time zone private.show_zone(v.time_zone))::integer as year
    from public.shows s
    left join public.venues v on v.id = s.venue_id
   where s.date_time < p_before
   order by year desc
$function$;
comment on function public.started_show_years(p_before timestamp with time zone) is
  'MIG-086, MIG-126: distinct years, at the venue, of the shows that started before p_before, newest first, as the caller can see them (security invoker). Recap''s year list.';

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
