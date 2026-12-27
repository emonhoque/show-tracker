-- V2.2.5 (DEC-946, DEC-951): directory imports in one step, and the history of imports and exports.
--
-- 1. private.data_transfers: one short row per directory import or administrator export (who, when, what kind, file name, counts). No file and
--    no contents are kept. The old and new values of an import are in the audit log, as for every edit.
-- 2. public.run_data_import: saves the approved changes of one file for artists, venues, groups, release links or shows, all or nothing. Every change says
--    which value the administrator saw. Any other value by now refuses the whole import, so nothing newer is ever overwritten. Nothing is
--    deleted and a show is never created here. Calling it again with the same id returns the first result.
-- 3. public.record_data_export: notes a finished export.
-- 4. public.admin_data_transfers: the history for administrators, with the finished AI imports of private.show_imports, newest first.
--
-- Rights: the public functions refuse everybody but administrators, and so do the private ones, which write columns members have no grant on.
-- Compatibility: additive; the previous application does not call them. The audit log takes two more record types.
-- Rollback: drop the six functions and the table, delete audit changes of the two types and restore the constraint from the baseline.
begin;

create table private.data_transfers (
  id         uuid not null,
  created_by uuid not null,
  created_at timestamp with time zone default now() not null,
  direction  text not null,
  kind       text not null,
  format     text not null,
  file_name  text,
  row_count  integer not null,
  digest     text,
  result     jsonb not null,
  constraint data_transfers_pkey primary key (id),
  constraint data_transfers_direction check (direction in ('import', 'export')),
  constraint data_transfers_kind check (kind in ('artists', 'venues', 'groups', 'releases', 'shows')),
  constraint data_transfers_format check (format in ('csv', 'json')),
  constraint data_transfers_file_name check (file_name is null or char_length(file_name) between 1 and 200),
  constraint data_transfers_row_count check (row_count between 0 and 1000000)
);
create index data_transfers_newest on private.data_transfers using btree (created_at desc, id desc);
alter table private.data_transfers enable row level security;
revoke all on table private.data_transfers from public, anon, authenticated, service_role;
comment on table private.data_transfers is
  'One row per finished directory import or administrator export: who, when, kind, file name and counts, never contents (V2.2.5). Written and read only by the data transfer functions.';

alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type CHECK ((entity_type = ANY (ARRAY['show'::text, 'lineup'::text, 'group'::text, 'artist'::text, 'venue'::text, 'secret_badge'::text, 'badge_backfill'::text, 'show_import'::text, 'release'::text, 'release_matching'::text, 'invitation'::text, 'member_history'::text, 'account_consolidation'::text, 'discord_configuration'::text, 'timetable'::text, 'feature_setting'::text, 'data_import'::text, 'data_export'::text])));

