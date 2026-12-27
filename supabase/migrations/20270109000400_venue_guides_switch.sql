-- MIG-130 (V2.2.6): the switch for the detailed venue guides (FT-0146, DEC-971). Stations, parking, entry, official pages and coordinates of a venue
-- are kept and maintained as before; members see them only while an administrator has turned the guides on.
--
-- It is the switch of Explore Show Tracker (MIG-101, MIG-102) for a second feature: private.feature_settings, off while it has no row, changed only
-- through public.set_feature_enabled and written to the audit log. No row is written here, so the guides start off everywhere.
--
-- public.venue_guide_access answers what the caller is to be shown: 'on', 'preview' (off, but an administrator asked to see them) or 'off'. The
-- application asks it wherever it hands a venue to a member, and leaves the guide out unless the answer allows it. It hides, it does not protect:
-- the columns hold public facts about places, and every member may read public.venues.
--
-- Compatibility: additive; the previous application does not ask. No data changes. Rollback: drop function public.venue_guide_access(boolean); delete
-- the row 'venue_guides' of private.feature_settings; restore the constraint and the function of baseline r2.
begin;

alter table private.feature_settings drop constraint feature_settings_feature;
alter table private.feature_settings add constraint feature_settings_feature check (feature in ('explore', 'venue_guides'));

create or replace function public.set_feature_enabled(p_feature text, p_enabled boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before boolean;
  v_label text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
  end if;
  if p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose on or off.';
  end if;
  v_label := case p_feature when 'explore' then 'Explore Show Tracker' when 'venue_guides' then 'Venue guides' end;
  if v_label is null then
    raise exception using errcode = '22023', message = 'Unknown feature.';
  end if;
  -- One change at a time, whether or not the row exists yet.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('private.feature_settings'));
  select coalesce((select f.enabled from private.feature_settings f where f.feature = p_feature), false) into v_before;
  if v_before = p_enabled then
    return jsonb_build_object('status', 'unchanged', 'enabled', p_enabled);
  end if;
  insert into private.feature_settings (feature, enabled, changed_at, changed_by)
    values (p_feature, p_enabled, now(), (select auth.uid()))
    on conflict (feature) do update set enabled = excluded.enabled, changed_at = excluded.changed_at, changed_by = excluded.changed_by;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting',
            case p_feature when 'explore' then '00000000-0000-4000-8000-000000000101' else '00000000-0000-4000-8000-000000000102' end::uuid, v_label, 'updated',
            jsonb_build_object('enabled', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$function$;
revoke all on function public.set_feature_enabled(text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_feature_enabled(text, boolean) to authenticated;

create function public.venue_guide_access(p_preview boolean default false)
 returns text
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select case
    when not (select private.is_member()) then 'off'
    when coalesce((select f.enabled from private.feature_settings f where f.feature = 'venue_guides'), false) then 'on'
    when p_preview and (select private.is_admin()) then 'preview'
    else 'off'
  end
$function$;
comment on function public.venue_guide_access(boolean) is
  'MIG-130: whether the caller is shown the venue guides: on, preview (off for members, asked for by an administrator) or off.';
revoke all on function public.venue_guide_access(boolean) from public, anon, authenticated, service_role;
grant execute on function public.venue_guide_access(boolean) to authenticated;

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
