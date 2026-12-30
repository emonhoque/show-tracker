-- MIG-158 (V2.3.6, phase 2): who has a feature: nobody, selected members or everyone (FT-0407, DEC-1019).
--
-- private.feature_settings becomes the register of the features: one row for each, with its name. "audience" takes the place of "enabled", which stays as
-- a generated column (audience = 'everyone') for everything that reads it. private.feature_access lists the selected members; it counts only while the
-- audience is "selected". private.feature_requirements holds the checks that must have passed before any member may have a feature. The Journal's four
-- (S1, S2 and S7 of DR-529, V4 of DR-530) are written as open: until an administrator records each as passed, no audience but "nobody" is accepted,
-- through no function.
-- Journal cards, ticket stubs and dream festivals are parts of Studio ("part_of"): each has its own audience, and nobody has a part who does not have
-- Studio. Studio's writers ask for the part they write; reading, downloading and deleting one's own never depends on any of it.
--   private.feature_open(feature)     active member, and: everyone, or selected and on the list, or a full administrator
--   public.my_features()              every feature of the caller in one answer, instead of one question for each
--   private.member_has_feature(feature, member)   the same question for work nobody asked for (the jobs)
--   public.admin_features(), apply_feature_changes, record_feature_requirement   full administrators; each change is audited
-- Changes are saved together: apply_feature_changes takes every changed audience and list at once, does all of it or nothing, and refuses when anything
-- in the register or on a list changed since it was read ("revision"). What a feature leaves in the notification queue goes with it (private.settle_features).
-- feature_enabled, set_feature_enabled, venue_guide_access, journal_access and studio_access stay for the version before and answer from the same place.
-- Explore cannot be given to single members and keeps asking for "everyone" (private.explore_progress_enabled, public.award_show_tracker_expert).
--
-- "Preview for me" belongs to the administrator's account and not to a browser (private.feature_previews): it is there on every device they are signed in on,
-- is saved together with the rest, shows nothing to anybody else, and ends for good with the administrator's role.
--
-- Accounts: access goes with a removed account, rests while it is suspended, and is carried over when two accounts are joined.
-- Compatibility: nobody gains or loses anything while Studio and the Journal are off for members, as on every database this meets. A feature without a row
-- until now gets one with "nobody"; ticket stubs and dream festivals start with "everyone", as they came with Studio before. The previous application works on
-- this database; its switches set everyone or nobody, its switch of the Journal is refused while a check is open, and the Journal needs Studio there too.
-- Rollback: set every audience to everyone or nobody, drop the trigger on public.app_admins, the new functions and the three tables, add "enabled" again as an ordinary column from
-- audience = 'everyone' with the constraint of MIG-155, then drop the new columns and restore the replaced functions
-- (private.studio_open first) from their earlier files.
begin;
set local lock_timeout = '5s';

alter table private.feature_settings add column label text;
alter table private.feature_settings add column audit_id uuid;
alter table private.feature_settings add column selectable boolean not null default true;
alter table private.feature_settings add column audience text not null default 'nobody';
alter table private.feature_settings add column part_of text;
alter table private.feature_settings add column category text;
update private.feature_settings set audience = 'everyone' where enabled;
-- The names were listed here; the register names its features itself.
alter table private.feature_settings drop constraint feature_settings_feature;
-- One line for each row, so that a new baseline takes these rows over as they stand (scripts/lib/baseline-generator.mjs, initializationAfter).
insert into private.feature_settings (feature, label, audit_id, selectable) values ('explore', 'Explore Show Tracker', '00000000-0000-4000-8000-000000000101', false) on conflict (feature) do update set label = excluded.label, audit_id = excluded.audit_id, selectable = excluded.selectable;
insert into private.feature_settings (feature, label, audit_id, selectable) values ('venue_guides', 'Venue guides', '00000000-0000-4000-8000-000000000102', true) on conflict (feature) do update set label = excluded.label, audit_id = excluded.audit_id, selectable = excluded.selectable;
insert into private.feature_settings (feature, label, audit_id, selectable, part_of) values ('journal', 'Journal cards', '00000000-0000-4000-8000-000000000103', true, 'studio') on conflict (feature) do update set label = excluded.label, audit_id = excluded.audit_id, selectable = excluded.selectable, part_of = excluded.part_of;
insert into private.feature_settings (feature, label, audit_id, selectable) values ('studio', 'Studio', '00000000-0000-4000-8000-000000000104', true) on conflict (feature) do update set label = excluded.label, audit_id = excluded.audit_id, selectable = excluded.selectable;
-- Whoever has Studio had both of these before: they start for everyone, which is nobody while Studio is off.
insert into private.feature_settings (feature, label, audit_id, selectable, part_of, audience) values ('ticket_stubs', 'Ticket stubs', '00000000-0000-4000-8000-000000000105', true, 'studio', 'everyone') on conflict (feature) do update set label = excluded.label, audit_id = excluded.audit_id, selectable = excluded.selectable, part_of = excluded.part_of;
insert into private.feature_settings (feature, label, audit_id, selectable, part_of, audience) values ('dream_festivals', 'Dream festivals', '00000000-0000-4000-8000-000000000106', true, 'studio', 'everyone') on conflict (feature) do update set label = excluded.label, audit_id = excluded.audit_id, selectable = excluded.selectable, part_of = excluded.part_of;
alter table private.feature_settings alter column label set not null;
alter table private.feature_settings alter column audit_id set not null;
alter table private.feature_settings drop column enabled;
alter table private.feature_settings add column enabled boolean generated always as (audience = 'everyone') stored;
alter table private.feature_settings add constraint feature_settings_feature check (feature ~ '^[a-z][a-z_]{1,39}$');
alter table private.feature_settings add constraint feature_settings_audience check (audience in ('nobody', 'selected', 'everyone') and (selectable or audience <> 'selected'));
alter table private.feature_settings add constraint feature_settings_audit_id unique (audit_id);
alter table private.feature_settings add constraint feature_settings_part_of check (part_of <> feature);
comment on table private.feature_settings is
  'The register of the features a full administrator makes available: one row each. Asked through private.feature_open and public.my_features, changed only through public.apply_feature_changes.';
