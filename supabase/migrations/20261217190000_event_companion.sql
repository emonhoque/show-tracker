-- Show Tracker V2 · event companion foundation (FT-0171) for Concert Day Mode (FT-0172), the readiness checklist (FT-0173)
-- and Festival Mode (FT-0174)
--
-- Before: a show has one start instant (shows.date_time) and a lineup (show_lineup), but no doors time, set times, stages or
-- day-of information, and members have nowhere to plan a festival day or prepare for a show.
-- After, four tables, each with one job:
--
-- 1. public.show_schedule_items: the published timetable of one show (a festival day is one show): doors, sets and other
--    timed entries ("Last entry", "Curfew"), each with an optional stage and end. A set may name the lineup entry it is for;
--    the label keeps the billed name, so removing the entry from the lineup leaves the time in place. Nothing is required:
--    a show without items simply has no published timetable (administrators never invent set times). Members read it;
--    administrators write it through save_show_schedule, which keeps the ids of unchanged items so members' plans survive an
--    edit.
-- 2. public.show_companion: the day-of information of one show ("Know before you go": bag and ID policy, entry, parking,
--    transit notes) and an administrator's switch that hides the show's companion. Members read; administrators write
--    through save_show_companion.
-- 3. public.companion_set_picks: which sets a member plans to see. PLANNED attendance only: it is never attendance, never
--    counted as a show, and never read by statistics, Recap or badges (DEC-117 stands: the rsvps row is the single source of
--    attendance; artist selections stay in show_attendance_entries). Members see each other's plans, as they see RSVPs.
-- 4. public.companion_checklist_items: a member's own optional readiness checklist for a show or a festival (group). Owner
--    only. The ticket item is derived from the existing ticket record and is never stored here.
--
-- The lifecycle (when a companion opens and closes) is computed by the application from shows.date_time and these items; no
-- state column is added to shows, so the Discord bot's dependency on shows and rsvps is untouched.
--
-- Privileges (DATABASE §2, DEC-081): every object is revoked from PUBLIC and the API roles before its minimal grant; RLS is
-- on with policies gated on private.is_member(); writes to administrator tables need private.is_admin(). Both functions are
-- SECURITY INVOKER, so these policies decide every write. Nothing is granted to anon or service_role.
--
-- Compatibility: new objects only. The application in production reads none of them.

-- One transaction: a failure leaves nothing applied.
begin;

-- 1. Published timetable -------------------------------------------------------------------------------------------------

create table public.show_schedule_items (
  id         uuid primary key default gen_random_uuid(),
  show_id    uuid not null references public.shows (id) on delete cascade,
  kind       text not null,
  label      text not null,
  entry_id   uuid,
  stage      text,
  starts_at  timestamp with time zone not null,
  ends_at    timestamp with time zone,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint show_schedule_items_kind_check check (kind in ('doors', 'set', 'other')),
  constraint show_schedule_items_label_length check (label = btrim(label) and char_length(label) between 1 and 200),
  constraint show_schedule_items_stage_length check (stage is null or (stage = btrim(stage) and char_length(stage) between 1 and 80)),
  constraint show_schedule_items_entry_only_sets check (entry_id is null or kind = 'set'),
  constraint show_schedule_items_ends_after_start check (ends_at is null or ends_at > starts_at),
  constraint show_schedule_items_duration check (ends_at is null or ends_at - starts_at <= interval '24 hours'),
  constraint show_schedule_items_entry_fkey foreign key (show_id, entry_id)
    references public.show_lineup (show_id, id) on delete set null (entry_id)
);
create index show_schedule_items_show_start on public.show_schedule_items (show_id, starts_at);
comment on table public.show_schedule_items is
  'Published timetable of one show (event companion, FT-0171): doors, sets and other timed entries, optional stage and end. Optional: no rows means no published times. Administrators write through save_show_schedule.';
comment on column public.show_schedule_items.entry_id is
  'The lineup entry a set is for (show_lineup.id of the same show), or null. Removing the entry keeps the item and its label.';
comment on column public.show_schedule_items.stage is
  'Free-text stage name as published (festivals); null when the show has one stage or the organizer gives none.';

create trigger update_show_schedule_items_updated_at before update on public.show_schedule_items
  for each row execute function public.update_updated_at_column();

alter table public.show_schedule_items enable row level security;
revoke all on table public.show_schedule_items from public, anon, authenticated, service_role;
grant select, delete on table public.show_schedule_items to authenticated;
grant insert (show_id, kind, label, entry_id, stage, starts_at, ends_at),
      update (kind, label, entry_id, stage, starts_at, ends_at)
  on table public.show_schedule_items to authenticated;

