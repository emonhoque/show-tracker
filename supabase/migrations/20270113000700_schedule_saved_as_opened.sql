-- MIG-148 (V2.3.2, acceptance round 2). Follows MIG-147. Additive: one new function; no table, column, policy, stored row or existing function changes.
--
-- A timetable is saved as the editor holds it, so an editor opened before a stage was renamed would have written the old name again. The
-- editor now sends the stages it had loaded (p_opened), and nothing is saved when they are no longer true:
--   * an entry the editor loaded has another stage by now, or
--   * the save uses the name of a stage the festival edition had then and no day of it has any more.
-- Two members who edit different days, or the same day without a changed stage, are not in each other's way. The comparison is made while the
-- day is held, and a rename holds every day of its edition (MIG-147), so none can come between the check and the save.
-- The principle (send what was loaded, refuse when it changed) is that of branch fix/concurrent-show-edits; its code is not part of this.
-- The two older functions stay for callers that send nothing about what they loaded, as the application before 2.3.2 does.
--
-- Rollback: drop function public.save_show_schedule_opened(uuid, jsonb, uuid[], jsonb, jsonb).
begin;

create function public.save_show_schedule_opened(p_show_id uuid, p_items jsonb, p_known_ids uuid[], p_renames jsonb, p_opened jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_days uuid[];
  v_renames boolean;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a schedule.';
  end if;
  if p_items is null or pg_catalog.jsonb_typeof(p_items) <> 'array' or p_renames is null or pg_catalog.jsonb_typeof(p_renames) <> 'array'
     or p_opened is null or pg_catalog.jsonb_typeof(p_opened) <> 'object'
     or pg_catalog.jsonb_typeof(p_opened -> 'items') is distinct from 'array' or pg_catalog.jsonb_typeof(p_opened -> 'stages') is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_opened -> 'items') > 300 or pg_catalog.jsonb_array_length(p_opened -> 'stages') > 1000 then
    raise exception using errcode = '22023', hint = 'companion', message = 'The opened schedule is not valid.';
  end if;

  -- With a rename every day of the edition is held from the start, in the order save_show_schedule_renamed uses; otherwise this day alone.
  v_renames := pg_catalog.jsonb_array_length(p_renames) > 0;
  v_days := private.festival_edition(p_show_id);
  perform 1 from public.shows s where s.id = any (case when v_renames then v_days else array[p_show_id] end) order by s.id for no key update;

  if exists (select 1 from pg_catalog.jsonb_array_elements(p_opened -> 'items') o
               join public.show_schedule_items i on i.id = (o.value ->> 'id')::uuid and i.show_id = p_show_id
              where nullif(pg_catalog.btrim(i.stage), '') is distinct from nullif(pg_catalog.btrim(o.value ->> 'stage'), ''))
     or exists (select 1
                  from (select pg_catalog.btrim(e.value ->> 'stage') as name from pg_catalog.jsonb_array_elements(p_items) e
                        union select pg_catalog.btrim(r.value ->> 'from') from pg_catalog.jsonb_array_elements(p_renames) r) used
                 where p_opened -> 'stages' ? used.name
                   and not exists (select 1 from public.show_schedule_items i where i.show_id = any (v_days) and pg_catalog.btrim(i.stage) = used.name)) then
    raise exception using errcode = 'PT409', hint = 'companion', detail = 'schedule_stages_changed',
      message = 'Somebody renamed or changed a stage since you opened this schedule. Nothing was saved. Reload it, then make your changes again.';
  end if;

  if v_renames then return public.save_show_schedule_renamed(p_show_id, p_items, p_known_ids, p_renames); end if;
  return public.save_show_schedule(p_show_id, p_items, p_known_ids);
end;
$function$;
comment on function public.save_show_schedule_opened(uuid, jsonb, uuid[], jsonb, jsonb) is
  'Members: saves one day''s timetable through save_show_schedule, or save_show_schedule_renamed when p_renames is not empty, but only if the stages the editor had loaded are still true (p_opened: {items: [{id, stage}], stages: [names of the edition]}); otherwise PT409 with detail schedule_stages_changed and nothing is saved (MIG-148). SECURITY INVOKER: grants and RLS decide every write.';
revoke all on function public.save_show_schedule_opened(uuid, jsonb, uuid[], jsonb, jsonb) from public, anon, service_role;
grant execute on function public.save_show_schedule_opened(uuid, jsonb, uuid[], jsonb, jsonb) to authenticated;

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
