-- MIG-168 (V2.3.6, redesign): the checks of a release are no longer kept in the application (FT-0407, DEC-1092).
--
-- MIG-158 kept the four checks of the Journal in private.feature_requirements and refused to give the Journal to any member while one was open. Such checks belong
-- to the development of a release: they are kept in the project's own registers, and the owner decides there when a feature goes to members.
--
-- What changes: the table and the function that wrote it are gone, and three functions no longer read it. Their bodies are those of MIG-158 without that part.
-- What does not change: who has any feature. The Journal stays as it is set, and it starts for nobody. Full administrators alone change features; an outdated
-- state, an empty list, a suspended account, a feature that is a part of another and everything else is refused as before. Entries of the audit log stay.
-- Before this file is applied to a database, what was recorded there is copied to the project's registers: the rows leave with the table.
--
-- Compatibility: production's 2.3.5 never reads the table. An earlier build of 2.3.6 reads the checks on Access Management and needs the application of this file.
-- Rollback: create the table, its index, its rows and public.record_feature_requirement as in MIG-158, and restore the three functions from there.
begin;
set local lock_timeout = '5s';

-- MIG-158, without the checks.
create or replace function private.features_revision()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.md5(coalesce((select string_agg(f.feature || ' ' || f.audience, ',' order by f.feature) from private.feature_settings f), '')
    || '|' || coalesce((select string_agg(a.feature || ' ' || a.user_id::text, ',' order by a.feature, a.user_id) from private.feature_access a), ''))
$$;

comment on function private.features_revision() is
  'One word for the whole state of the register and the lists: it differs as soon as anything of it changed.';

