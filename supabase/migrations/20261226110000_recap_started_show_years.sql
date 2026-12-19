-- Show Tracker V2 · Recap's year list in one small read (MIG-086)
--
-- Why: the Recap of one year lists the other years a member can open. GET /api/recap built that list by reading the id and date of every
-- started show, through the member's session, in 500-row pages, each with an exact count, only to keep the distinct Eastern years. It
-- grows with the whole history (5,000 shows: ten pages and ten counts) on every Recap load, though the answer is a handful of numbers.
--
-- What changes: public.started_show_years(p_before) returns the distinct America/New_York calendar years of the shows that started
-- before p_before, newest first. It is SECURITY INVOKER: the caller's row security on public.shows applies exactly as it does to the
-- read it replaces (members see shows outside the recycling bin; anyone else sees none and gets no rows). p_before is the request's own
-- "now", as before, so a show starting later in the request is never counted. America/New_York is the one calendar for show statistics
-- (lib/show-calendar.ts SHOW_TIME_ZONE, DEC-117 follow-up), the same zone the application used to compute each year.
-- Executable by authenticated only. Nothing else changes: no table, policy or existing function.
--
-- Compatibility: an application deployed before this file does not call it. The application deployed with it calls it, so apply this
-- file before (or with) that deployment; until then that deployment's Recap answers 500 for a single year (All time does not call it).
-- Rollback: drop function public.started_show_years(timestamptz), after the application no longer calls it.
-- Roll forward only. A second application fails at "create function".

begin;

create function public.started_show_years(p_before timestamptz)
returns setof integer
language sql
stable
security invoker
set search_path = ''
as $$
  select distinct extract(year from s.date_time at time zone 'America/New_York')::integer as year
    from public.shows s
   where s.date_time < p_before
   order by year desc
$$;

comment on function public.started_show_years(timestamptz) is
  'MIG-086: distinct America/New_York years of the shows that started before p_before, newest first, as the caller can see them (security invoker). Recap''s year list.';

revoke all on function public.started_show_years(timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.started_show_years(timestamptz) to authenticated;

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
