-- Show Tracker V2 · any member can add and change a show's timetable, and the page says who last did (MIG-082)
--
-- Before: only administrators could write public.show_schedule_items (the published timetable of Concert Day Mode and Festival Mode),
-- through public.save_show_schedule or directly. Nothing recorded who had changed the times, and the administrative audit log did not
-- cover the table, so a change of times left no trace.
-- After (owner decision, 2026-12-18: a small invitation-only group, and the owner cannot attend every show to add the times):
--   * Every signed-in member can insert, change and delete timetable rows (the three policies move from private.is_admin() to
--     private.is_member() alone) and save a timetable through public.save_show_schedule. Everything else the function checks is
--     unchanged: the 300-entry cap, one day around the show, a lineup entry of the same show, ids kept so members' planned sets
--     survive, and only the items the editor loaded are deleted. Day-of information ("Know before you go",
--     public.save_show_companion) stays administrator-only.
--   * public.show_schedule_edits holds, per show, who last changed its timetable and when. It is written only by the timetable row
--     trigger below (a deleted row counts as a change, so removing times is recorded too), whatever door the write came through; no API
--     role can write it. edited_by references auth.users with ON DELETE SET NULL: when the member is removed the stamp stays and the
--     person becomes "a former member" in the page. Members can read it (the page shows "Times last edited by ... on ...").
--   * The audit log now records every timetable change: entity type 'timetable', one record per show and transaction, written when the
--     transaction commits (the way the lineup is): what was added, removed and changed (name, type, stage, start and end), attributed to
--     the signed-in member by the existing private.audit_actor(). A save that changes nothing writes nothing, and the record of a show
--     that is itself being removed is dropped (the show's own record covers it). It is listed under the "Shows" record filter.
--
-- Why SECURITY DEFINER: private.audit_timetable, private.audit_timetable_close and private.audit_timetable_snapshot write or read the
-- audit tables and show_schedule_edits, which every API role is denied; they take no input from the caller beyond the trigger row, check
-- nothing the policies do not, and have a fixed empty search_path. No function here is executable by an API role. public.save_show_schedule
-- stays SECURITY INVOKER: RLS and the grants decide the write.
-- Not changed: the table's grants (a member's insert and update stay column-limited, show_id never changes), MIG-067 and MIG-068.
-- Known limit: an account consolidation or a member removal turns the stamp into "a former member"; it is not moved to the kept account.
-- Roll forward only. No backfill: existing timetables have no recorded editor, and the page shows nothing until the next change.

-- One transaction: a failure leaves nothing applied.
begin;

-- 1. Members write the timetable -------------------------------------------------------------------------------------------

drop policy show_schedule_items_insert_admins on public.show_schedule_items;
drop policy show_schedule_items_update_admins on public.show_schedule_items;
drop policy show_schedule_items_delete_admins on public.show_schedule_items;

create policy show_schedule_items_insert_members on public.show_schedule_items
  for insert to authenticated with check ((select private.is_member()));
create policy show_schedule_items_update_members on public.show_schedule_items
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));
create policy show_schedule_items_delete_members on public.show_schedule_items
  for delete to authenticated using ((select private.is_member()));

comment on table public.show_schedule_items is
  'Published timetable of one show (event companion, FT-0171): doors, sets and other timed entries, optional stage and end. Optional: no rows means no published times. Any member writes through save_show_schedule (MIG-082); every change is audited and stamped in show_schedule_edits.';

-- The timetable save: the 20261217190000 definition with one change, the gate (members, not only administrators).
create or replace function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[] default '{}')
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
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a schedule.';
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
  'Members: replaces one show''s published timetable, keeping item ids (and members'' picks) for edited items and deleting only loaded items that were removed. SECURITY INVOKER: grants and RLS apply. Returns the number of items kept. Audited and stamped by the row triggers on show_schedule_items (MIG-082).';

revoke all on function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[])
  from public, anon, authenticated, service_role;
grant execute on function public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[]) to authenticated;

-- 2. Who last changed a timetable ------------------------------------------------------------------------------------------

create table public.show_schedule_edits (
  show_id   uuid primary key references public.shows (id) on delete cascade,
  edited_by uuid references auth.users (id) on delete set null,
  edited_at timestamp with time zone not null
);
comment on table public.show_schedule_edits is
  'Who last changed one show''s timetable, and when (MIG-082). Written only by the row trigger on show_schedule_items; members read it. edited_by is null when the member was removed. No row: no change recorded yet.';

alter table public.show_schedule_edits enable row level security;
revoke all on table public.show_schedule_edits from public, anon, authenticated, service_role;
grant select on table public.show_schedule_edits to authenticated;
create policy show_schedule_edits_select_members on public.show_schedule_edits
  for select to authenticated using ((select private.is_member()));