-- Refuses when a value is no longer the one the administrator saw. Only fields that are about to change are compared.
create function private.check_import_expected(p_label text, p_current jsonb, p_expected jsonb, p_set jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_key text;
  v_seen jsonb;
  v_now jsonb;
begin
  for v_key in select k from jsonb_object_keys(p_set) k loop
    if not (coalesce(p_expected, '{}'::jsonb) ? v_key) then
      raise exception using errcode = '22023', message = format('%s: the value seen in the review is missing.', p_label);
    end if;
    -- A list (the other names of a venue) is the same in any order.
    v_seen := nullif(p_expected -> v_key, 'null'::jsonb);
    v_now := nullif(p_current -> v_key, 'null'::jsonb);
    if v_seen is distinct from v_now
       and (jsonb_typeof(v_seen) = 'array' and jsonb_typeof(v_now) = 'array' and v_seen @> v_now and v_now @> v_seen) is not true then
      raise exception using errcode = 'PT409', message = format('%s changed since the review. Check the file again. Nothing was saved.', p_label);
    end if;
  end loop;
end;
$$;
revoke all on function private.check_import_expected(text, jsonb, jsonb, jsonb) from public, anon, service_role;
grant execute on function private.check_import_expected(text, jsonb, jsonb, jsonb) to authenticated;

-- One artist, venue or group: changed when p_id is given, otherwise created from p_set. Returns its id. The audit triggers record it.
-- SECURITY DEFINER: members have no write grant on the Apple Music, SoundCloud, region and time zone columns; the administrator check is first.
create function private.apply_directory_change(p_kind text, p_id uuid, p_expected jsonb, p_set jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := p_id;
  v_current jsonb;
  v_next jsonb;
  v_label text;
  v_allowed text[];
  v_key text;
  v_names text[];
  v_name text;
  v_answer jsonb;
  v_holder text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import directories.';
  end if;
  if p_set is null or jsonb_typeof(p_set) <> 'object' or p_set = '{}'::jsonb then
    raise exception using errcode = '22023', message = 'A change in this import is empty.';
  end if;
  v_allowed := case p_kind
    when 'artists' then array['artist_name', 'disambiguation', 'spotify_id', 'image_url', 'apple_music_url', 'soundcloud_url']
    when 'venues' then array['name', 'city', 'address', 'region', 'country', 'time_zone', 'aliases']
    when 'groups' then array['name', 'type', 'description'] end;
  select k into v_key from jsonb_object_keys(p_set) k where v_allowed is null or not (k = any (v_allowed)) limit 1;
  if v_key is not null then
    raise exception using errcode = '22023', message = format('A file cannot change "%s".', v_key);
  end if;

  if p_id is not null then
    if p_kind = 'artists' then select to_jsonb(a) into v_current from public.artists a where a.id = p_id for update;
    elsif p_kind = 'venues' then
      perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
      select to_jsonb(v) || jsonb_build_object('aliases', private.venue_alias_list(v.id)) into v_current from public.venues v where v.id = p_id for update;
    else select to_jsonb(g) into v_current from public.show_series g where g.id = p_id for update; end if;
    if v_current is null then
      raise exception using errcode = 'PT409', message = 'A record in this file no longer exists. Check the file again. Nothing was saved.';
    end if;
  else
    v_current := '{}'::jsonb;
  end if;
  v_label := coalesce(v_current ->> 'artist_name', v_current ->> 'name', p_set ->> 'artist_name', p_set ->> 'name', 'A new record');
  if p_id is not null then
    -- The picture only comes along with a new Spotify profile, so it is not compared.
    perform private.check_import_expected(v_label, v_current, p_expected, p_set - 'image_url');
  end if;
  if p_set ? 'image_url' and not (p_set ? 'spotify_id') then
    raise exception using errcode = '22023', message = format('%s: a picture comes only with a Spotify profile.', v_label);
  end if;
  v_next := v_current || (p_set - 'aliases');

  if p_kind = 'artists' then
    if p_id is not null and (v_current ->> 'is_active')::boolean and v_next ->> 'spotify_id' is null then
      raise exception using errcode = '22023', message = format('%s: turn off release tracking before clearing the Spotify profile.', v_label);
    end if;
    select a.artist_name into v_holder from public.artists a
     where a.id is distinct from p_id
       and ((p_set ->> 'spotify_id' is not null and a.spotify_id = p_set ->> 'spotify_id')
         or (p_set ->> 'soundcloud_url' is not null and a.soundcloud_url = p_set ->> 'soundcloud_url')
         or (p_set ->> 'apple_music_url' is not null and a.apple_music_artist_id = substring(p_set ->> 'apple_music_url' from '([0-9]+)$')))
     limit 1;
    if v_holder is not null then
      raise exception using errcode = 'PT409', message = format('%s: that profile already belongs to %s. Nothing was saved.', v_label, v_holder);
    end if;
    if p_id is null then
      insert into public.artists (artist_name, disambiguation, spotify_id, spotify_url, image_url, apple_music_artist_id, apple_music_url, soundcloud_url, is_active, created_by)
      values (btrim(v_next ->> 'artist_name'), v_next ->> 'disambiguation', v_next ->> 'spotify_id', 'https://open.spotify.com/artist/' || (v_next ->> 'spotify_id'),
              v_next ->> 'image_url', substring(v_next ->> 'apple_music_url' from '([0-9]+)$'), v_next ->> 'apple_music_url', v_next ->> 'soundcloud_url', false, (select auth.uid())::text)
      returning id into v_id;
    else
      update public.artists a set artist_name = btrim(v_next ->> 'artist_name'), disambiguation = v_next ->> 'disambiguation',
             spotify_id = v_next ->> 'spotify_id',
             spotify_url = case when p_set ? 'spotify_id' then 'https://open.spotify.com/artist/' || (v_next ->> 'spotify_id') else a.spotify_url end,
             image_url = case when p_set ->> 'image_url' is not null then p_set ->> 'image_url' else a.image_url end,
             apple_music_artist_id = case when p_set ? 'apple_music_url' then substring(v_next ->> 'apple_music_url' from '([0-9]+)$') else a.apple_music_artist_id end,
             apple_music_url = v_next ->> 'apple_music_url', soundcloud_url = v_next ->> 'soundcloud_url'
       where a.id = p_id;
    end if;

  elsif p_kind = 'venues' then
    if (p_id is null or p_set ?| array['name', 'city']) and exists (
      select 1 from public.venues v where v.id is distinct from p_id and private.venue_key(v.name) = private.venue_key(v_next ->> 'name')
         and private.venue_key(v.city) = private.venue_key(v_next ->> 'city')) then
      raise exception using errcode = 'PT409', message = format('%s: another venue in that city already has this name. Nothing was saved.', v_label);
    end if;
    if p_id is null then
      insert into public.venues (name, city, address, region, country, time_zone)
      values (btrim(v_next ->> 'name'), btrim(v_next ->> 'city'), v_next ->> 'address', v_next ->> 'region', v_next ->> 'country', v_next ->> 'time_zone')
      returning id into v_id;
    elsif p_set - 'aliases' <> '{}'::jsonb then
      update public.venues v set name = btrim(v_next ->> 'name'), city = btrim(v_next ->> 'city'), address = v_next ->> 'address',
             region = v_next ->> 'region', country = v_next ->> 'country', time_zone = v_next ->> 'time_zone'
       where v.id = p_id;
    end if;
    if p_set ? 'aliases' then
      if jsonb_typeof(p_set -> 'aliases') not in ('array', 'null') or (jsonb_typeof(p_set -> 'aliases') = 'array' and jsonb_array_length(p_set -> 'aliases') > 20) then
        raise exception using errcode = '22023', message = format('%s: list at most 20 other names.', v_label);
      end if;
      select coalesce(array_agg(n.value), '{}') into v_names from jsonb_array_elements_text(coalesce(nullif(p_set -> 'aliases', 'null'::jsonb), '[]'::jsonb)) n;
      for v_name in select a.alias from public.venue_aliases a where a.venue_id = v_id
         and not (a.alias_key = any (select private.venue_key(n) from unnest(v_names) n)) loop
        perform public.remove_venue_alias(v_id, v_name);
      end loop;
      foreach v_name in array v_names loop
        v_answer := public.add_venue_alias(v_id, v_name);
        if v_answer ->> 'status' = 'ambiguous' then
          raise exception using errcode = 'PT409', message = format('%s: "%s" is already a name of %s. Nothing was saved.', v_label, v_name, v_answer #>> '{conflict,name}');
        end if;
      end loop;
    end if;

  else
    if p_id is null then
      insert into public.show_series (name, type, description) values (btrim(v_next ->> 'name'), v_next ->> 'type', v_next ->> 'description') returning id into v_id;
    else
      update public.show_series g set name = btrim(v_next ->> 'name'), type = v_next ->> 'type', description = v_next ->> 'description' where g.id = p_id;
    end if;
  end if;
  return v_id;
exception
  when unique_violation then
    raise exception using errcode = 'PT409', message = format('%s: that profile already belongs to another artist. Nothing was saved.', v_label);
  when check_violation or not_null_violation then
    raise exception using errcode = '22023', message = format('%s: a value in this import is not allowed.', v_label);
end;
$$;
comment on function private.apply_directory_change(text, uuid, jsonb, jsonb) is
  'Administrators only: changes or creates one artist, venue or group for an import, after comparing every field with the value seen in the review (V2.2.5).';
revoke all on function private.apply_directory_change(text, uuid, jsonb, jsonb) from public, anon, service_role;
grant execute on function private.apply_directory_change(text, uuid, jsonb, jsonb) to authenticated;

-- Finds the finished operation with this id, or stores a finished one and its line in the audit log.
create function private.keep_data_transfer(p_id uuid, p_direction text, p_kind text, p_format text, p_file_name text, p_rows integer, p_digest text, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_done private.data_transfers;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import or export.';
  end if;
  if p_id is null then
    raise exception using errcode = '22023', message = 'The import request is not valid.';
  end if;
  select * into v_done from private.data_transfers t where t.id = p_id;
  if found then
    if v_done.created_by <> (select auth.uid()) or v_done.direction <> p_direction or v_done.digest is distinct from p_digest then
      raise exception using errcode = 'PT409', message = 'Start a new import for the revised file.';
    end if;
    return v_done.result || jsonb_build_object('replayed', true);
  end if;
  if p_result is null then return null; end if;
  insert into private.data_transfers (id, created_by, direction, kind, format, file_name, row_count, digest, result)
  values (p_id, (select auth.uid()), p_direction, p_kind, p_format, nullif(left(btrim(p_file_name), 200), ''), p_rows, p_digest, p_result);
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'data_' || p_direction, p_id, initcap(p_kind), 'created',
          jsonb_build_object('rows', jsonb_build_object('to', p_rows))
          || case when p_direction = 'import' then jsonb_build_object('changed', jsonb_build_object('to', p_result -> 'changed'), 'created', jsonb_build_object('to', p_result -> 'created')) else '{}'::jsonb end);
  return p_result;
end;
$$;
revoke all on function private.keep_data_transfer(uuid, text, text, text, text, integer, text, jsonb) from public, anon, service_role;
grant execute on function private.keep_data_transfer(uuid, text, text, text, text, integer, text, jsonb) to authenticated;

-- p_changes: a list of at most 1000 { "id": uuid | null, "expected": {...}, "set": {...} }; no id creates an artist, venue or group.
-- A show also takes "lineup" with "lineup_revision" and "set_times", as public.save_show_details does.
create function public.run_data_import(p_id uuid, p_kind text, p_format text, p_file_name text, p_rows integer, p_changes jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_digest text;
  v_result jsonb;
  v_change jsonb;
  v_id uuid;
  v_ids uuid[] := '{}';
  v_changed integer := 0;
  v_created integer := 0;
  v_show public.shows;
  v_answer jsonb;
  v_url text;
  v_label text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import directories.';
  end if;
  if p_kind is null or p_kind not in ('artists', 'venues', 'groups', 'releases', 'shows') or p_format is null or p_format not in ('csv', 'json')
     or p_rows is null or p_rows not between 1 and 5000
     or p_changes is null or jsonb_typeof(p_changes) <> 'array' or jsonb_array_length(p_changes) not between 1 and 1000 then
    raise exception using errcode = '22023', message = 'The import has no changes or too many.';
  end if;
  -- One import at a time, shared with the AI importer.
  perform pg_advisory_xact_lock(4170171);
  v_digest := encode(sha256(convert_to(jsonb_build_array(p_kind, p_changes)::text, 'UTF8')), 'hex');
  v_result := private.keep_data_transfer(p_id, 'import', p_kind, p_format, p_file_name, p_rows, v_digest, null);
  if v_result is not null then return v_result; end if;

  if exists (select 1 from jsonb_array_elements(p_changes) c where nullif(c ->> 'id', '') is not null group by c ->> 'id' having count(*) > 1) then
    raise exception using errcode = '22023', message = 'The import changes one record twice.';
  end if;

  for v_change in select c.value from jsonb_array_elements(p_changes) c loop
    v_id := nullif(v_change ->> 'id', '')::uuid;
    if p_kind in ('artists', 'venues', 'groups') then
      v_id := private.apply_directory_change(p_kind, v_id, v_change -> 'expected', v_change -> 'set');
      if nullif(v_change ->> 'id', '') is null then v_created := v_created + 1; else v_changed := v_changed + 1; end if;

    elsif p_kind = 'releases' then
      if v_id is null or (v_change -> 'set') - 'apple_music_url' <> '{}'::jsonb or not ((v_change -> 'set') ? 'apple_music_url') then
        raise exception using errcode = '22023', message = 'A file changes only the Apple Music link of releases that exist.';
      end if;
      select r.name into v_label from public.releases r where r.id = v_id;
      if not found then raise exception using errcode = 'PT409', message = 'A release in this file no longer exists. Check the file again. Nothing was saved.'; end if;
      perform private.check_import_expected(v_label, (select jsonb_build_object('apple_music_url', r.apple_music_url) from public.releases r where r.id = v_id), v_change -> 'expected', v_change -> 'set');
      v_url := v_change -> 'set' ->> 'apple_music_url';
      v_answer := public.set_release_apple_music(v_id, coalesce(substring(v_url from 'i=([0-9]+)$'), substring(v_url from '([0-9]+)$')), v_url,
        case when v_url is null then null when v_url ~ 'i=[0-9]+$' then 'song' else 'album' end, (select r.apple_music_id from public.releases r where r.id = v_id));
      if v_answer ->> 'status' not in ('linked', 'unlinked', 'unchanged', 'updated') then
        raise exception using errcode = '22023', message = format('%s: the Apple Music link is not valid. Nothing was saved.', v_label);
      end if;
      v_changed := v_changed + 1;

    else
      if v_id is null then
        raise exception using errcode = '22023', message = 'New shows come only through the AI Importer.';
      end if;
      if coalesce(v_change -> 'set', '{}'::jsonb) - array['ticket_url', 'ticket_provider', 'google_photos_url', 'notes', 'series_id'] <> '{}'::jsonb then
        raise exception using errcode = '22023', message = 'A file cannot change the title, date, venue or city of a show.';
      end if;
      perform private.lock_checked_show_write();
      select * into v_show from public.shows s where s.id = v_id for no key update;
      if not found then raise exception using errcode = 'PT409', message = 'A show in this file no longer exists. Check the file again. Nothing was saved.'; end if;
      if v_show.recycled_at is not null then raise exception using errcode = 'PT409', message = format('%s is in the recycling bin. Nothing was saved.', v_show.title); end if;
      if jsonb_typeof(v_change -> 'lineup') = 'array' then
        if v_show.date_time <= now() then
          raise exception using errcode = '22023', message = format('%s: the lineup of a past show is not changed by a file.', v_show.title);
        end if;
        if v_change ->> 'lineup_revision' is null then
          raise exception using errcode = '22023', message = format('%s: the lineup seen in the review is missing.', v_show.title);
        end if;
      end if;
      perform private.check_import_expected(v_show.title, to_jsonb(v_show), v_change -> 'expected', coalesce(v_change -> 'set', '{}'::jsonb));
      if v_change -> 'set' ->> 'series_id' is not null and not exists (select 1 from public.show_series g where g.id = (v_change -> 'set' ->> 'series_id')::uuid) then
        raise exception using errcode = 'PT409', message = format('%s: the group no longer exists. Nothing was saved.', v_show.title);
      end if;
      perform public.save_show_details(v_id, coalesce(v_change -> 'set', '{}'::jsonb), case when jsonb_typeof(v_change -> 'lineup') = 'array' then v_change -> 'lineup' end,
        (v_change ->> 'lineup_revision')::integer,
        jsonb_build_object('ticket_url', v_show.ticket_url, 'ticket_provider', v_show.ticket_provider, 'poster_url', v_show.poster_url),
        case when jsonb_typeof(v_change -> 'set_times') = 'array' then v_change -> 'set_times' end, null);
      v_changed := v_changed + 1;
    end if;
    v_ids := v_ids || v_id;
  end loop;

  return private.keep_data_transfer(p_id, 'import', p_kind, p_format, p_file_name, p_rows, v_digest,
    jsonb_build_object('operation', p_id, 'kind', p_kind, 'changed', v_changed, 'created', v_created, 'ids', to_jsonb(v_ids)));
end;
$$;
comment on function public.run_data_import(uuid, text, text, text, integer, jsonb) is
  'Administrators: saves the approved changes of one directory or show file in one transaction, each compared with the value seen in the review. Never deletes a record or creates a show (V2.2.5).';
revoke all on function public.run_data_import(uuid, text, text, text, integer, jsonb) from public, anon, service_role;
grant execute on function public.run_data_import(uuid, text, text, text, integer, jsonb) to authenticated;

create function public.record_data_export(p_id uuid, p_kind text, p_format text, p_file_name text, p_rows integer)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import or export.';
  end if;
  perform private.keep_data_transfer(p_id, 'export', p_kind, p_format, p_file_name, p_rows, null, jsonb_build_object('operation', p_id, 'kind', p_kind));
end;
$$;
comment on function public.record_data_export(uuid, text, text, text, integer) is 'Administrators: notes a finished directory export in the history and the audit log (V2.2.5). No contents.';
revoke all on function public.record_data_export(uuid, text, text, text, integer) from public, anon, service_role;
grant execute on function public.record_data_export(uuid, text, text, text, integer) to authenticated;

create function public.admin_data_transfers(p_before_at timestamp with time zone default null, p_before_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_page integer := 25;
  v_rows jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read the import history.';
  end if;
  with everything as (
    select t.id, t.created_at as at, t.created_by, t.direction, t.kind, t.file_name, t.row_count,
           t.result - array['ids', 'operation', 'kind'] as counts from private.data_transfers t
    union all
    select i.id, i.completed_at, i.created_by, 'package', 'shows', null, i.show_count, i.result -> 'counts' from private.show_imports i where i.status = 'completed'
  ), page as (
    select e.* from everything e where p_before_at is null or (e.at, e.id) < (p_before_at, p_before_id) order by e.at desc, e.id desc limit v_page + 1
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'at', p.at, 'direction', p.direction, 'kind', p.kind, 'file_name', p.file_name, 'rows', p.row_count,
           'counts', p.counts, 'by', (select f.display_name from public.profiles f where f.id = p.created_by)) order by p.at desc, p.id desc), '[]'::jsonb)
    into v_rows from page p;
  return jsonb_build_object('transfers', case when jsonb_array_length(v_rows) > v_page then v_rows - v_page else v_rows end, 'more', jsonb_array_length(v_rows) > v_page);
end;
$$;
comment on function public.admin_data_transfers(timestamp with time zone, uuid) is
  'Administrators: finished imports and exports, AI imports included, newest first, 25 at a time (V2.2.5).';
revoke all on function public.admin_data_transfers(timestamp with time zone, uuid) from public, anon, service_role;
grant execute on function public.admin_data_transfers(timestamp with time zone, uuid) to authenticated;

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
