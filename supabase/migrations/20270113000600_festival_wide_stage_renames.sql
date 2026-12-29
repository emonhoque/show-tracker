-- MIG-147 (V2.3.2, acceptance round 2). Follows MIG-146, which stays as it was applied. One new function in private, and new bodies for the
-- two rename functions of MIG-146 (same names, arguments and grants). No table, column, policy or stored row changes.
--
-- A stage renamed on one day of a festival is renamed on every day of the same edition, in the transaction that saves the day:
--   * an edition is a run of days at most three calendar days apart (lib/show-lifecycle.ts, festivalEditions); another year is never touched,
--     nor is a day in the recycling bin, nor another show of a group that is not a festival;
--   * on the other days only the stage name of an entry changes: its id, and with it plans and reminders, its times and its act stay;
--   * a name another stage of the edition has is refused unless the rename says that the two are to be combined ({from, to, join: true}).
--     Two stages may still trade names;
--   * colours go along as before: a stage that was there keeps its own, and a name leaves the map when no day of the festival uses it.
-- The writes run as the member, so the grants and policies of show_schedule_items decide them as they do for the day itself.
--
-- Rollback: run the two "create function" statements of MIG-146 again as "create or replace", then drop private.festival_edition(uuid).
begin;

create function private.festival_edition(p_show_id uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with shown as (
    select s.id, s.series_id from public.shows s where s.id = p_show_id and s.recycled_at is null
  ), days as (
    select s.id, s.date_time, (s.date_time at time zone 'America/New_York')::date as day
      from shown w
      join public.show_series g on g.id = w.series_id and g.type = 'festival'
      join public.shows s on s.series_id = g.id and s.recycled_at is null
  ), steps as (
    select d.id, d.date_time, case when d.day - lag(d.day) over (order by d.date_time, d.id) <= 3 then 0 else 1 end as opens from days d
  ), runs as (
    select t.id, sum(t.opens) over (order by t.date_time, t.id) as run from steps t
  )
  select coalesce(
    (select array_agg(r.id order by r.id) from runs r where r.run = (select m.run from runs m where m.id = p_show_id)),
    (select array[w.id] from shown w),
    '{}'::uuid[])
$function$;
comment on function private.festival_edition(uuid) is
  'The live days of the festival edition a show belongs to, in id order: days at most three calendar days apart (New York), as festivalEditions in lib/show-lifecycle.ts. A show outside a festival is alone, one that is not found gives none (MIG-147). SECURITY INVOKER.';
revoke all on function private.festival_edition(uuid) from public, anon, authenticated, service_role;
grant execute on function private.festival_edition(uuid) to authenticated;

create or replace function private.carry_stage_colors(p_show_id uuid, p_before text[], p_renames jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_series uuid;
  v_days uuid[];
  v_old jsonb;
  v_new jsonb;
  v_after text[];
  v_others text[];
  v_froms text[] := '{}';
  v_taken text[] := '{}';
  v_rename record;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a schedule.';
  end if;
  -- A day in the recycling bin is not found, as for every reader. Another day there still counts below: it may be restored with its stages.
  select s.series_id into v_series from public.shows s where s.id = p_show_id and s.recycled_at is null;
  if v_series is null then return false; end if;
  select b.stage_colors into v_old from public.festival_branding b where b.series_id = v_series for update;
  if not found or v_old = '{}'::jsonb then return false; end if;

  -- The stages of this edition now, and those of every other day of the festival: other years, and days in the recycling bin.
  v_days := private.festival_edition(p_show_id);
  select coalesce(array_agg(distinct pg_catalog.btrim(i.stage)), '{}') into v_after
    from public.show_schedule_items i where i.show_id = any (v_days) and i.stage is not null;
  select coalesce(array_agg(distinct pg_catalog.btrim(i.stage)), '{}') into v_others
    from public.show_schedule_items i join public.shows s on s.id = i.show_id
   where s.series_id = v_series and not (s.id = any (v_days)) and i.stage is not null;

  -- Only a name this edition had, whose sets now stand under a name it has.
  select coalesce(array_agg(r.value ->> 'from'), '{}') into v_froms
    from pg_catalog.jsonb_array_elements(p_renames) r
   where r.value ->> 'from' = any (p_before) and r.value ->> 'to' = any (v_after) and r.value ->> 'from' <> r.value ->> 'to';

  -- An old name leaves the map only when no day of the festival uses it any more.
  select coalesce(pg_catalog.jsonb_object_agg(c.key, c.value), '{}'::jsonb) into v_new
    from pg_catalog.jsonb_each(v_old) c
   where not (c.key = any (v_froms)) or c.key = any (v_after) or c.key = any (v_others);

  for v_rename in
    select r.value ->> 'from' as was, r.value ->> 'to' as now
      from pg_catalog.jsonb_array_elements(p_renames) with ordinality as r(value, ord)
     where r.value ->> 'from' = any (v_froms) and r.value ->> 'to' = any (v_after) and r.value ->> 'from' <> r.value ->> 'to'
     order by r.ord
  loop
    -- Read from the colours as they were, so two stages can trade names. A stage two others join takes the first one's colour.
    continue when not (v_old ? v_rename.was) or v_rename.now = any (v_taken);
    -- A stage that was there before keeps its own colour, unless its name was itself given away here; so does one of another year.
    continue when v_old ? v_rename.now
      and (v_rename.now = any (v_others) or (v_rename.now = any (p_before) and not (v_rename.now = any (v_froms))));
    v_new := v_new || pg_catalog.jsonb_build_object(v_rename.now, v_old -> v_rename.was);
    v_taken := v_taken || v_rename.now;
  end loop;

  -- The limits of the map (MIG-145): a full one keeps what it has rather than stopping the timetable from being saved.
  if v_new = v_old or (select count(*) from pg_catalog.jsonb_object_keys(v_new)) > 40 or pg_catalog.length(v_new::text) > 4000 then
    return false;
  end if;
  update public.festival_branding b set stage_colors = v_new where b.series_id = v_series;
  return true;
end;
$function$;
comment on function private.carry_stage_colors(uuid, text[], jsonb) is
  'Carries stage colours along when stages of a festival edition are renamed (MIG-146, MIG-147); p_before holds the edition''s stages before. Called only by public.save_show_schedule_renamed, in its transaction. SECURITY DEFINER because members may rename a stage and only administrators may write the branding: it can only move or drop the colour of a renamed stage.';

create or replace function public.save_show_schedule_renamed(p_show_id uuid, p_items jsonb, p_known_ids uuid[], p_renames jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_days uuid[];
  v_before text[];
  v_renames jsonb;
  v_taken text;
  v_count integer;
begin
  if p_renames is null or pg_catalog.jsonb_typeof(p_renames) <> 'array' or pg_catalog.jsonb_array_length(p_renames) > 40
     or exists (select 1 from pg_catalog.jsonb_array_elements(p_renames) r
                 where pg_catalog.jsonb_typeof(r.value) <> 'object'
                    or pg_catalog.jsonb_typeof(r.value -> 'from') is distinct from 'string' or pg_catalog.jsonb_typeof(r.value -> 'to') is distinct from 'string'
                    or pg_catalog.char_length(pg_catalog.btrim(r.value ->> 'from')) not between 1 and 80
                    or pg_catalog.char_length(pg_catalog.btrim(r.value ->> 'to')) not between 1 and 80
                    or coalesce(pg_catalog.jsonb_typeof(r.value -> 'join'), 'boolean') <> 'boolean') then
    raise exception using errcode = '22023', hint = 'companion', message = 'The renamed stages are not valid.';
  end if;
  -- Every day of the edition is held, always in the same order, before its stages are read: a save of any of them at the same moment waits.
  v_days := private.festival_edition(p_show_id);
  perform 1 from public.shows s where s.id = any (v_days) order by s.id for no key update;
  select coalesce(array_agg(distinct pg_catalog.btrim(i.stage)), '{}') into v_before
    from public.show_schedule_items i where i.show_id = any (v_days) and i.stage is not null;

  -- The renames of stages the edition has, the first one of each name.
  select coalesce(pg_catalog.jsonb_agg(n.value order by n.ord), '[]'::jsonb) into v_renames
    from (select distinct on (pg_catalog.btrim(r.value ->> 'from')) r.ord,
                 pg_catalog.jsonb_build_object('from', pg_catalog.btrim(r.value ->> 'from'), 'to', pg_catalog.btrim(r.value ->> 'to'),
                                               'join', coalesce((r.value ->> 'join')::boolean, false)) as value
            from pg_catalog.jsonb_array_elements(p_renames) with ordinality as r(value, ord)
           where pg_catalog.btrim(r.value ->> 'from') = any (v_before) and pg_catalog.btrim(r.value ->> 'from') <> pg_catalog.btrim(r.value ->> 'to')
           order by pg_catalog.btrim(r.value ->> 'from'), r.ord) n;

  -- Two stages become one only when that was asked for. A name that is itself given away here is free.
  select n.name into v_taken
    from (select r.value ->> 'to' as name, (r.value ->> 'join')::boolean as joins from pg_catalog.jsonb_array_elements(v_renames) r) n
   group by n.name
  having not bool_or(n.joins)
     and (count(*) > 1
          or (n.name = any (v_before)
              and not exists (select 1 from pg_catalog.jsonb_array_elements(v_renames) g where g.value ->> 'from' = n.name)))
   order by n.name limit 1;
  if v_taken is not null then
    raise exception using errcode = 'PT409', hint = 'companion',
      message = pg_catalog.format('"%s" is already a stage of this festival. Reload and rename again to combine the two.', v_taken);
  end if;

  v_count := public.save_show_schedule(p_show_id, p_items, p_known_ids);
  -- The edition's other days: only the name of the stage changes. All names at once, so two stages can trade theirs.
  update public.show_schedule_items i set stage = n.value ->> 'to'
    from pg_catalog.jsonb_array_elements(v_renames) n
   where i.show_id = any (v_days) and i.show_id <> p_show_id and pg_catalog.btrim(i.stage) = n.value ->> 'from';
  perform private.carry_stage_colors(p_show_id, v_before, v_renames);
  return v_count;
end;
$function$;
comment on function public.save_show_schedule_renamed(uuid, jsonb, uuid[], jsonb) is
  'Members: public.save_show_schedule for a day on which stages were renamed ([{from, to, join?}]). The renamed stages get their new name on every day of the same festival edition and keep their colour; a name another stage of the edition has is refused (PT409) unless join is true (MIG-146, MIG-147). SECURITY INVOKER: grants and RLS decide every write. Returns the number of items kept on the saved day.';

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