-- No foreign key, for the reason given at private.feature_access. A part of something that does not exist is open to nobody.
comment on column private.feature_settings.part_of is
  'The feature this one belongs to: whoever does not have that has no part of it, whatever its own audience is.';
comment on column private.feature_settings.category is
  'The category of the notifications that are this feature''s own (public.notifications.category): none is made or sent for a member who does not have it.';

-- "feature" is no foreign key on purpose: apply_feature_changes checks it, and restoring a backup empties private.feature_settings, whose rows this file writes,
-- before it loads them. That is refused while a table that is not emptied with it refers to it.
create table private.feature_access (
  feature  text not null,
  user_id  uuid not null references auth.users (id) on delete cascade,
  given_by uuid references auth.users (id) on delete set null,
  given_at timestamp with time zone not null default now(),
  constraint feature_access_pkey primary key (feature, user_id)
);
create index feature_access_user on private.feature_access (user_id);
create index feature_access_given_by on private.feature_access (given_by) where given_by is not null;
comment on table private.feature_access is
  'The selected members of a feature. A row counts only while the feature''s audience is "selected". Written only by public.apply_feature_changes. No API role has any right on it.';
alter table private.feature_access enable row level security;
revoke all on table private.feature_access from public, anon, authenticated, service_role;

create table private.feature_previews (
  feature text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  since   timestamp with time zone not null default now(),
  constraint feature_previews_pkey primary key (user_id, feature)
);
comment on table private.feature_previews is
  'What a full administrator asked to see while members do not have it ("Preview for me"), on all their devices. It counts for them alone, only while they are a full administrator (private.feature_state), and is deleted when they stop being one. Written only by public.apply_feature_changes. No API role has any right on it.';
alter table private.feature_previews enable row level security;
revoke all on table private.feature_previews from public, anon, authenticated, service_role;

-- Whoever becomes an administrator again starts without previews.
create function private.end_feature_previews()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.feature_previews p where p.user_id = old.user_id;
  return null;
end;
$$;
revoke all on function private.end_feature_previews() from public, anon, authenticated, service_role;
create trigger app_admins_previews after delete or update of user_id on public.app_admins for each row execute function private.end_feature_previews();

create table private.feature_requirements (
  feature   text not null references private.feature_settings (feature) on delete cascade,
  code      text not null,
  position  smallint not null,
  sentence  text not null,
  passed_at timestamp with time zone,
  passed_by uuid references auth.users (id) on delete set null,
  note      text,
  constraint feature_requirements_pkey primary key (feature, code),
  constraint feature_requirements_note check (note is null or char_length(note) between 3 and 300),
  constraint feature_requirements_passed check (passed_at is null or note is not null)
);
create index feature_requirements_passed_by on private.feature_requirements (passed_by) where passed_by is not null;
comment on table private.feature_requirements is
  'Checks that must have passed before any member may have a feature. Recorded, and taken back with a note, only through public.record_feature_requirement.';
alter table private.feature_requirements enable row level security;
revoke all on table private.feature_requirements from public, anon, authenticated, service_role;
insert into private.feature_requirements (feature, code, position, sentence) values ('journal', 'S1', 1, '15 to 20 photos at once on a real iPhone, HEIC among them') on conflict (feature, code) do nothing;
insert into private.feature_requirements (feature, code, position, sentence) values ('journal', 'S2', 2, 'Only used photos are kept, less than 1 MB each') on conflict (feature, code) do nothing;
insert into private.feature_requirements (feature, code, position, sentence) values ('journal', 'S7', 3, 'The warning when signing out with an unfinished card') on conflict (feature, code) do nothing;
insert into private.feature_requirements (feature, code, position, sentence) values ('journal', 'V4', 4, 'The daily deletion of unused photos, seen on production') on conflict (feature, code) do nothing;

-- One feature by itself; what it belongs to is asked by the functions below.
create function private.feature_given(p_feature text, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.feature_settings f
                  where f.feature = p_feature
                    and (f.audience = 'everyone'
                      or (f.audience = 'selected' and exists (select 1 from private.feature_access a where a.feature = f.feature and a.user_id = p_member))))
$$;
comment on function private.feature_given(text, uuid) is
  'Whether a feature''s own audience holds this member. Not enough by itself: it asks neither for an active member nor for what the feature is a part of.';
revoke all on function private.feature_given(text, uuid) from public, anon, authenticated, service_role;

create function private.member_has_feature(p_feature text, p_member uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from private.feature_settings f
                  where f.feature = p_feature and private.feature_given(f.feature, p_member) and (f.part_of is null or private.feature_given(f.part_of, p_member)))
$$;
comment on function private.member_has_feature(text, uuid) is
  'Whether a feature is there for this member, for work that runs without them. An administrator''s preview is what they are shown and counts for nothing here.';
revoke all on function private.member_has_feature(text, uuid) from public, anon, authenticated, service_role;

create function private.feature_open(p_feature text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Off for members means still open to an administrator who tries it out ("Preview for me").
  select (select private.is_member())
     and exists (select 1 from private.feature_settings f
                  where f.feature = p_feature
                    and ((select private.is_admin())
                      or private.member_has_feature(f.feature, (select auth.uid()))))
$$;
comment on function private.feature_open(text) is
  'Whether the caller may use a feature: an active member whom its audience holds, and also that of the feature it is a part of, or a full administrator.';
revoke all on function private.feature_open(text) from public, anon, authenticated, service_role;

create function private.feature_state(p_feature text, p_previews text[])
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not (select private.is_member()) then 'off'
    else coalesce((
      select case
          when private.member_has_feature(f.feature, (select auth.uid())) then 'on'
          when (select private.is_admin())
           and (private.feature_given(f.feature, (select auth.uid())) or (f.selectable and f.feature = any (p_previews)))
           and (f.part_of is null or private.feature_given(f.part_of, (select auth.uid())) or f.part_of = any (p_previews)) then 'preview'
          else 'off'
        end
        from private.feature_settings f where f.feature = p_feature), 'off')
  end
$$;
comment on function private.feature_state(text, text[]) is
  'What the caller is shown of a feature: "on", "preview" for a full administrator who asked for it, or "off". A part follows what it belongs to. A preview exists for the features that can be given to single members.';
revoke all on function private.feature_state(text, text[]) from public, anon, authenticated, service_role;

create function public.my_features()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(f.feature, private.feature_state(f.feature, mine.previews)), '{}'::jsonb)
    from private.feature_settings f
   cross join (select coalesce(array_agg(p.feature), '{}') as previews from private.feature_previews p where p.user_id = (select auth.uid())) mine
