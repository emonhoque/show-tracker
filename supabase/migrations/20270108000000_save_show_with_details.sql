-- V2.2.5 (DEC-946): a show, its lineup, its artists' set times and a new presale are saved in one transaction, or not at all.
--
-- Until now the show form saved the show first and its presale afterwards, and set times only in the timetable editor. This function calls
-- the present ones (save_show, save_show_checked, save_show_presale) and writes the set times itself, so every check they make still applies.
--
-- p_set_times lists only the sets the form changes:
--   { "slot": 0, "entry_id": "…", "starts_at": "…" | null, "ends_at": "…" | null, "item_id": "…" | null, "was": { "starts_at", "ends_at" } }
-- "slot" is the artist's place in p_lineup (new artists have no id yet); "entry_id" is used when the lineup itself is not sent. No starts_at
-- removes the set time. "item_id" and "was" say what the form had loaded: anything else there by now refuses the save, so another
-- member's change is never overwritten. "stage" is optional: without the key the stage stays, and the show form never sends it. Doors, other
-- entries and sets that are not listed are never touched.
--
-- SECURITY INVOKER: the member's own rights and row level security apply, as in the functions it calls.
-- Compatibility: additive; the previous application does not call it.
-- Rollback: drop function public.save_show_details(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb);
begin;

create function public.save_show_details(
  p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb, p_set_times jsonb, p_presale jsonb
)
returns public.shows
language plpgsql
set search_path = ''
as $$
declare
  v_show public.shows;
  v_time jsonb;
  v_entry uuid;
  v_name text;
  v_starts timestamp with time zone;
  v_ends timestamp with time zone;
  v_item public.show_schedule_items;
  v_stage text;
  v_seen uuid[] := '{}';
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can save a show.';
  end if;
  if p_set_times is not null and (jsonb_typeof(p_set_times) <> 'array' or jsonb_array_length(p_set_times) > 200) then
    raise exception using errcode = '22023', message = 'The set times must be a list of at most 200.';
  end if;
  if p_presale is not null and jsonb_typeof(p_presale) <> 'object' then
    raise exception using errcode = '22023', message = 'The presale must be an object.';
  end if;

  if p_show_id is null then
    v_show := public.save_show(null, p_show, p_lineup, p_lineup_revision);
  else
    v_show := public.save_show_checked(p_show_id, p_show, p_lineup, p_lineup_revision, coalesce(p_expected, '{}'::jsonb));
  end if;

  if p_set_times is not null and jsonb_array_length(p_set_times) > 0 then
    -- One writer of this timetable at a time, as in save_show_schedule.
    perform 1 from public.shows s where s.id = v_show.id for no key update;
    for v_time in select e.value from jsonb_array_elements(p_set_times) as e(value) loop
      if jsonb_typeof(v_time) <> 'object' then
        raise exception using errcode = '22023', message = 'Each set time must be an object.';
      end if;
      select l.id, l.billed_name into v_entry, v_name from (
        select l.id, l.billed_name, row_number() over (order by l.slot) - 1 as place from public.show_lineup l where l.show_id = v_show.id
      ) l where case when p_lineup is null then l.id = nullif(v_time ->> 'entry_id', '')::uuid else l.place = (v_time ->> 'slot')::integer end;
      if v_entry is null then
        raise exception using errcode = 'PT409', message = 'The lineup changed since you opened it. Reload and try again.';
      end if;
      if v_entry = any (v_seen) then
        raise exception using errcode = '22023', message = 'A set time was sent twice.';
      end if;
      v_seen := v_seen || v_entry;

      v_item := null;
      if nullif(v_time ->> 'item_id', '') is not null then
        select * into v_item from public.show_schedule_items i
         where i.id = (v_time ->> 'item_id')::uuid and i.show_id = v_show.id and i.kind = 'set' for update;
        -- An artist this save replaced leaves the item without an artist; one that names somebody else was changed by another member.
        if not found or (v_item.entry_id is not null and v_item.entry_id <> v_entry)
           or v_item.starts_at is distinct from (v_time #>> '{was,starts_at}')::timestamp with time zone
           or v_item.ends_at is distinct from nullif(v_time #>> '{was,ends_at}', '')::timestamp with time zone then
          raise exception using errcode = 'PT409', message = 'The set times changed since you opened the show. Reload them and try again.', detail = 'show_set_times_changed';
        end if;
      elsif exists (select 1 from public.show_schedule_items i where i.show_id = v_show.id and i.entry_id = v_entry) then
        raise exception using errcode = 'PT409', message = 'The set times changed since you opened the show. Reload them and try again.', detail = 'show_set_times_changed';
      end if;

      v_starts := nullif(v_time ->> 'starts_at', '')::timestamp with time zone;
      v_ends := nullif(v_time ->> 'ends_at', '')::timestamp with time zone;
      if v_starts is null then
        if v_ends is not null then
          raise exception using errcode = '22023', message = format('Enter when the set of %s starts.', v_name);
        end if;
        delete from public.show_schedule_items i where i.id = v_item.id;
        continue;
      end if;
      if v_starts < v_show.date_time - interval '24 hours' or v_starts > v_show.date_time + interval '36 hours' then
        raise exception using errcode = '22023', message = format('The set of %s must be within a day of the show.', v_name);
      end if;
      if v_ends is not null and (v_ends <= v_starts or v_ends - v_starts > interval '24 hours') then
        raise exception using errcode = '22023', message = format('The set of %s must end after it starts.', v_name);
      end if;

      v_stage := case when v_time ? 'stage' then nullif(btrim(coalesce(v_time ->> 'stage', '')), '') else v_item.stage end;
      if char_length(v_stage) > 80 then
        raise exception using errcode = '22023', message = format('The stage of %s can be at most 80 characters.', v_name);
      end if;

      if v_item.id is not null and v_item.entry_id = v_entry then
        update public.show_schedule_items i set starts_at = v_starts, ends_at = v_ends, stage = v_stage where i.id = v_item.id;
      else
        -- A different act: members planned the old one, so its set goes with their plans, as in save_show_schedule. The stage stays.
        delete from public.show_schedule_items i where i.id = v_item.id;
        insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at, ends_at)
        values (v_show.id, 'set', btrim(v_name), v_entry, v_stage, v_starts, v_ends);
      end if;
    end loop;
    if (select count(*) from public.show_schedule_items i where i.show_id = v_show.id) > 300 then
      raise exception using errcode = '22023', message = 'A schedule can list at most 300 entries.';
    end if;
  end if;

  if p_presale is not null then
    perform public.save_show_presale(v_show.id, null, p_presale ->> 'type', (p_presale ->> 'starts_at')::timestamp with time zone,
      p_presale ->> 'time_zone', p_presale ->> 'provider', p_presale ->> 'link', p_presale ->> 'code');
  end if;

  return v_show;
end;
$$;
comment on function public.save_show_details(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb) is
  'Members: saves a show with its lineup, the set times the form changed and one new presale in one transaction (V2.2.5, DEC-946). SECURITY INVOKER; the checks of save_show, save_show_checked and save_show_presale apply.';
revoke all on function public.save_show_details(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.save_show_details(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb) to authenticated;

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
