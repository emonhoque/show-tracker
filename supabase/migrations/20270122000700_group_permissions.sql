-- MIG-163 (V2.3.6, phase 5b): groups are managed with a permission (FT-0408, DEC-1019).
--
--   groups.manage   the list, a festival's color, pictures and information, and which group an existing show is in
--   groups.delete   deleting a group; its shows stay
-- A festival is deleted by full administrators only: the expenses members recorded for the whole festival (public.festival_costs, theirs alone) go with it.
-- The answer is the same whether there are any, and also for a group that was a festival once and still holds some.
--
-- A festival's look and information were in no audit log until now. Each change is noted on its group (what was changed, never the text), for everybody.
--
-- Compatibility: additive; for a full administrator every rule answers as before. The table rule for deleting a group stays with full administrators for the
-- previous application; the new one calls delete_group.
-- Rollback: create private.require_group_administrator from its migration of V2.3.2 and the six rules of the two festival tables from the baseline again; drop
-- the triggers festival_audit, private.audit_festival, private.audit_group_note and public.delete_group; let private.grantable_permissions answer the
-- permissions of MIG-162.
begin;
set local lock_timeout = '5s';

create or replace function private.grantable_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage', 'venues.manage', 'venues.merge', 'groups.manage', 'groups.delete'] $$;

create or replace function private.require_group_administrator()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if (select auth.uid()) is not null and not (select private.is_admin()) then
    -- Deleting a group takes its shows out of it: public.delete_group has asked for the stronger permission, which needs this one.
    if not (select private.may('groups.manage')) then
      raise exception using errcode = '42501', message = 'Only administrators can change the group of an existing show.', hint = 'group_administrators';
    end if;
    -- For the audit log, unless a stronger one is noted already.
    if coalesce(current_setting('show_tracker.permission', true), '') = '' then
      perform private.require_permission('groups.manage');
    end if;
  end if;
  return new;
end;
$function$;

create function private.audit_group_note(p_group_id uuid, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, operation, changes)
  select private.audit_event(), 'group', g.id, g.name, 'updated', p_changes
    from public.show_series g where g.id = p_group_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$$;
comment on function private.audit_group_note(uuid, jsonb) is 'Notes a change on a group in the audit log. Nothing for a group that is gone.';
revoke all on function private.audit_group_note(uuid, jsonb) from public, anon, authenticated, service_role;

-- What of a festival's look or information was changed. Security definer: the audit log is written by its functions alone.
create function private.audit_festival()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group uuid := case when tg_op = 'DELETE' then old.series_id else new.series_id end;
begin
  -- With the group itself its look and information go too: the deletion is in the log already.
  if not exists (select 1 from public.show_series g where g.id = v_group) then return null; end if;
  if tg_op = 'UPDATE' and to_jsonb(old) - 'updated_at' = to_jsonb(new) - 'updated_at' then return null; end if;
  -- A member who renames a stage in the timetable takes its color along (public.save_show_schedule): the change of the timetable says so.
  if (select auth.uid()) is not null then
    if not (select private.may('groups.manage')) then return null; end if;
    perform private.require_permission('groups.manage');
  end if;
  perform private.audit_group_note(v_group, case tg_table_name
    when 'festival_branding' then jsonb_build_object('festival_look', jsonb_build_object('to', case tg_op when 'DELETE' then 'Removed' else 'Changed' end))
    else jsonb_build_object('festival_information', jsonb_build_object('to', case tg_op when 'INSERT' then 'Entry added' when 'UPDATE' then 'Entry changed' else 'Entry removed' end)) end);
  return null;
end;
$$;
revoke all on function private.audit_festival() from public, anon, authenticated, service_role;
create trigger festival_audit after insert or update or delete on public.festival_branding for each row execute function private.audit_festival();
create trigger festival_audit after insert or update or delete on public.festival_info_items for each row execute function private.audit_festival();

create function public.delete_group(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('groups.delete');
  perform 1 from public.show_series g where g.id = p_id for update;
  if not found then
    return 'not_found';
  end if;
  if exists (select 1 from public.shows s where s.series_id = p_id and s.recycled_at is not null) then
    return 'recycled_show';
  end if;
  -- Every member may change a group's type, so what counts is also whether it was a festival once: the audit log knows.
  if not (select private.is_admin())
     and (exists (select 1 from public.show_series g where g.id = p_id and g.type = 'festival')
       or exists (select 1 from private.audit_changes c where c.entity_type = 'group' and c.entity_id = p_id and c.changes #>> '{type,from}' = 'festival')
       or exists (select 1 from public.festival_costs c where c.series_id = p_id)) then
    return 'festival';
  end if;
  delete from public.show_series g where g.id = p_id;
  return 'deleted';
end;
$$;
comment on function public.delete_group(uuid) is
  'groups.delete: deletes a group; its shows stay. Not with a show of it in the recycling bin, and a festival only by a full administrator.';
revoke all on function public.delete_group(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_group(uuid) to authenticated;

drop policy festival_branding_insert_admins on public.festival_branding;
create policy festival_branding_insert_managers on public.festival_branding for insert to authenticated
  with check ((select private.is_member()) and (select private.may('groups.manage')));
drop policy festival_branding_update_admins on public.festival_branding;
create policy festival_branding_update_managers on public.festival_branding for update to authenticated
  using ((select private.is_member()) and (select private.may('groups.manage')))
  with check ((select private.is_member()) and (select private.may('groups.manage')));
drop policy festival_branding_delete_admins on public.festival_branding;
create policy festival_branding_delete_managers on public.festival_branding for delete to authenticated
  using ((select private.is_member()) and (select private.may('groups.manage')));
drop policy festival_info_items_insert_admins on public.festival_info_items;
create policy festival_info_items_insert_managers on public.festival_info_items for insert to authenticated
  with check ((select private.is_member()) and (select private.may('groups.manage')));
drop policy festival_info_items_update_admins on public.festival_info_items;
create policy festival_info_items_update_managers on public.festival_info_items for update to authenticated
  using ((select private.is_member()) and (select private.may('groups.manage')))
  with check ((select private.is_member()) and (select private.may('groups.manage')));
drop policy festival_info_items_delete_admins on public.festival_info_items;
create policy festival_info_items_delete_managers on public.festival_info_items for delete to authenticated
  using ((select private.is_member()) and (select private.may('groups.manage')));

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
