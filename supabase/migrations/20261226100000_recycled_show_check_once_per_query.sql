-- Show Tracker V2 · recycled-show row security: check the recycling bin once per query, not once per row (MIG-085)
--
-- Why (measured, local throwaway stack, 264 shows and 5,105 RSVPs, signed in as a member): every table that holds a show_id has a
-- restrictive policy `not private.show_is_recycled(show_id)` (MIG-077 recycling bin, MIG-082 for show_schedule_edits). That function is
-- SECURITY DEFINER, so the planner can never inline it, and it starts with `(select private.is_member())`, which inside a function is
-- evaluated on every call: a profile lookup, an auth.users lookup and a SHA-256 over the account consolidations, for every row read.
-- About 0.45 ms per row: `select count(*) from rsvps` took 2,272 ms, `show_lineup` 323 ms, and each 1,000-row page of the Shows list's
-- RSVP read about 1 s (twice, because the paged reader also asks for an exact count). The cost grows with every row in every one of the
-- thirteen tables below, on every page that reads them.
--
-- What changes:
--   1. private.recycled_show_ids(): the ids of the shows in the recycling bin, as one array, for a member; an empty array for anyone
--      else. It is the old function's question asked once for all shows: is_member() AND recycled. SECURITY DEFINER for the same
--      reason as show_is_recycled (members cannot see a recycled show's row, so an invoker could not find it); it reads only ids of
--      recycled shows, has its own membership check and a fixed search_path. Executable by authenticated only, like the helper it
--      stands beside (private is not exposed through the Data API).
--   2. Each hide_recycled_show policy now reads `not coalesce(show_id = any ((select private.recycled_show_ids())::uuid[]), false)`.
--      The `(select ...)` is an InitPlan: evaluated once per statement, then each row is an array membership test.
--      Same answer as before for every row and caller:
--        member, live show        old: not (true and false) = true    new: not (id in []) or not (id in bin) = true
--        member, recycled show    old: not (true and true)  = false   new: not (id in bin) = false
--        non-member (any show)    old: not (false and ...)  = true    new: array is empty, so true
--        show_id null (none of these columns allow it, kept for safety)  old: exists finds nothing, so true; new: coalesce, so true
--      The policies keep their names, commands, roles and WITH CHECK (true); only USING changes. ALTER POLICY takes a brief lock on each
--      table; no table is rewritten and no data changes.
--   3. private.show_is_recycled(uuid) stays exactly as it is (nothing else calls it after this file; it is kept so that an older
--      deployment or a rollback of this file's policies keeps working). companion_set_picks keeps its own policy (it has no show_id and
--      already follows the schedule item's visibility).
--
-- Measured with this change applied in a rolled-back transaction on the same data: count(*) over rsvps 2,272 ms -> 4.7 ms; over
-- show_lineup 323 ms -> 1.4 ms; identical row counts.
--
-- Compatibility: the application does not change with this file and does not depend on it; it only reads faster. The Discord bot reads
-- rsvps and shows through the service role, which these policies (to authenticated) never applied to.
-- Rollback: a forward migration that restores `using (not private.show_is_recycled(show_id))` on the same thirteen policies.
-- Roll forward only. A second application fails at "create function".

begin;

create function private.recycled_show_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  -- The old helper's question for every show at once: a non-member gets nothing (every table policy refuses them already).
  select case when private.is_member()
    then coalesce((select array_agg(s.id) from public.shows s where s.recycled_at is not null), '{}'::uuid[])
    else '{}'::uuid[]
  end
$$;

comment on function private.recycled_show_ids() is
  'MIG-085: ids of the shows in the recycling bin, for a member (empty for anyone else). Read once per statement by the hide_recycled_show policies.';

revoke all on function private.recycled_show_ids() from public, anon, authenticated, service_role;
grant execute on function private.recycled_show_ids() to authenticated;

do $$
declare
  v_table text;
begin
  foreach v_table in array array['rsvps', 'rsvp_guests', 'show_lineup', 'show_costs', 'show_ticket_status', 'show_ticket_private',
                                 'show_attendance_selections', 'show_attendance_entries', 'show_companion', 'show_schedule_items',
                                 'companion_checklist_items', 'attendance_reviews', 'show_schedule_edits'] loop
    execute format('alter policy %I on public.%I using (not coalesce(%I.show_id = any ((select private.recycled_show_ids())::uuid[]), false))',
                   v_table || '_hide_recycled_show', v_table, v_table);
  end loop;
end;
$$;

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