create policy show_schedule_items_select_members on public.show_schedule_items
  for select to authenticated using ((select private.is_member()));
create policy show_schedule_items_insert_admins on public.show_schedule_items
  for insert to authenticated with check ((select private.is_member()) and (select private.is_admin()));
create policy show_schedule_items_update_admins on public.show_schedule_items
  for update to authenticated
  using ((select private.is_member()) and (select private.is_admin()))
  with check ((select private.is_member()) and (select private.is_admin()));
create policy show_schedule_items_delete_admins on public.show_schedule_items
  for delete to authenticated using ((select private.is_member()) and (select private.is_admin()));

-- 2. Day-of information --------------------------------------------------------------------------------------------------

create table public.show_companion (
  show_id    uuid primary key references public.shows (id) on delete cascade,
  details    text,
  hidden     boolean not null default false,
  updated_at timestamp with time zone not null default now(),
  constraint show_companion_details_length check (details is null or (details = btrim(details) and char_length(details) between 1 and 2000))
);
comment on table public.show_companion is
  'Day-of information for one show (event companion, FT-0171): administrator-written "Know before you go" text and a switch that hides the show''s companion. No row: no details, not hidden.';

create trigger update_show_companion_updated_at before update on public.show_companion
  for each row execute function public.update_updated_at_column();

alter table public.show_companion enable row level security;
revoke all on table public.show_companion from public, anon, authenticated, service_role;
grant select on table public.show_companion to authenticated;
grant insert (show_id, details, hidden), update (details, hidden) on table public.show_companion to authenticated;

create policy show_companion_select_members on public.show_companion
  for select to authenticated using ((select private.is_member()));
create policy show_companion_insert_admins on public.show_companion
  for insert to authenticated with check ((select private.is_member()) and (select private.is_admin()));
create policy show_companion_update_admins on public.show_companion
  for update to authenticated
  using ((select private.is_member()) and (select private.is_admin()))
  with check ((select private.is_member()) and (select private.is_admin()));

-- 3. Planned sets --------------------------------------------------------------------------------------------------------

create table public.companion_set_picks (
  user_id    uuid not null references auth.users (id) on delete cascade,
  item_id    uuid not null references public.show_schedule_items (id) on delete cascade,
  created_at timestamp with time zone not null default now(),
  constraint companion_set_picks_pkey primary key (user_id, item_id)
);
create index companion_set_picks_item on public.companion_set_picks (item_id);
comment on table public.companion_set_picks is
  'Sets a member plans to see (Festival Mode, FT-0174). Planned attendance only: never attendance, never a show, never counted by statistics, Recap or badges (DEC-117). Visible to members, like RSVPs.';

alter table public.companion_set_picks enable row level security;
revoke all on table public.companion_set_picks from public, anon, authenticated, service_role;
grant select, delete on table public.companion_set_picks to authenticated;
grant insert (user_id, item_id) on table public.companion_set_picks to authenticated;

create policy companion_set_picks_select_members on public.companion_set_picks
  for select to authenticated using ((select private.is_member()));
create policy companion_set_picks_insert_own on public.companion_set_picks
  for insert to authenticated
  with check (
    user_id = (select auth.uid()) and (select private.is_member())
    and exists (select 1 from public.show_schedule_items i where i.id = item_id and i.kind = 'set')
  );
create policy companion_set_picks_delete_own on public.companion_set_picks
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

-- 4. Readiness checklist -------------------------------------------------------------------------------------------------

create table public.companion_checklist_items (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  show_id    uuid references public.shows (id) on delete cascade,
  series_id  uuid references public.show_series (id) on delete cascade,
  builtin    text,
  label      text,
  done       boolean not null default false,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint companion_checklist_items_one_event check (num_nonnulls(show_id, series_id) = 1),
  constraint companion_checklist_items_builtin_check check (builtin is null or builtin in ('transport', 'policies', 'essentials')),
  constraint companion_checklist_items_builtin_or_label check ((builtin is null) <> (label is null)),
  constraint companion_checklist_items_label_length check (label is null or (label = btrim(label) and char_length(label) between 1 and 120))
);
create unique index companion_checklist_items_builtin_show
  on public.companion_checklist_items (user_id, show_id, builtin) where builtin is not null and show_id is not null;
create unique index companion_checklist_items_builtin_series
  on public.companion_checklist_items (user_id, series_id, builtin) where builtin is not null and series_id is not null;