-- MIG-158, without the refusal while a check is open.
create or replace function private.change_features(p_changes jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_change jsonb;
  v_row private.feature_settings%rowtype;
  v_audience text;
  v_member uuid;
  v_name text;
  v_given boolean;
  v_features text[];
  v_before text[];
  v_done integer := 0;
begin
  select coalesce(array_agg(f.feature), '{}') into v_features from private.feature_settings f
   where f.feature in (select c ->> 'feature' from jsonb_array_elements(p_changes) c) or f.part_of in (select c ->> 'feature' from jsonb_array_elements(p_changes) c);
  select coalesce(array_agg(f.feature || ' ' || p.id::text), '{}') into v_before from private.feature_settings f cross join public.profiles p
   where f.feature = any (v_features) and f.category is not null and private.member_has_feature(f.feature, p.id);

  for v_change in select c from jsonb_array_elements(p_changes) c order by c ->> 'feature' loop
    select * into v_row from private.feature_settings f where f.feature = v_change ->> 'feature' for update;
    if not found then
      raise exception using errcode = '22023', message = 'Unknown feature.';
    end if;
    if not v_row.selectable and (v_change ? 'add' or v_change ->> 'audience' = 'selected') then
      raise exception using errcode = '22023', message = v_row.label || ' cannot be given to single members.';
    end if;

    for v_member, v_given in
      select (m #>> '{}')::uuid, true from jsonb_array_elements(coalesce(v_change -> 'add', '[]'::jsonb)) m
      union all select (m #>> '{}')::uuid, false from jsonb_array_elements(coalesce(v_change -> 'remove', '[]'::jsonb)) m order by 1
    loop
      -- The account first, as its removal does.
      perform 1 from auth.users u where u.id = v_member for key share;
      select p.display_name into v_name from public.profiles p where p.id = v_member;
      if not found then
        raise exception using errcode = 'P0002', message = 'Member not found.', hint = 'not_found';
      end if;
      continue when v_given = exists (select 1 from private.feature_access a where a.feature = v_row.feature and a.user_id = v_member);
      if v_given and not private.account_is_active(v_member) then
        raise exception using errcode = '55000', message = 'A suspended account cannot be put on a list.', hint = 'inactive';
      end if;
      if v_given then
        insert into private.feature_access (feature, user_id, given_by) values (v_row.feature, v_member, (select auth.uid()));
      else
        delete from private.feature_access a where a.feature = v_row.feature and a.user_id = v_member;
      end if;
      -- One line for each member, also when several features change for them at once.
      insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
        values (private.audit_event(), 'feature_access', v_member, coalesce(nullif(pg_catalog.btrim(v_name), ''), 'Member'), v_row.label,
                case when v_given then 'created' else 'deleted' end, jsonb_build_object('feature', jsonb_build_object(case when v_given then 'to' else 'from' end, v_row.label)))
        on conflict (event_id, entity_type, entity_id) do update set
          entity_detail = c.entity_detail || ', ' || excluded.entity_detail,
          operation = case when c.operation = excluded.operation then c.operation else 'updated' end,
          changes = jsonb_build_object('feature', pg_catalog.jsonb_strip_nulls(jsonb_build_object(
            'from', nullif(pg_catalog.concat_ws(', ', c.changes #>> '{feature,from}', excluded.changes #>> '{feature,from}'), ''),
            'to', nullif(pg_catalog.concat_ws(', ', c.changes #>> '{feature,to}', excluded.changes #>> '{feature,to}'), ''))));
      v_done := v_done + 1;
    end loop;

    v_audience := coalesce(v_change ->> 'audience', v_row.audience);
    if v_audience not in ('nobody', 'selected', 'everyone') then
      raise exception using errcode = '22023', message = 'Choose nobody, selected members or everyone.';
    end if;
    if v_audience = 'selected' and not exists (select 1 from private.feature_access a where a.feature = v_row.feature) then
      raise exception using errcode = '55000', message = v_row.label || ': choose at least one member, or turn it off.', hint = 'empty';
    end if;
    continue when v_audience = v_row.audience;
    update private.feature_settings set audience = v_audience, changed_at = now(), changed_by = (select auth.uid()) where feature = v_row.feature;
    -- "enabled" beside it is what the version before reads.
    insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
      values (private.audit_event(), 'feature_setting', v_row.audit_id, v_row.label, 'updated',
              jsonb_build_object('audience', jsonb_build_object('from', v_row.audience, 'to', v_audience))
              || case when (v_row.audience = 'everyone') <> (v_audience = 'everyone')
                   then jsonb_build_object('enabled', jsonb_build_object('from', v_row.audience = 'everyone', 'to', v_audience = 'everyone')) else '{}'::jsonb end);
    v_done := v_done + 1;
  end loop;
  if v_done > 0 then perform private.settle_features(v_features, v_before); end if;

  -- What the caller themselves is shown, last: a role that is being taken away is waited for, in the order its removal takes the accounts and the administrators.
  if exists (select 1 from jsonb_array_elements(p_changes) c where c ? 'preview') then
    perform 1 from public.app_admins a where a.user_id = (select auth.uid()) for key share;
    if not found then
      raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
    end if;
    for v_change in select c from jsonb_array_elements(p_changes) c where c ? 'preview' order by c ->> 'feature' loop
      select * into v_row from private.feature_settings f where f.feature = v_change ->> 'feature';
      v_given := (v_change ->> 'preview')::boolean;
      if v_given and not v_row.selectable then
        raise exception using errcode = '22023', message = v_row.label || ' has no preview.';
      end if;
      if v_given then
        insert into private.feature_previews (feature, user_id) values (v_row.feature, (select auth.uid())) on conflict do nothing;
      else
        delete from private.feature_previews p where p.feature = v_row.feature and p.user_id = (select auth.uid());
      end if;
      continue when not found;
      insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, operation, changes)
        values (private.audit_event(), 'feature_setting', v_row.audit_id, v_row.label, 'updated', jsonb_build_object('preview', jsonb_build_object('from', not v_given, 'to', v_given)))
        on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
      v_done := v_done + 1;
    end loop;
  end if;
  return v_done;
end;
$$;

-- MIG-158, without the checks.
create or replace function public.admin_features()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can see who has a feature.';
  end if;
  return jsonb_build_object(
    'revision', private.features_revision(),
    'members', (select count(*) from public.profiles p where private.account_is_active(p.id)),
    'previews', (select coalesce(jsonb_agg(v.feature order by v.feature), '[]'::jsonb) from private.feature_previews v where v.user_id = (select auth.uid())),
    'features', (select jsonb_agg(jsonb_build_object('feature', f.feature, 'label', f.label, 'audit_id', f.audit_id, 'audience', f.audience, 'selectable', f.selectable, 'part_of', f.part_of,
        'changed_at', f.changed_at, 'changed_by', (select c.display_name from public.profiles c where c.id = f.changed_by),
        'selected', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.display_name, 'username', p.username, 'avatar_url', p.avatar_url,
            'active', private.account_is_active(p.id), 'given_at', a.given_at) order by lower(p.display_name), p.id)
          from private.feature_access a join public.profiles p on p.id = a.user_id where a.feature = f.feature), '[]'::jsonb)) order by f.label) from private.feature_settings f));
end;
$$;

comment on function public.admin_features() is
  'Full administrators: each feature with who has it and the selected members, what the caller previews, how many active members there are, and the revision a change has to name.';
comment on function public.apply_feature_changes(text, jsonb) is
  'Full administrators: who has which features, all changes at once or none: [{"feature", "audience", "add": [members], "remove": [members], "preview": true or false, for the caller alone}]. It names the state that was seen (public.admin_features, "revision"; an outdated one is refused), and writes the audit log.';

drop function public.record_feature_requirement(text, text, boolean, text);
drop table private.feature_requirements;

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