-- The stamp of a recycled show is invisible with the show (MIG-077's rule for every table with a show_id). It has no
-- write grant, and its only writer is the row trigger of show_schedule_items, which already refuses a recycled show, so it
-- needs no before-write check of its own.
create policy show_schedule_edits_hide_recycled_show on public.show_schedule_edits as restrictive for select to authenticated
  using (not private.show_is_recycled(show_id));

-- 3. Audit ----------------------------------------------------------------------------------------------------------------

alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist',
  'venue', 'secret_badge', 'badge_backfill', 'show_import', 'release', 'release_matching', 'invitation', 'member_history',
  'account_consolidation', 'discord_configuration', 'timetable'));

-- A show's whole timetable in time order, for the audit record: only what the page shows (type, name, stage, start, end). Times are
-- written in UTC so the record does not depend on a session time zone.
create function private.audit_timetable_snapshot(p_show_id uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'id', i.id, 'kind', i.kind, 'label', i.label, 'stage', i.stage,
           'starts_at', to_char(i.starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
           'ends_at', to_char(i.ends_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
         order by i.starts_at, (i.kind <> 'doors'), i.stage nulls first, i.label, i.id), '[]'::jsonb)
    from public.show_schedule_items i
   where i.show_id = p_show_id
$$;

-- The row trigger of the timetable: on the first real change of a show's timetable in a transaction it keeps the "before" snapshot in
-- the transaction's audit event, and on every real change it stamps who changed the times and when. A show that no longer exists (the
-- cascade of its own removal) is left to the show's record.
create function private.audit_timetable() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_show uuid := case when tg_op = 'DELETE' then old.show_id else new.show_id end;
  v_real boolean := true;
  v_actor uuid;
begin
  if tg_op = 'UPDATE' then
    v_real := (old.kind, old.label, old.entry_id, old.stage, old.starts_at, old.ends_at)
              is distinct from (new.kind, new.label, new.entry_id, new.stage, new.starts_at, new.ends_at);
  end if;
  if v_real and exists (select 1 from public.shows s where s.id = v_show) then
    if not exists (select 1 from private.audit_changes c
                    where c.event_id = private.audit_event() and c.entity_type = 'timetable' and c.entity_id = v_show) then
      insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
      values (private.audit_event(), 'timetable', v_show, 'Times', 'updated',
              jsonb_build_object('from', private.audit_timetable_snapshot(v_show)));
    end if;
    select a.id into v_actor from private.audit_actor() a where a.kind = 'member';
    insert into public.show_schedule_edits as e (show_id, edited_by, edited_at)
    values (v_show, v_actor, now())
    on conflict (show_id) do update set edited_by = excluded.edited_by, edited_at = excluded.edited_at
      where (e.edited_by, e.edited_at) is distinct from (excluded.edited_by, excluded.edited_at);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

-- At commit: replaces the "before" snapshot with what changed (added, removed, changed) and its counts, or drops the record when
-- nothing changed in the end or the show is gone.
create function private.audit_timetable_close() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_before jsonb;
  v_after jsonb;
  v_added jsonb;
  v_removed jsonb;
  v_changed jsonb;
begin
  select c.changes -> 'from' into v_before from private.audit_changes c where c.id = new.id;
  if not found then return null; end if;
  v_after := case when exists (select 1 from public.shows s where s.id = new.entity_id)
                  then private.audit_timetable_snapshot(new.entity_id) end;

  if v_after is null or v_before = v_after then
    delete from private.audit_changes c where c.id = new.id;
    delete from private.audit_events e where e.id = new.event_id and e.summary is null
      and not exists (select 1 from private.audit_changes c where c.event_id = e.id);
    return null;
  end if;

  select coalesce(jsonb_agg(a.e order by a.n), '[]'::jsonb) into v_added
    from jsonb_array_elements(v_after) with ordinality a(e, n)
   where not exists (select 1 from jsonb_array_elements(v_before) b where b ->> 'id' = a.e ->> 'id');
  select coalesce(jsonb_agg(b.e order by b.n), '[]'::jsonb) into v_removed
    from jsonb_array_elements(v_before) with ordinality b(e, n)
   where not exists (select 1 from jsonb_array_elements(v_after) a where a ->> 'id' = b.e ->> 'id');
  select coalesce(jsonb_agg(jsonb_build_object('from', b.e - 'id', 'to', a.e - 'id') order by a.n), '[]'::jsonb) into v_changed
    from jsonb_array_elements(v_after) with ordinality a(e, n)
    join jsonb_array_elements(v_before) b(e) on b.e ->> 'id' = a.e ->> 'id'
   where b.e <> a.e;
  v_added := (select coalesce(jsonb_agg(e - 'id'), '[]'::jsonb) from jsonb_array_elements(v_added) e);
  v_removed := (select coalesce(jsonb_agg(e - 'id'), '[]'::jsonb) from jsonb_array_elements(v_removed) e);

  update private.audit_changes c set
    changes = jsonb_build_object(
      'counts', jsonb_build_object('added', jsonb_array_length(v_added), 'changed', jsonb_array_length(v_changed), 'removed', jsonb_array_length(v_removed)),
      'added', v_added, 'removed', v_removed, 'changed', v_changed),
    entity_label = private.audit_name('show', c.entity_id),
    entity_detail = private.audit_show_date(c.entity_id)
  where c.id = new.id;
  return null;