create index companion_checklist_items_user_show on public.companion_checklist_items (user_id, show_id);
create index companion_checklist_items_user_series on public.companion_checklist_items (user_id, series_id);
comment on table public.companion_checklist_items is
  'A member''s own optional readiness checklist for a show or a festival group (FT-0173): checked built-in items and custom reminders. Owner only. The ticket item is derived from the ticket record, never stored here.';

create trigger update_companion_checklist_items_updated_at before update on public.companion_checklist_items
  for each row execute function public.update_updated_at_column();

alter table public.companion_checklist_items enable row level security;
revoke all on table public.companion_checklist_items from public, anon, authenticated, service_role;
grant select, delete on table public.companion_checklist_items to authenticated;
grant insert (user_id, show_id, series_id, builtin, label, done), update (done)
  on table public.companion_checklist_items to authenticated;

create policy companion_checklist_items_select_own on public.companion_checklist_items
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy companion_checklist_items_insert_own on public.companion_checklist_items
  for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy companion_checklist_items_update_own on public.companion_checklist_items
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy companion_checklist_items_delete_own on public.companion_checklist_items
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

-- At most 20 reminders of a member's own per show or festival. Concurrent inserts for one member and event wait on one
-- transaction lock, so two requests at once cannot both pass the count. Runs as the inserting member (RLS: own rows only).
create function private.limit_companion_checklist() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.builtin is not null then
    return new;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('companion_checklist:' || new.user_id::text || ':' || coalesce(new.show_id, new.series_id)::text, 0));
  if (select count(*) from public.companion_checklist_items c
       where c.user_id = new.user_id and c.builtin is null
         and c.show_id is not distinct from new.show_id and c.series_id is not distinct from new.series_id) >= 20 then
    raise exception using errcode = '22023', hint = 'companion', message = 'You can add up to 20 reminders.';
  end if;
  return new;
end;
$$;
revoke all on function private.limit_companion_checklist() from public, anon, authenticated, service_role;
create trigger limit_companion_checklist before insert on public.companion_checklist_items
  for each row execute function private.limit_companion_checklist();

-- 5. Administrator writes ------------------------------------------------------------------------------------------------

-- Replaces the timetable of one show with p_items, an array of {id?, kind, label, entry_id?, stage?, starts_at, ends_at?}.
-- An item with an id updates that item (so members' picks of it survive); an item without one is new. Of the items the
-- editor loaded (p_known_ids), those no longer listed are deleted; an item another administrator added meanwhile is kept.
-- Times must lie within 24 hours before and 36 hours after the show's start (a festival day running past midnight fits).
create function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[] default '{}')
returns integer
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_start timestamp with time zone;
  v_item jsonb;
  v_id uuid;
  v_kind text;
  v_label text;
  v_stage text;
  v_entry uuid;
  v_starts timestamp with time zone;
  v_ends timestamp with time zone;
  v_kept uuid[] := '{}';
  v_seen uuid[] := '{}';
  v_old_kind text;
  v_old_entry uuid;
  v_new_id uuid;
