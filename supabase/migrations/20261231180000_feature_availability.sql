-- MIG-101 (V2.2 release decision, FT-0329): administrator-controlled feature availability, first used for Explore Show Tracker.
-- Explore is not ready for public availability, so it ships OFF. One private row per feature, read by any member through a function, changed only by an
-- administrator through a function that records the change in the audit log (the same shape as the Apple Music matching switch, MIG-051).
-- While Explore is off: no member can record new progress (a trigger refuses it), and the Show Tracker Expert award is not made (the function answers 'disabled').
-- Existing progress, earned achievements and the guide content are untouched; turning it on again restores everything. Additive.
begin;

create table private.feature_settings (
  feature    text not null,
  enabled    boolean not null default false,
  changed_at timestamp with time zone,
  changed_by uuid,
  constraint feature_settings_pkey primary key (feature),
  constraint feature_settings_feature check (feature in ('explore'))
);
alter table private.feature_settings enable row level security;
revoke all on table private.feature_settings from public, anon, authenticated, service_role;
comment on table private.feature_settings is
  'V2.2: the administrator switch for each optional feature (off by default). Read through public.feature_enabled, changed only through public.set_feature_enabled.';
insert into private.feature_settings (feature, enabled) values ('explore', false);

alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type check (entity_type in ('show', 'lineup', 'group', 'artist',
  'venue', 'secret_badge', 'badge_backfill', 'show_import', 'release', 'release_matching', 'invitation', 'member_history',
  'account_consolidation', 'discord_configuration', 'timetable', 'feature_setting'));

-- Whether a feature is on. Any active member may ask (anyone else reads off); an unknown feature, or no row, is off.
create function public.feature_enabled(p_feature text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select f.enabled from private.feature_settings f where f.feature = p_feature), false)
    and (select private.is_member());
$$;
revoke all on function public.feature_enabled(text) from public, anon, authenticated, service_role;
grant execute on function public.feature_enabled(text) to authenticated;

create function public.set_feature_enabled(p_feature text, p_enabled boolean) returns jsonb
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
  select f.enabled into v_before from private.feature_settings f where f.feature = p_feature for update;
  if not found then
    raise exception using errcode = '22023', message = 'Unknown feature.';
  end if;
  if v_before = p_enabled then
    return jsonb_build_object('status', 'unchanged', 'enabled', p_enabled);
  end if;
  update private.feature_settings f set enabled = p_enabled, changed_at = now(), changed_by = (select auth.uid()) where f.feature = p_feature;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting', '00000000-0000-4000-8000-000000000101', 'Explore Show Tracker', 'updated',
            jsonb_build_object('enabled', jsonb_build_object('from', v_before, 'to', p_enabled)));
  return jsonb_build_object('status', 'updated', 'enabled', p_enabled);
end;
$$;
revoke all on function public.set_feature_enabled(text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_feature_enabled(text, boolean) to authenticated;

-- No new progress while Explore is off, whoever writes it. Deleting is never blocked (a removed member's rows still go).
create function private.explore_progress_enabled() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not coalesce((select f.enabled from private.feature_settings f where f.feature = 'explore'), false) then
    raise exception using errcode = '42501', message = 'Explore Show Tracker is not available.';
  end if;
  return new;
end;
$$;
revoke all on function private.explore_progress_enabled() from public, anon, authenticated, service_role;
create trigger explore_progress_enabled before insert or update on public.explore_progress
  for each row execute function private.explore_progress_enabled();

-- The same award, but nothing is awarded while Explore is off. Everything else is unchanged from MIG-097.
create or replace function public.award_show_tracker_expert(p_user uuid, p_guides jsonb) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
  v_done integer;
begin
  if p_user is null or not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Achievements are awarded to members only.';
  end if;
  if not coalesce((select f.enabled from private.feature_settings f where f.feature = 'explore'), false) then
    return 'disabled';
  end if;
  if p_guides is null or jsonb_typeof(p_guides) <> 'array' or jsonb_array_length(p_guides) > 500
     or exists (select 1 from jsonb_array_elements(p_guides) g where jsonb_typeof(g.value) <> 'object') then
    raise exception using errcode = '22023', message = 'The guides must be a list of objects.';
  end if;
  v_count := jsonb_array_length(p_guides);
  if v_count = 0 then
    return 'empty';
  end if;
  if exists (select 1 from public.user_badges b where b.user_id = p_user and b.badge_key = 'show_tracker_expert') then
    return 'already';
  end if;
  select count(*)::integer into v_done
    from jsonb_array_elements(p_guides) g
    join public.explore_progress e on e.user_id = p_user and e.guide_key = g.value ->> 'key'
     and e.revision >= coalesce((g.value ->> 'revision')::integer, 1);
  if v_done <> v_count then
    return 'incomplete';
  end if;
  insert into public.user_badges (user_id, badge_key, scope_year, metadata, unlocked_at)
    values (p_user, 'show_tracker_expert', null,
            jsonb_build_object('v', 1, 'rule', 'show_tracker_expert@1', 'achievedOn', to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD')),
            clock_timestamp())
    on conflict do nothing;
  return 'awarded';
end;
$$;
revoke all on function public.award_show_tracker_expert(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.award_show_tracker_expert(uuid, jsonb) to service_role;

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
