-- MIG-102 (V2.2): corrects MIG-101 so that no incremental migration seeds a row. A feature with no row is off, and the first change by an administrator
-- writes it (the baseline generator requires that only the baseline writes initialization rows). The seed row MIG-101 wrote is removed unless an
-- administrator has already changed it. It also narrows the MIG-101 trigger to a signed-in member's own writes: an operator's account consolidation
-- moves a member's progress with no signed-in member (auth.uid() is null) and must work whether or not Explore is on. Explore stays off until an
-- administrator turns it on.
begin;

delete from private.feature_settings where feature = 'explore' and enabled = false and changed_at is null;

create or replace function private.explore_progress_enabled() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null
     and not coalesce((select f.enabled from private.feature_settings f where f.feature = 'explore'), false) then
    raise exception using errcode = '42501', message = 'Explore Show Tracker is not available.';
  end if;
  return new;
end;
$$;

create or replace function public.set_feature_enabled(p_feature text, p_enabled boolean) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_before boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
  end if;
  if p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose on or off.';
  end if;
  if p_feature is distinct from 'explore' then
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
    values (private.audit_event(), 'feature_setting', '00000000-0000-4000-8000-000000000101', 'Explore Show Tracker', 'updated',
            jsonb_build_object('enabled', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$$;
revoke all on function public.set_feature_enabled(text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_feature_enabled(text, boolean) to authenticated;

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