begin
  if not (select private.is_member()) or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change a schedule.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception using errcode = '22023', hint = 'companion', message = 'The schedule must be a list.';
  end if;
  if jsonb_array_length(p_items) > 300 then
    raise exception using errcode = '22023', hint = 'companion', message = 'A schedule can list at most 300 entries.';
  end if;

  -- Proves the show exists and serializes concurrent saves of one schedule.
  select s.date_time into v_start from public.shows s where s.id = p_show_id for no key update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_items) with ordinality as e(value, ord) order by e.ord loop
    if jsonb_typeof(v_item) <> 'object' then
      raise exception using errcode = '22023', hint = 'companion', message = 'Each schedule entry must be an object.';
    end if;
    v_kind := v_item ->> 'kind';
    if v_kind is null or v_kind not in ('doors', 'set', 'other') then
      raise exception using errcode = '22023', hint = 'companion', message = 'Each entry needs a type: doors, set or other.';
    end if;
    v_label := btrim(coalesce(v_item ->> 'label', ''));
    if char_length(v_label) not between 1 and 200 then
      raise exception using errcode = '22023', hint = 'companion', message = 'Each entry needs a name of 1 to 200 characters.';
    end if;
    v_stage := nullif(btrim(coalesce(v_item ->> 'stage', '')), '');
    if v_stage is not null and char_length(v_stage) > 80 then
      raise exception using errcode = '22023', hint = 'companion', message = 'A stage name can be at most 80 characters.';
    end if;
    v_entry := nullif(v_item ->> 'entry_id', '')::uuid;
    if v_entry is not null and v_kind <> 'set' then
      raise exception using errcode = '22023', hint = 'companion', message = 'Only a set can name a lineup artist.';
    end if;
    if v_entry is not null and not exists (select 1 from public.show_lineup l where l.show_id = p_show_id and l.id = v_entry) then
      raise exception using errcode = 'PT409', hint = 'companion', message = 'The lineup changed since you opened the schedule. Reload and try again.';
    end if;
    v_starts := (v_item ->> 'starts_at')::timestamp with time zone;
    v_ends := nullif(v_item ->> 'ends_at', '')::timestamp with time zone;
    if v_starts is null then
      raise exception using errcode = '22023', hint = 'companion', message = 'Each entry needs a start time.';
    end if;
    if v_starts < v_start - interval '24 hours' or v_starts > v_start + interval '36 hours' then
      raise exception using errcode = '22023', hint = 'companion', message = 'Schedule times must be within a day of the show.';
    end if;
    if v_ends is not null and (v_ends <= v_starts or v_ends - v_starts > interval '24 hours') then
      raise exception using errcode = '22023', hint = 'companion', message = 'An end time must be after its start and within 24 hours of it.';
    end if;

    v_id := nullif(v_item ->> 'id', '')::uuid;
    if v_id is not null then
      if v_id = any (v_seen) then
        raise exception using errcode = '22023', hint = 'companion', message = 'A schedule entry was sent twice.';
      end if;
      select i.kind, i.entry_id into v_old_kind, v_old_entry
        from public.show_schedule_items i where i.id = v_id and i.show_id = p_show_id for update;
      if not found then
        raise exception using errcode = 'PT409', hint = 'companion', message = 'The schedule changed since you opened it. Reload and try again.';
      end if;
      if v_old_kind = 'set' and (v_kind <> 'set' or (v_old_entry is not null and v_old_entry is distinct from v_entry)) then
        -- A different act, or no longer a set: members planned the old one, so it is replaced and their plans go with it
        -- (the cascade), instead of silently pointing at something they did not choose.
        delete from public.show_schedule_items i where i.id = v_id;
        insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at, ends_at)
        values (p_show_id, v_kind, v_label, v_entry, v_stage, v_starts, v_ends)
        returning id into v_new_id;
        v_seen := v_seen || v_id;
        v_id := v_new_id;
      else
        update public.show_schedule_items i
           set kind = v_kind, label = v_label, entry_id = v_entry, stage = v_stage, starts_at = v_starts, ends_at = v_ends
         where i.id = v_id
           and (i.kind, i.label, i.entry_id, i.stage, i.starts_at, i.ends_at)
               is distinct from (v_kind, v_label, v_entry, v_stage, v_starts, v_ends);
      end if;
    else
      insert into public.show_schedule_items (show_id, kind, label, entry_id, stage, starts_at, ends_at)
      values (p_show_id, v_kind, v_label, v_entry, v_stage, v_starts, v_ends)
      returning id into v_id;
    end if;
    v_seen := v_seen || v_id;
    v_kept := v_kept || v_id;
  end loop;

  delete from public.show_schedule_items i
   where i.show_id = p_show_id and i.id = any (coalesce(p_known_ids, '{}')) and not (i.id = any (v_kept));

  return cardinality(v_kept);
end;
$$;
comment on function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[]) is
  'Administrators: replaces one show''s published timetable, keeping item ids (and members'' picks) for edited items and deleting only loaded items that were removed. SECURITY INVOKER: grants and RLS apply. Returns the number of items kept.';

-- Saves the day-of information of one show. Blank details are stored as none.
create function public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean)
returns void
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
begin
  if not (select private.is_member()) or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change day-of information.';
  end if;
  if p_hidden is null then
    raise exception using errcode = '22023', hint = 'companion', message = 'Choose whether the companion is hidden.';
  end if;
  if v_details is not null and char_length(v_details) > 2000 then
    raise exception using errcode = '22023', hint = 'companion', message = 'Day-of information can be at most 2,000 characters.';
  end if;
  if not exists (select 1 from public.shows s where s.id = p_show_id) then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;
  insert into public.show_companion as c (show_id, details, hidden)
  values (p_show_id, v_details, p_hidden)
  on conflict (show_id) do update set details = excluded.details, hidden = excluded.hidden;
end;
$$;
comment on function public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean) is
  'Administrators: saves one show''s day-of information and whether its companion is hidden. SECURITY INVOKER: grants and RLS apply.';

revoke all on function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[]),
  public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[]),
  public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean)
  to authenticated;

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