end;
$$;

create trigger audit_timetable before insert or delete or update on public.show_schedule_items
  for each row
  execute function private.audit_timetable();
create constraint trigger audit_timetable_close after insert on private.audit_changes deferrable initially deferred
  for each row when ((new.entity_type = 'timetable'::text))
  execute function private.audit_timetable_close();

revoke all on function private.audit_timetable_snapshot(p_show_id uuid), private.audit_timetable(), private.audit_timetable_close()
  from public, anon, authenticated, service_role;

comment on function private.audit_timetable() is
  'MIG-082: row trigger of show_schedule_items. Keeps the first "before" snapshot of a show''s timetable per audit event and stamps show_schedule_edits. SECURITY DEFINER, no API grant.';
comment on function private.audit_timetable_close() is
  'MIG-082: commit-time trigger on audit_changes. Turns the snapshot into added, removed and changed entries with counts, or drops the record when nothing changed or the show is gone. SECURITY DEFINER, no API grant.';

-- The audit log lists a timetable change under the Shows record filter, with the lineup. The function is the 20261222120000
-- definition with that one change; its signature, grants and security are unchanged.
create or replace function public.admin_audit_log(p_filter jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_search text := nullif(btrim(p_filter ->> 'search'), '');
  v_record text := nullif(p_filter ->> 'record', '');
  v_action text := nullif(p_filter ->> 'action', '');
  v_actor uuid := nullif(p_filter ->> 'actor', '')::uuid;
  -- FT-0242: people whose events are left out. An event with no person (system, operator, migration) is never left out.
  v_exclude uuid[];
  v_from timestamptz := nullif(p_filter ->> 'from', '')::timestamptz;
  v_to timestamptz := nullif(p_filter ->> 'to', '')::timestamptz;
  v_entity uuid := nullif(p_filter ->> 'entity', '')::uuid;
  v_before_at timestamptz := nullif(p_filter ->> 'before_at', '')::timestamptz;
  v_before_id bigint := nullif(p_filter ->> 'before_id', '')::bigint;
  v_page integer := 25;
  v_events jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the audit log.';
  end if;
  if p_filter ? 'exclude_actors' and jsonb_typeof(p_filter -> 'exclude_actors') <> 'null' then
    if jsonb_typeof(p_filter -> 'exclude_actors') <> 'array' or jsonb_array_length(p_filter -> 'exclude_actors') > 20 then
      raise exception using errcode = '22023', message = 'Exclude 20 people or fewer.';
    end if;
    select coalesce(array_agg(distinct x.value::uuid), '{}') into v_exclude from jsonb_array_elements_text(p_filter -> 'exclude_actors') x;
  end if;
  v_search := '%' || regexp_replace(v_search, '([\\%_])', '\\\1', 'g') || '%';

  with page as (
    select e.* from private.audit_events e
     where (v_before_at is null or (e.occurred_at, e.id) < (v_before_at, v_before_id))
       and (v_actor is null or e.actor_id = v_actor)
       and (v_exclude is null or e.actor_id is null or e.actor_id <> all (v_exclude))
       and (v_from is null or e.occurred_at >= v_from)
       and (v_to is null or e.occurred_at < v_to)
       and (v_action is distinct from 'import' or e.actor_kind = 'migration')
       and ((v_record is null and v_entity is null and (v_action is null or v_action = 'import'))
            or exists (select 1 from private.audit_changes c
                        where c.event_id = e.id
                          and (v_record is null or c.entity_type = v_record or (v_record = 'show' and c.entity_type in ('lineup', 'timetable')))
                          and (v_entity is null or c.entity_id = v_entity)
                          and (v_action is null or v_action = 'import' or c.operation = v_action)))
       and (v_search is null or e.actor_name ilike v_search or e.actor_username ilike v_search
            or e.summary ->> 'label' ilike v_search
            or exists (select 1 from private.audit_changes c where c.event_id = e.id and c.entity_label ilike v_search))
     order by e.occurred_at desc, e.id desc
     limit v_page + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', p.id, 'occurred_at', p.occurred_at, 'actor_kind', p.actor_kind, 'actor_id', p.actor_id,
           'actor_name', p.actor_name, 'actor_username', p.actor_username, 'actor_is_admin', p.actor_is_admin,
           'summary', p.summary,
           'changes', coalesce((select jsonb_agg(jsonb_build_object(
               'entity_type', c.entity_type, 'entity_id', c.entity_id, 'entity_label', c.entity_label,
               'entity_detail', c.entity_detail, 'operation', c.operation, 'changes', c.changes, 'replaced', c.replaced)
             order by c.id) from private.audit_changes c where c.event_id = p.id), '[]'::jsonb))
           order by p.occurred_at desc, p.id desc), '[]'::jsonb)
    into v_events from page p;

  return jsonb_build_object(
    'events', case when jsonb_array_length(v_events) > v_page then v_events - v_page else v_events end,
    'more', jsonb_array_length(v_events) > v_page);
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