$$;
comment on function public.my_features() is
  'What the caller is shown of each feature: "on", "preview" (kept with their account) or "off". Everything a page needs to know about availability, in one answer.';
revoke all on function public.my_features() from public, anon, authenticated, service_role;
grant execute on function public.my_features() to authenticated;

-- The members whose upcoming shows have an artist of their bucket list, whom nobody told yet: what the job announces, and what turning the alerts on
-- again settles without a word.
create function private.bucket_list_matches(p_now timestamp with time zone)
returns table (user_id uuid, artist_id uuid, show_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct b.user_id, b.artist_id, s.id
    from public.artist_bucket_list b
    join public.show_lineup l on l.artist_id = b.artist_id
    join public.shows s on s.id = l.show_id and s.recycled_at is null and s.lifecycle_status is null
                       and s.date_time > p_now and s.date_time < p_now + interval '1 year'
   where b.alerts
     and private.account_is_active(b.user_id)
     and private.member_has_feature('bucket_list', b.user_id)
     and not exists (select 1 from public.member_preferences m where m.user_id = b.user_id and m.feature_visibility -> 'bucket_list' = 'false'::jsonb)
     and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = b.user_id and r.status in ('going', 'maybe'))
     and not exists (select 1 from private.bucket_list_alerts x where x.user_id = b.user_id and x.artist_id = b.artist_id and x.show_id = s.id)
$$;
revoke all on function private.bucket_list_matches(timestamp with time zone) from public, anon, authenticated, service_role;

