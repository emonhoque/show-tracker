-- MIG-180 (V2.3.9): the Data API answers about arrivals and guests what the application shows of them (FT-0315, FT-0320).
--
-- Why. "I'm Here" is a momentary signal: the application shows who has arrived while a show's companion is open, and drops the marks when it
-- closes. When somebody changed how many guests they bring is shown nowhere.
--
-- What.
--   public.companion_arrivals  another member's mark is readable until the show's companion closes (lib/show-lifecycle.ts, showWindow); one's own
--                              always, for the undo and for the member's export of their own data
--   public.rsvp_guests         who brings how many guests stays readable, when it changed (updated_at) does not
--
-- What does not change: no row, no write, and nothing a page shows. Going, Maybe and Not going of every member stay readable, as the show pages
-- list them. The consolidation and removal of accounts read as before (their own rights).
--
-- Compatibility: the previous application works unchanged. It never asks for the guests' time and leaves closed marks out itself.
-- Rollback: grant select on public.rsvp_guests to authenticated; alter policy companion_arrivals_select_members on public.companion_arrivals
-- using ((select private.is_member())); then drop function private.open_companion_show_ids().
begin;
set local lock_timeout = '5s';

revoke select on public.rsvp_guests from authenticated;
grant select (show_id, user_id, guests) on public.rsvp_guests to authenticated;

create function private.open_companion_show_ids()
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- The end of showWindow in lib/show-lifecycle.ts: the last published end (an entry without one counts an hour), else six hours after the start;
  -- never within the first hour, never more than 60 hours after the start; then two hours more. A postponed or cancelled show opens nothing. SECURITY DEFINER so that a policy asks once and not
  -- through the policies of two more tables; it answers ids alone, and nothing to somebody who is not a member.
  select case when private.is_member() then coalesce((
    select array_agg(s.id)
      from public.shows s
     where s.recycled_at is null and s.lifecycle_status is null
       and s.date_time > now() - interval '62 hours' and s.date_time <= now() + interval '24 hours'
       and now() < interval '2 hours' + least(s.date_time + interval '60 hours', greatest(s.date_time + interval '1 hour', coalesce(
             (select max(coalesce(i.ends_at, i.starts_at + interval '1 hour')) from public.show_schedule_items i where i.show_id = s.id and i.kind <> 'doors'),
             s.date_time + interval '6 hours')))
  ), '{}'::uuid[]) else '{}'::uuid[] end
$function$;
comment on function private.open_companion_show_ids() is
  'MIG-180: the shows whose companion has not closed yet, by the rule of lib/show-lifecycle.ts. Read by the policy of public.companion_arrivals.';

alter policy companion_arrivals_select_members on public.companion_arrivals
  using ((select private.is_member()) and (user_id = (select auth.uid()) or show_id = any ((select private.open_companion_show_ids())::uuid[])));

revoke all on function private.open_companion_show_ids() from public, anon, authenticated, service_role;
grant execute on function private.open_companion_show_ids() to authenticated;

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