create function private.settle_features(p_features text[], p_before text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Gone for somebody: what waits to be sent is called off, and what nobody has seen yet is taken back, so that it can be made again under its key.
  update public.notification_deliveries d set status = 'cancelled', leased_until = null
    from public.notifications n join private.feature_settings f on f.category = n.category
   where n.id = d.notification_id and d.status = 'pending' and f.feature = any (p_features) and not private.member_has_feature(f.feature, n.user_id);
  delete from public.notifications n using private.feature_settings f
   where f.category = n.category and f.feature = any (p_features) and n.visible_at > now() and n.read_at is null and n.dismissed_at is null
     and not private.member_has_feature(f.feature, n.user_id);
  -- There for somebody who did not have it: the alerts begin with the next show, not with all that were added meanwhile.
  if 'bucket_list' = any (p_features) then
    insert into private.bucket_list_alerts (user_id, artist_id, show_id, sent_at)
      select m.user_id, m.artist_id, m.show_id, now() from private.bucket_list_matches(now()) m where not ('bucket_list ' || m.user_id::text = any (p_before))
      on conflict do nothing;
  end if;
end;
$$;
comment on function private.settle_features(text[], text[]) is
  'After a change of who has a feature: nothing of it stays in the notification queue for whoever lost it, and whoever has it again is not told everything that happened meanwhile. "before" names feature and member of who had it.';
revoke all on function private.settle_features(text[], text[]) from public, anon, authenticated, service_role;

-- What an administrator previews is not part of it: it changes nothing for anybody else, so it makes nobody's changes outdated.
create function private.features_revision()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select pg_catalog.md5(coalesce((select string_agg(f.feature || ' ' || f.audience, ',' order by f.feature) from private.feature_settings f), '')
    || '|' || coalesce((select string_agg(a.feature || ' ' || a.user_id::text, ',' order by a.feature, a.user_id) from private.feature_access a), '')
    || '|' || coalesce((select string_agg(r.feature || ' ' || r.code || ' ' || (r.passed_at is not null)::text, ',' order by r.feature, r.code) from private.feature_requirements r), ''))
$$;
comment on function private.features_revision() is
  'One word for the whole state of the register, the lists and the checks: it differs as soon as anything of it changed.';
revoke all on function private.features_revision() from public, anon, authenticated, service_role;

-- The one place where an audience or a list changes. Callers have asked for a full administrator; it is asked again after the wait. All or nothing: a
-- refusal undoes what stands before it.
create function private.change_features(p_changes jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_change jsonb;
  v_row private.feature_settings%rowtype;
  v_audience text;
  v_open text;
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
    if v_audience <> 'nobody' then
      select string_agg(r.code, ', ' order by r.position) into v_open from private.feature_requirements r where r.feature = v_row.feature and r.passed_at is null;
      if v_open is not null then
        raise exception using errcode = '55000', message = v_row.label || ': required checks are still open: ' || v_open || '.', hint = 'requirements', detail = v_open;
      end if;
    end if;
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
revoke all on function private.change_features(jsonb) from public, anon, authenticated, service_role;

create function public.apply_feature_changes(p_revision text, p_changes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  v_done integer;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
  end if;
  if p_revision is null or p_changes is null or not coalesce(jsonb_typeof(p_changes) = 'array' and jsonb_array_length(p_changes) between 1 and 60, false) or exists (
      select 1 from jsonb_array_elements(p_changes) c
       where not coalesce(jsonb_typeof(c) = 'object' and (c - array['feature', 'audience', 'add', 'remove', 'preview']) = '{}'::jsonb and jsonb_typeof(c -> 'feature') = 'string'
                          and jsonb_typeof(coalesce(c -> 'audience', '""'::jsonb)) = 'string' and jsonb_typeof(coalesce(c -> 'add', '[]'::jsonb)) = 'array'
                          and jsonb_typeof(coalesce(c -> 'remove', '[]'::jsonb)) = 'array' and jsonb_typeof(coalesce(c -> 'preview', 'true'::jsonb)) = 'boolean', false)) then
    raise exception using errcode = '22023', message = 'These changes could not be understood.';
  end if;
  if (select count(distinct c ->> 'feature') <> count(*) from jsonb_array_elements(p_changes) c) or exists (
      select 1 from jsonb_array_elements(p_changes) c cross join lateral jsonb_array_elements(coalesce(c -> 'add', '[]'::jsonb) || coalesce(c -> 'remove', '[]'::jsonb)) m
       where jsonb_typeof(m) <> 'string' or (m #>> '{}') !~ v_id) or exists (
      select 1 from jsonb_array_elements(p_changes) c cross join lateral jsonb_array_elements(coalesce(c -> 'add', '[]'::jsonb) || coalesce(c -> 'remove', '[]'::jsonb)) m
       group by c ->> 'feature', m having count(*) > 1) then
    raise exception using errcode = '22023', message = 'These changes could not be understood.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('private.feature_settings'));
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
  end if;
  -- Any difference counts, also in another feature: who is affected was worked out from all of it.
  if p_revision <> private.features_revision() then
    raise exception using errcode = 'PT409', message = 'This changed since you opened it. Look at it again.', hint = 'stale';
  end if;
  v_done := private.change_features(p_changes);
  return jsonb_build_object('status', case when v_done > 0 then 'updated' else 'unchanged' end, 'revision', private.features_revision());
end;
$$;
comment on function public.apply_feature_changes(text, jsonb) is
  'Full administrators: who has which features, all changes at once or none: [{"feature", "audience", "add": [members], "remove": [members], "preview": true or false, for the caller alone}]. It names the state that was seen (public.admin_features, "revision"; an outdated one is refused), refuses while a required check is open, and writes the audit log.';
revoke all on function public.apply_feature_changes(text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.apply_feature_changes(text, jsonb) to authenticated;

create or replace function public.set_feature_enabled(p_feature text, p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
  end if;
  if p_enabled is null then
    raise exception using errcode = '22023', message = 'Choose on or off.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('private.feature_settings'));
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change feature availability.';
  end if;
  return jsonb_build_object('status', case when private.change_features(jsonb_build_array(jsonb_build_object('feature', p_feature, 'audience', case when p_enabled then 'everyone' else 'nobody' end))) > 0
                                        then 'updated' else 'unchanged' end, 'enabled', p_enabled);
end;
$$;
comment on function public.set_feature_enabled(text, boolean) is
  'The switch of 2.3.5 and before: everyone or nobody, by the rules of public.apply_feature_changes. It leaves one release after 2.3.6.';
revoke all on function public.set_feature_enabled(text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_feature_enabled(text, boolean) to authenticated;

create function public.record_feature_requirement(p_feature text, p_code text, p_passed boolean, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row private.feature_settings%rowtype;
  v_was boolean;
  v_note text := pg_catalog.btrim(p_note);
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can record a check.';
  end if;
  if p_passed is null or v_note is null or char_length(v_note) not between 3 and 300 then
    raise exception using errcode = '22023', message = 'Write what you saw, in 3 to 300 characters.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('private.feature_settings'));
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can record a check.';
  end if;
  select * into v_row from private.feature_settings f where f.feature = p_feature;
  select r.passed_at is not null into v_was from private.feature_requirements r where r.feature = p_feature and r.code = p_code for update;
  if v_was is null then
    raise exception using errcode = '22023', message = 'Unknown check.';
  end if;
  if v_was = p_passed then
    return jsonb_build_object('status', 'unchanged', 'passed', v_was);
  end if;
  -- Nobody may have a feature with an open check, so it is turned off before a check is taken back.
  if not p_passed and v_row.audience <> 'nobody' then
    raise exception using errcode = '55000', message = 'Turn the feature off for members first.', hint = 'available';
  end if;
  update private.feature_requirements r
     set passed_at = case when p_passed then now() end, passed_by = case when p_passed then (select auth.uid()) end, note = v_note
   where r.feature = p_feature and r.code = p_code;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
    values (private.audit_event(), 'feature_setting', v_row.audit_id, v_row.label, 'updated',
            jsonb_build_object('check', jsonb_build_object('to', p_code), 'passed', jsonb_build_object('from', v_was, 'to', p_passed), 'note', jsonb_build_object('to', v_note)));
  return jsonb_build_object('status', 'updated', 'passed', p_passed);
end;
$$;
comment on function public.record_feature_requirement(text, text, boolean, text) is
  'Full administrators: records that a required check of a feature has passed, or takes that back, with a note. A check is never deleted. Audited.';
revoke all on function public.record_feature_requirement(text, text, boolean, text) from public, anon, authenticated, service_role;
grant execute on function public.record_feature_requirement(text, text, boolean, text) to authenticated;

create function public.admin_features()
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
          from private.feature_access a join public.profiles p on p.id = a.user_id where a.feature = f.feature), '[]'::jsonb),
        'requirements', coalesce((select jsonb_agg(jsonb_build_object('code', r.code, 'sentence', r.sentence, 'passed_at', r.passed_at,
            'passed_by', (select b.display_name from public.profiles b where b.id = r.passed_by), 'note', r.note) order by r.position)
          from private.feature_requirements r where r.feature = f.feature), '[]'::jsonb)) order by f.label) from private.feature_settings f));
end;
$$;
comment on function public.admin_features() is
  'Full administrators: each feature with who has it, the selected members and the required checks, what the caller previews, how many active members there are, and the revision a change has to name.';
revoke all on function public.admin_features() from public, anon, authenticated, service_role;
grant execute on function public.admin_features() to authenticated;

-- The four older questions, answered from the same place. Rights and comments of these functions stay as they are.
create or replace function private.journal_open()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
as $$ select private.feature_open('journal') $$;

-- Studio's writers ask for the part they write. Rights and comments stay as they are. Reading and deleting one's own creations asks for none of it.
create or replace function public.tear_studio_stub(p_save uuid, p_stub uuid, p_show uuid, p_facts jsonb, p_document jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.studio_creations;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Studio' using errcode = '42501';
  end if;
  if p_save is null or p_stub is null or p_show is null or not private.studio_facts_ok(p_facts) or not private.studio_stub_ok(p_document) then
    raise exception 'This stub cannot be saved as it is' using errcode = '22023';
  end if;
  perform private.studio_lock(v_user);
  select * into v_old from public.studio_creations c where c.id = p_stub;
  if found then
    if v_old.user_id <> v_user then return jsonb_build_object('status', 'not_found'); end if;
    -- The answer to this very save got lost: it is given again, and nothing is done twice. This holds also after Studio was turned off.
    if v_old.last_save = p_save then return jsonb_build_object('status', 'saved', 'revision', v_old.revision); end if;
    return jsonb_build_object('status', 'revision', 'revision', v_old.revision, 'save', v_old.last_save);
  end if;
  if not (select private.feature_open('ticket_stubs')) then return jsonb_build_object('status', 'off'); end if;
  -- A ticket is torn for a show the member went to, whose day at the venue has come and which was neither postponed nor cancelled (MIG-152). The show row is held until the stub stands.
  perform 1 from public.shows s where s.id = p_show and s.recycled_at is null for key share;
  if not found or not exists (
    select 1 from public.shows s join public.rsvps r on r.show_id = s.id and r.user_id = v_user and r.status = 'going'
      left join public.venues v on v.id = s.venue_id
     where s.id = p_show and s.lifecycle_status is null
       and (s.date_time at time zone private.show_zone(v.time_zone))::date <= (now() at time zone private.show_zone(v.time_zone))::date) then
    return jsonb_build_object('status', 'not_attended');
  end if;
  if exists (select 1 from public.studio_creations c where c.user_id = v_user and c.show_id = p_show) then
    return jsonb_build_object('status', 'exists');
  end if;
  insert into public.studio_creations (id, user_id, kind, show_id, facts, document, last_save)
    values (p_stub, v_user, 'stub', p_show, p_facts, p_document, p_save);
  return jsonb_build_object('status', 'saved', 'revision', 1);
end;
$$;

create or replace function public.note_studio_stub(p_save uuid, p_stub uuid, p_base integer, p_note text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.studio_creations;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Studio' using errcode = '42501';
  end if;
  if p_save is null or p_stub is null or p_base is null or not private.studio_line(to_jsonb(p_note), 60) then
    raise exception 'This note cannot be saved as it is' using errcode = '22023';
  end if;
  perform private.studio_lock(v_user);
  select * into v_old from public.studio_creations c where c.id = p_stub and c.user_id = v_user and c.kind = 'stub' for update;
  if not found then return jsonb_build_object('status', 'not_found'); end if;
  if v_old.last_save = p_save then return jsonb_build_object('status', 'saved', 'revision', v_old.revision); end if;
  if v_old.revision <> p_base then return jsonb_build_object('status', 'revision', 'revision', v_old.revision, 'save', v_old.last_save); end if;
  if not (select private.feature_open('ticket_stubs')) then return jsonb_build_object('status', 'off'); end if;
  update public.studio_creations c set document = jsonb_set(c.document, '{note}', to_jsonb(p_note)), last_save = p_save, revision = c.revision + 1, updated_at = now()
   where c.id = p_stub;
  return jsonb_build_object('status', 'saved', 'revision', v_old.revision + 1);
end;
$$;

create or replace function public.save_studio_festival(p_save uuid, p_festival uuid, p_base integer, p_document jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_old public.studio_creations;
  v_new boolean;
begin
  if not (select private.is_member()) then
    raise exception 'Only members have a Studio' using errcode = '42501';
  end if;
  if p_save is null or p_festival is null or p_base is null or p_base < 0 or not private.studio_festival_ok(p_document) then
    raise exception 'This festival cannot be saved as it is' using errcode = '22023';
  end if;
  perform private.studio_lock(v_user);
  select * into v_old from public.studio_creations c where c.id = p_festival for update;
  v_new := not found;
  if not v_new then
    if v_old.user_id <> v_user or v_old.kind <> 'festival' then return jsonb_build_object('status', 'not_found'); end if;
    if v_old.last_save = p_save then return jsonb_build_object('status', 'saved', 'revision', v_old.revision); end if;
    if v_old.revision <> p_base then return jsonb_build_object('status', 'revision', 'revision', v_old.revision, 'save', v_old.last_save); end if;
  elsif p_base <> 0 then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not (select private.feature_open('dream_festivals')) then return jsonb_build_object('status', 'off'); end if;
  if v_new then
    -- A member may have more after two accounts were joined; those stay, and can be changed.
    if (select count(*) from public.studio_creations c where c.user_id = v_user and c.kind = 'festival') >= 50 then
      return jsonb_build_object('status', 'full');
    end if;
    insert into public.studio_creations (id, user_id, kind, document, last_save) values (p_festival, v_user, 'festival', p_document, p_save);
    return jsonb_build_object('status', 'saved', 'revision', 1);
  end if;
  update public.studio_creations c set document = p_document, last_save = p_save, revision = c.revision + 1, updated_at = now() where c.id = p_festival;
  return jsonb_build_object('status', 'saved', 'revision', v_old.revision + 1);
end;
$$;

drop function private.studio_open();

create or replace function public.journal_access(p_preview boolean DEFAULT false)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
as $$ select private.feature_state('journal', case when p_preview then array['journal', 'studio'] else '{}' end) $$;

create or replace function public.studio_access(p_preview boolean DEFAULT false)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
as $$ select private.feature_state('studio', case when p_preview then array['studio'] else '{}' end) $$;

create or replace function public.venue_guide_access(p_preview boolean DEFAULT false)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
as $$ select private.feature_state('venue_guides', case when p_preview then array['venue_guides'] else '{}' end) $$;

-- Accounts.
create or replace function private.member_removal_plan(p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_name text;
  v_username text;
  v_avatar text;
  v_has_profile boolean := false;
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user and not u.is_anonymous) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select true, p.display_name, p.username, p.avatar_url into v_has_profile, v_name, v_username, v_avatar
    from public.profiles p where p.id = p_user;
  if not coalesce(v_has_profile, false) then
    return jsonb_build_object('status', 'not_a_member');
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'is_admin', exists (select 1 from public.app_admins a where a.user_id = p_user),
    'confirm_with', lower(coalesce(v_username, btrim(v_name))),
    'has_username', v_username is not null,
    'delete', jsonb_build_object(
      'show_costs',     (select count(*) from public.show_costs   where user_id = p_user),
      'show_costs_claimed', (select count(*) from public.show_costs where user_id = p_user and legacy_user_name is not null),
      'festival_costs', (select count(*) from public.festival_costs where user_id = p_user),
      'merch_items',    (select count(*) from public.merch_items  where user_id = p_user),
      'merch_claimed',  (select count(*) from public.merch_items  where user_id = p_user and legacy_user_name is not null),
      'merch_images',   (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_user),
      'user_badges',    (select count(*) from public.user_badges  where user_id = p_user),
      'user_artists',   (select count(*) from public.user_artists where user_id = p_user),
      'rsvps',          (select count(*) from public.rsvps        where user_id = p_user and name is null),
      'ticket_status',  (select count(*) from public.show_ticket_status  where user_id = p_user),
      'ticket_private', (select count(*) from public.show_ticket_private where user_id = p_user),
      'attendance_selections', (select count(*) from public.show_attendance_selections where user_id = p_user),
      'profile_photo',  case when v_avatar is null then 0 else 1 end),
    'detach', jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id = p_user and name is not null)),
    'shared_shows', (
      select count(distinct r.show_id) from public.rsvps r
       where r.user_id = p_user and r.name is null and r.status = 'going'
         and exists (select 1 from public.rsvps o where o.show_id = r.show_id and o.status = 'going' and o.id <> r.id)),
    'release_legacy_identities', (select count(*) from public.legacy_identities where user_id = p_user),
    'retire_usernames', (select count(*) from public.member_usernames where user_id = p_user),
    'anonymise_invitations', (select count(*) from public.invitations where used_by = p_user),
    'anonymise_audit_events', (select count(*) from private.audit_events where actor_id = p_user)
                            + (select count(*) from private.registration_policy_audit where changed_by = p_user),
    -- Counts only (WS-Q). These rows go with the account through the foreign keys that cascade from it; the removal does not delete them
    -- itself, so the plan states them for the administrator and the removal does not compare them.
    'also_removed', jsonb_build_object(
      'permissions',         (select count(*) from private.admin_permissions where user_id = p_user),
      'feature_access',      (select count(*) from private.feature_access where user_id = p_user),
      'goals',               (select count(*) from public.member_goals where user_id = p_user),
      'bucket_list',         (select count(*) from public.artist_bucket_list where user_id = p_user)
                           + (select count(*) from public.artist_bucket_history where user_id = p_user),
      'explore_progress',    (select count(*) from public.explore_progress where user_id = p_user),
      'companion_items',     (select count(*) from public.companion_checklist_items where user_id = p_user)
                           + (select count(*) from public.companion_set_picks where user_id = p_user)
                           + (select count(*) from public.companion_arrivals where user_id = p_user),
      'festival_costs',      (select count(*) from public.festival_costs where user_id = p_user),
      'attendance_reviews',  (select count(*) from public.attendance_reviews where user_id = p_user),
      'notifications',       (select count(*) from public.notifications where user_id = p_user),
      'push_devices',        (select count(*) from public.push_subscriptions where user_id = p_user),
      'calendar_feed',       (select count(*) from private.calendar_feed_credentials where user_id = p_user))
  );
end;
$function$;

create or replace function private.remove_member_data(p_user uuid, p_actor uuid, p_confirm text, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_plan jsonb;
  v_n bigint;
  v_audit bigint;
begin
  perform private.lock_member_for_removal(p_user);
  v_plan := private.member_removal_plan(p_user);
  if v_plan ->> 'status' <> 'ok' then
    raise exception using errcode = 'P0002', message = 'That account is not a member.', hint = 'not_found';
  end if;
  if p_actor is not null and p_actor = p_user then
    raise exception using errcode = '23503', message = 'You cannot remove your own account.', hint = 'self';
  end if;
  if (v_plan ->> 'is_admin')::boolean and not exists (select 1 from public.app_admins a where a.user_id <> p_user) then
    raise exception using errcode = '23503', message = 'The last administrator cannot be removed.', hint = 'last_admin';
  end if;
  if p_digest is distinct from private.member_removal_digest(v_plan) then
    raise exception using errcode = 'PT409', message = 'This member changed after the preview. Review the impact again.', hint = 'stale';
  end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> (v_plan ->> 'confirm_with') then
    raise exception using errcode = '22023', message = 'The confirmation does not match.', hint = 'confirmation';
  end if;

  -- Personal data: deleted. Awards, expenses, merchandise (with its image records), follows and private ticket records of the
  -- account, whether created natively or attached to it from a legacy identity. Each statement is held to the approved count.
  delete from public.merch_item_images where merch_item_id in (select m.id from public.merch_items m where m.user_id = p_user);
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,merch_images}');
  delete from public.merch_items where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,merch_items}');
  delete from public.show_costs where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,show_costs}');
  delete from public.festival_costs where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,festival_costs}');
  delete from public.user_badges where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,user_badges}');
  delete from public.user_artists where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,user_artists}');
  delete from public.show_ticket_status where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,ticket_status}');
  delete from public.show_ticket_private where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,ticket_private}');
  delete from public.show_attendance_selections where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,attendance_selections}');
  -- Native RSVPs belong only to the account; a claimed RSVP carries its legacy name and is history (detached below).
  delete from public.rsvps where user_id = p_user and name is null;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{delete,rsvps}');
  update public.rsvps set user_id = null where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{detach,rsvps}');

  -- The claimed legacy identities return to the pool of unclaimed identities.
  update public.legacy_identities
     set user_id = null, claimed_at = null, claimed_via_invitation_id = null
   where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{release_legacy_identities}');

  -- What must stay, without the person.
  update public.invitations
     set email = 'removed-' || id::text || '@removed.invalid'
   where used_by = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{anonymise_invitations}');
  update private.audit_events
     set actor_name = 'Removed member', actor_username = null
   where actor_id = p_user;
  get diagnostics v_audit = row_count;
  -- Entries about the person's own rights keep what changed, without the name.
  update private.audit_changes
     set entity_label = 'Removed member'
   where entity_type in ('member_permissions', 'administrator', 'feature_access') and entity_id = p_user;
  update private.registration_policy_audit
     set changed_by_name = 'Removed member'
   where changed_by = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_audit + v_n, v_plan, '{anonymise_audit_events}');

  -- The profile (preferences and attendance state cascade), then the usernames become tombstones.
  delete from public.profiles where id = p_user;
  get diagnostics v_n = row_count;
  if v_n <> 1 then
    raise exception using errcode = 'PT409', hint = 'stale', message = 'This member changed while the removal was running. Nothing was removed. Review the impact again.';
  end if;
  update public.member_usernames set user_id = null, retired_at = now() where user_id = p_user;
  get diagnostics v_n = row_count;
  perform private.require_removal_count(v_n, v_plan, '{retire_usernames}');

  insert into private.member_removals (removed_by, user_sha256, outcome)
  values (p_actor, encode(sha256(convert_to(p_user::text, 'UTF8')), 'hex'), v_plan - 'status' - 'confirm_with' - 'has_username');

  return v_plan;
end;
$function$;

create or replace function private.join_access(p_consolidation uuid, p_canonical uuid, p_secondary uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  with gone as (delete from private.admin_permissions a where a.user_id = p_secondary returning a.*)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select p_consolidation, 'admin_permissions', 'superseded', to_jsonb(g) from gone g;
  -- A feature is no right over others: whoever had it keeps it.
  insert into private.feature_access (feature, user_id, given_by, given_at)
    select a.feature, p_canonical, a.given_by, a.given_at from private.feature_access a where a.user_id = p_secondary
    on conflict (feature, user_id) do nothing;
  with gone as (delete from private.feature_access a where a.user_id = p_secondary returning a.*)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select p_consolidation, 'feature_access', 'moved', to_jsonb(g) from gone g;
end;
$$;

create or replace function private.consolidation_plan(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  a         public.profiles;
  b         public.profiles;
  v_blocked text;
  v_done    private.account_consolidations;
begin
  if p_canonical is null or p_secondary is null or p_canonical = p_secondary then
    return jsonb_build_object('status', 'same_account');
  end if;
  select * into v_done from private.account_consolidations c
   where c.canonical_user_id = p_canonical and c.secondary_sha256 = encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex');
  if found then
    return jsonb_build_object('status', 'already_consolidated', 'consolidation_id', v_done.id, 'counts', v_done.counts);
  end if;
  select * into a from public.profiles p where p.id = p_canonical;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'canonical'); end if;
  select * into b from public.profiles p where p.id = p_secondary;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'secondary'); end if;

  v_blocked := case
    when exists (select 1 from public.app_admins x where x.user_id = p_secondary) then 'secondary_is_administrator'
    when exists (select 1 from auth.users u where u.id in (p_canonical, p_secondary) and (u.email_confirmed_at is null or u.is_anonymous)) then 'email_not_verified'
    when exists (select 1 from auth.users u where u.id = p_canonical and u.banned_until > now()) then 'canonical_is_frozen'
    when not exists (select 1 from auth.users u where u.id = p_secondary and u.banned_until > now()) then 'secondary_not_frozen'
    -- A frozen account cannot sign in or refresh, but a token issued before stays valid until it expires (at most one hour).
    when exists (select 1 from auth.sessions s where s.user_id = p_secondary
                  and greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC') > now() - interval '1 hour') then 'recent_session'
    when (p_adopt_photo and (a.avatar_url is not null or b.avatar_url is null)) or (p_adopt_bio and (a.bio is not null or b.bio is null)) then 'nothing_to_adopt'
  end;

  return jsonb_build_object(
    'status', 'ok',
    'blocked', v_blocked,
    'confirm_with', format('keep %s retire %s', lower(coalesce(a.username, btrim(a.display_name))), lower(coalesce(b.username, btrim(b.display_name)))),
    'choices', jsonb_build_object('adopt_photo', p_adopt_photo, 'adopt_bio', p_adopt_bio),
    'offer', jsonb_build_object('photo', a.avatar_url is null and b.avatar_url is not null, 'bio', a.bio is null and b.bio is not null),
    'rsvps', jsonb_build_object(
      'secondary', (select count(*) from public.rsvps x where x.user_id = p_secondary),
      'both_answered', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary),
      'secondary_wins', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical
                          where x.user_id = p_secondary and coalesce(x.updated_at, '-infinity') > coalesce(y.updated_at, '-infinity'))),
    'tickets', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_status x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_status x join public.show_ticket_status y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'ticket_details', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_private x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_private x join public.show_ticket_private y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'attendance_choices', jsonb_build_object(
      'secondary', (select count(*) from public.show_attendance_selections x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_attendance_selections x join public.show_attendance_selections y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'expenses', jsonb_build_object(
      'secondary', (select count(*) from public.show_costs x where x.user_id = p_secondary),
      'possible_duplicates', (select count(*) from public.show_costs x where x.user_id = p_secondary and exists (
          select 1 from public.show_costs y where y.user_id = p_canonical and y.show_id = x.show_id and y.category = x.category
             and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')))),
    'merchandise', jsonb_build_object(
      'secondary', (select count(*) from public.merch_items x where x.user_id = p_secondary),
      'images', (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_secondary)),
    'artists', jsonb_build_object(
      'secondary', (select count(*) from public.user_artists x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_artists x join public.user_artists y on y.artist_id = x.artist_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'achievements', jsonb_build_object(
      'secondary', (select count(*) from public.user_badges x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_badges x join public.user_badges y on y.user_id = p_canonical and y.badge_key = x.badge_key
                 and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0) where x.user_id = p_secondary)),
    -- WS-Q (MIG-099): the member-owned tables added in V2.2, counts only. Nothing here is dropped without being named: a goal that is
    -- not kept (the same goal with another target, or beyond the 12-goal limit) stays in the consolidation archive.
    'goals', jsonb_build_object(
      'secondary', (select count(*) from public.member_goals x where x.user_id = p_secondary),
      'identical', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target),
      'same_period_other_target', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target),
      'beyond_limit', greatest(
        (select count(*) from public.member_goals x where x.user_id = p_secondary and not exists (
            select 1 from public.member_goals y where y.user_id = p_canonical and y.kind = x.kind
               and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
               and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end))
        - greatest(12 - (select count(*) from public.member_goals y where y.user_id = p_canonical), 0), 0),
      -- One goal per kind, artist and period is the rule (member_goals_one_each). Said in words, so the preview explains the outcome.
      'explanation', concat_ws(' ',
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target) > 0
          then 'A goal of the retired account has the same kind, artist and period as a goal of the kept account with another target. A member keeps one such goal, so the kept account''s target stands and the other goal is saved, with its target, in the archive.' end,
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target) > 0
          then 'Identical goals are kept once.' end)),
    'bucket_list', jsonb_build_object(
      'secondary', (select count(*) from public.artist_bucket_list x where x.user_id = p_secondary),
      'both', (select count(*) from public.artist_bucket_list x join public.artist_bucket_list y on y.user_id = p_canonical and y.artist_id = x.artist_id where x.user_id = p_secondary),
      'earlier', (select count(*) from public.artist_bucket_history x where x.user_id = p_secondary)),
    'explore_progress', jsonb_build_object(
      'secondary', (select count(*) from public.explore_progress x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key where x.user_id = p_secondary),
      'secondary_ahead', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key
                           where x.user_id = p_secondary and x.revision > y.revision)),
    'explore_dismissal', jsonb_build_object(
      'secondary', (select count(*) from public.explore_home_dismissal x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_home_dismissal x join public.explore_home_dismissal y on y.user_id = p_canonical where x.user_id = p_secondary)),
    'arrivals', jsonb_build_object(
      'secondary', (select count(*) from public.companion_arrivals x where x.user_id = p_secondary),
      'both', (select count(*) from public.companion_arrivals x join public.companion_arrivals y on y.user_id = p_canonical and y.show_id = x.show_id where x.user_id = p_secondary)),
    -- Rights are not carried over (DEC-1019): said before, so that they can be given again on purpose.
    'permissions', jsonb_build_object(
      'secondary', (select count(*) from private.admin_permissions x where x.user_id = p_secondary),
      'explanation', case when exists (select 1 from private.admin_permissions x where x.user_id = p_secondary)
        then 'The permissions of the retired account are taken away and not handed on.' else '' end),
    'feature_access', (select count(*) from private.feature_access x where x.user_id = p_secondary
      and not exists (select 1 from private.feature_access y where y.user_id = p_canonical and y.feature = x.feature)),
    'historical_identities', (select count(*) from public.legacy_identities x where x.user_id = p_secondary),
    'usernames_retired', (select count(*) from public.member_usernames x where x.user_id = p_secondary),
    -- What a later Remove member of the duplicate would anonymise, and approvals that only its address could claim.
    'secondary_invitations_used', (select count(*) from public.invitations i where i.used_by = p_secondary),
    'secondary_audit_events', (select count(*) from private.audit_events e where e.actor_id = p_secondary),
    'secondary_pending_approvals', (select count(*) from public.invitations i
        join public.invitation_legacy_identities l on l.invitation_id = i.id
        join public.legacy_identities li on li.id = l.legacy_identity_id and li.user_id is null
        join auth.users u on lower(u.email) = i.email and u.id = p_secondary
       where i.revoked_at is null),
    'state', private.consolidation_fingerprint(p_canonical) || private.consolidation_fingerprint(p_secondary));
end;
$function$;

create or replace function private.consolidation_fingerprint(p_user uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return encode(sha256(convert_to(concat_ws('|',
    (select to_jsonb(p)::text from public.profiles p where p.id = p_user),
    (select to_jsonb(m)::text from public.member_preferences m where m.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.rsvps x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_ticket_status x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_ticket_private x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_attendance_selections x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id, x.entry_id) from public.show_attendance_entries x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.show_costs x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.merch_items x where x.user_id = p_user),
    (select string_agg(to_jsonb(i)::text, ',' order by i.id) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.user_artists x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.badge_key, x.scope_year) from public.user_badges x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.legacy_identities x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.username) from public.member_usernames x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.member_goals x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.artist_id) from public.artist_bucket_list x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.artist_bucket_history x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.guide_key) from public.explore_progress x where x.user_id = p_user),
    (select to_jsonb(x)::text from public.explore_home_dismissal x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.companion_arrivals x where x.user_id = p_user),
    (select concat(lower(u.email), u.email_confirmed_at, u.banned_until) from auth.users u where u.id = p_user),
    (select 'administrator' from public.app_admins a where a.user_id = p_user),
    (select string_agg(x.permission, ',' order by x.permission) from private.admin_permissions x where x.user_id = p_user),
    (select string_agg(x.feature, ',' order by x.feature) from private.feature_access x where x.user_id = p_user)
  ), 'UTF8')), 'hex');
end;
$function$;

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
