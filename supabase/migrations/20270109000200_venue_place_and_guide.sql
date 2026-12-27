-- MIG-128 (V2.2.6; FT-0296, FT-0144, FT-0143, FT-0146): where a venue is, and what helps on the way there.
--
-- Columns on public.venues, all empty at first and never filled in by the application itself: the point on the map with its source and the day
-- somebody checked it, the official pages, nearby stations and parking (one line each: "Name; lines or address; minutes on foot") with their source, four short
-- notes, and the day the guide was last checked. Members read them; only administrators change them, one by one or with an import file:
--   private.apply_directory_change   accepts the new fields in a venue file (the import itself, run_data_import, is unchanged).
--   public.save_venue_guide          the same change from the venue form, compared with what the form was opened with.
--   public.merge_venues              carries what the destination lacks, and refuses two venues on different clocks when the source has shows (MIG-127).
--   private.audit_rules              the audit log records the new fields.
--
-- Compatibility: the previous application neither reads nor writes the columns.
-- Rollback: drop public.save_venue_guide and private.guide_lines; restore private.apply_directory_change from 20270108000200, private.audit_rules
--           from 20270106000000 and public.merge_venues from 20270103000100; drop the columns.
begin;

alter table public.venues
  add column latitude numeric(9, 6), add column longitude numeric(9, 6), add column coordinates_source text, add column coordinates_checked_on date,
  add column website_url text, add column directions_url text,
  add column stations text[], add column transit_note text, add column parking_places text[], add column parking_note text, add column places_source text,
  add column entry_note text, add column access_note text, add column guide_checked_on date,
  add constraint venues_coordinates check (num_nonnulls(latitude, longitude, coordinates_checked_on) in (0, 3) and latitude between -90 and 90 and longitude between -180 and 180),
  add constraint venues_coordinates_source check (coordinates_source is null or (latitude is not null and char_length(btrim(coordinates_source)) between 1 and 120)),
  add constraint venues_website_url check (website_url is null or (website_url ~ '^https?://[^[:space:]]+$' and char_length(website_url) <= 500)),
  add constraint venues_directions_url check (directions_url is null or (directions_url ~ '^https?://[^[:space:]]+$' and char_length(directions_url) <= 500)),
  add constraint venues_stations check (stations is null or (cardinality(stations) between 1 and 8 and array_position(stations, null) is null and char_length(array_to_string(stations, '')) <= 1600)),
  add constraint venues_parking_places check (parking_places is null or (cardinality(parking_places) between 1 and 8 and array_position(parking_places, null) is null and char_length(array_to_string(parking_places, '')) <= 1600)),
  add constraint venues_places_source check (places_source is null or char_length(btrim(places_source)) between 1 and 120),
  add constraint venues_transit_note check (transit_note is null or char_length(btrim(transit_note)) between 1 and 600),
  add constraint venues_parking_note check (parking_note is null or char_length(btrim(parking_note)) between 1 and 600),
  add constraint venues_entry_note check (entry_note is null or char_length(btrim(entry_note)) between 1 and 600),
  add constraint venues_access_note check (access_note is null or char_length(btrim(access_note)) between 1 and 600);
comment on column public.venues.latitude is 'WGS 84, with longitude and the day it was checked (MIG-128). Written only by private.apply_directory_change.';
comment on column public.venues.stations is 'Nearby stations, nearest first, one line each: "Name; lines; minutes on foot" (MIG-128).';
comment on column public.venues.places_source is 'Where the stations, parking and minutes on foot are from, when a map service gave them: its licence asks for a line on the page (MIG-128).';
comment on column public.venues.parking_places is 'Where to park, one line each: "Name; address or remark; minutes on foot" (MIG-128).';

create function private.guide_lines(p_value jsonb)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select nullif(array(select btrim(l.line) from jsonb_array_elements_text(case when jsonb_typeof(p_value) = 'array' then p_value else '[]' end) with ordinality l(line, at)
                       where btrim(l.line) <> '' order by l.at), '{}')
$$;
revoke all on function private.guide_lines(jsonb) from public, anon, authenticated, service_role;

-- As in MIG-123, with the fields of a venue's place and guide.
create or replace function private.apply_directory_change(p_kind text, p_id uuid, p_expected jsonb, p_set jsonb)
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
  v_guide constant text[] := array['website_url', 'directions_url', 'stations', 'transit_note', 'parking_places', 'parking_note', 'entry_note', 'access_note'];
  -- The day on the application's calendar.
  v_today constant date := (now() at time zone 'America/New_York')::date;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can import directories.';
  end if;
  if p_set is null or jsonb_typeof(p_set) <> 'object' or p_set = '{}'::jsonb then
    raise exception using errcode = '22023', message = 'A change in this import is empty.';
  end if;
  v_allowed := case p_kind
    when 'artists' then array['artist_name', 'disambiguation', 'spotify_id', 'image_url', 'apple_music_url', 'soundcloud_url']
    when 'venues' then array['name', 'city', 'address', 'region', 'country', 'time_zone', 'aliases', 'coordinates', 'coordinates_source', 'website_url', 'directions_url',
                                'stations', 'transit_note', 'parking_places', 'parking_note', 'places_source', 'entry_note', 'access_note']
    when 'groups' then array['name', 'type', 'description'] end;
  select k into v_key from jsonb_object_keys(p_set) k where v_allowed is null or not (k = any (v_allowed)) limit 1;
  if v_key is not null then
    raise exception using errcode = '22023', message = format('A file cannot change "%s".', v_key);
  end if;

  if p_id is not null then
    if p_kind = 'artists' then select to_jsonb(a) into v_current from public.artists a where a.id = p_id for update;
    elsif p_kind = 'venues' then
      perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
      select to_jsonb(v) || jsonb_build_object('aliases', private.venue_alias_list(v.id),
             'coordinates', trim_scale(v.latitude) || ', ' || trim_scale(v.longitude)) into v_current from public.venues v where v.id = p_id for update;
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
    elsif p_set ?| array['name', 'city', 'address', 'region', 'country', 'time_zone'] then
      update public.venues v set name = btrim(v_next ->> 'name'), city = btrim(v_next ->> 'city'), address = v_next ->> 'address',
             region = v_next ->> 'region', country = v_next ->> 'country', time_zone = v_next ->> 'time_zone'
       where v.id = p_id;
    end if;
    if p_set ?| array['coordinates', 'coordinates_source', 'website_url', 'directions_url', 'stations', 'transit_note', 'parking_places', 'parking_note', 'places_source', 'entry_note', 'access_note'] then
      update public.venues v set
             latitude = case when p_set ? 'coordinates' then split_part(p_set ->> 'coordinates', ',', 1)::numeric else v.latitude end,
             longitude = case when p_set ? 'coordinates' then split_part(p_set ->> 'coordinates', ',', 2)::numeric else v.longitude end,
             -- A new place without a source has none: the old one described another point.
             coordinates_source = case when p_set ? 'coordinates_source' then p_set ->> 'coordinates_source' when p_set ? 'coordinates' then null else v.coordinates_source end,
             coordinates_checked_on = case when p_set ? 'coordinates' then case when p_set ->> 'coordinates' is not null then v_today end else v.coordinates_checked_on end,
             website_url = v_next ->> 'website_url', directions_url = v_next ->> 'directions_url',
             stations = private.guide_lines(v_next -> 'stations'), parking_places = private.guide_lines(v_next -> 'parking_places'),
             transit_note = v_next ->> 'transit_note', parking_note = v_next ->> 'parking_note', places_source = v_next ->> 'places_source', entry_note = v_next ->> 'entry_note', access_note = v_next ->> 'access_note',
             guide_checked_on = case when p_set ?| v_guide then case when exists (select 1 from unnest(v_guide) k where coalesce(v_next -> k, 'null') not in ('null', '[]')) then v_today end else v.guide_checked_on end
       where v.id = v_id;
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
  when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
    raise exception using errcode = '22023', message = format('%s: a value in this import is not allowed.', v_label);
end;
$$;
comment on function private.apply_directory_change(text, uuid, jsonb, jsonb) is
  'Administrators only: changes or creates one artist, venue or group for an import, after comparing every field with the value seen in the review (V2.2.5).';
revoke all on function private.apply_directory_change(text, uuid, jsonb, jsonb) from public, anon, service_role;
grant execute on function private.apply_directory_change(text, uuid, jsonb, jsonb) to authenticated;

-- The place and guide of one venue from its form: null for a venue that is gone. Compares what the form was opened with, like an import.
create function public.save_venue_guide(p_venue_id uuid, p_expected jsonb, p_set jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change the guide of a venue.';
  end if;
  if exists (select 1 from jsonb_object_keys(p_set) k where k in ('name', 'city', 'address', 'region', 'country', 'time_zone', 'aliases')) then
    raise exception using errcode = '22023', message = 'This is not part of the guide.';
  end if;
  if not exists (select 1 from public.venues v where v.id = p_venue_id) then return null; end if;
  perform private.apply_directory_change('venues', p_venue_id, p_expected, p_set);
  return (select to_jsonb(v) from public.venues v where v.id = p_venue_id);
end;
$$;
comment on function public.save_venue_guide(uuid, jsonb, jsonb) is
  'Administrators only: changes where a venue is and its practical guide, after comparing each field with the value seen (MIG-128).';
revoke all on function public.save_venue_guide(uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_venue_guide(uuid, jsonb, jsonb) to authenticated;

create or replace function public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_source public.venues;
  v_target public.venues;
  v_shows integer;
  v_moved integer;
  v_before jsonb;
  v_alias record;
  v_moved_aliases integer := 0;
  v_dropped text[] := '{}';
  v_kept_name boolean := false;
  v_key text;
  v_country text;
  v_region text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge venues.';
  end if;
  if p_source is null or p_target is null or p_source = p_target or p_expected_shows is null or p_expected_shows < 0 then
    return jsonb_build_object('status', 'invalid');
  end if;
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  -- Both rows, always in the same order, so two opposite merges cannot deadlock.
  perform 1 from public.venues v where v.id in (p_source, p_target) order by v.id for update;
  select * into v_source from public.venues v where v.id = p_source;
  select * into v_target from public.venues v where v.id = p_target;
  if v_source.id is null or v_target.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  -- The count the administrator saw is the live shows; the update below moves recycled shows too, so a restored show never
  -- points at the removed venue.
  select count(*)::integer into v_shows from public.shows s where s.venue_id = p_source and s.recycled_at is null;
  if v_shows <> p_expected_shows then
    return jsonb_build_object('status', 'stale', 'show_count', v_shows);
  end if;

  -- Time zone (MIG-127): the shows of the source would be read on the destination's clock, so their dates could move without anyone seeing it.
  -- The administrator first gives the source the same zone, with its start times (correct_venue_dates).
  if private.show_zone(v_source.time_zone) <> private.show_zone(v_target.time_zone)
     and exists (select 1 from public.shows s where s.venue_id = p_source) then
    return jsonb_build_object('status', 'zone_conflict', 'source', v_source.time_zone, 'target', v_target.time_zone);
  end if;

  -- Region and country (MIG-095): a region either side lacks is carried to the destination; two different values are never
  -- overwritten, the administrator resolves it first by making the destination's region right in the venue editor.
  if v_source.country is not null and v_target.country is not null and v_source.country <> v_target.country
     or v_source.region is not null and v_target.region is not null
        and lower(btrim(v_source.region)) <> lower(btrim(v_target.region)) then
    return jsonb_build_object('status', 'region_conflict',
      'source', jsonb_build_object('region', v_source.region, 'country', v_source.country),
      'target', jsonb_build_object('region', v_target.region, 'country', v_target.country));
  end if;
  v_country := coalesce(v_target.country, v_source.country);
  v_region := coalesce(v_target.region, v_source.region);
  if v_country is distinct from v_target.country or v_region is distinct from v_target.region then
    update public.venues v set country = v_country, region = v_region where v.id = p_target;
  end if;

  -- Where it is and how to get there (MIG-128): what the destination lacks comes from the source, the four values of a place together.
  update public.venues v
     set (latitude, longitude, coordinates_source, coordinates_checked_on) = (
           select p.latitude, p.longitude, p.coordinates_source, p.coordinates_checked_on
             from public.venues p where p.id = case when v_target.latitude is null then p_source else p_target end),
         website_url = coalesce(v_target.website_url, v_source.website_url), directions_url = coalesce(v_target.directions_url, v_source.directions_url),
         stations = coalesce(v_target.stations, v_source.stations), parking_places = coalesce(v_target.parking_places, v_source.parking_places),
         places_source = coalesce(v_target.places_source, case when v_target.stations is null or v_target.parking_places is null then v_source.places_source end),
         transit_note = coalesce(v_target.transit_note, v_source.transit_note), parking_note = coalesce(v_target.parking_note, v_source.parking_note),
         entry_note = coalesce(v_target.entry_note, v_source.entry_note), access_note = coalesce(v_target.access_note, v_source.access_note),
         guide_checked_on = coalesce(least(v_target.guide_checked_on, v_source.guide_checked_on), v_target.guide_checked_on, v_source.guide_checked_on)
   where v.id = p_target and (v_source.latitude is not null or v_source.guide_checked_on is not null);

  v_before := private.venue_alias_list(p_target);

  -- Shows: only the venue identity moves. Each show keeps its own venue and city text (the historical record); the
  -- existing row triggers audit each change in this transaction's event.
  update public.shows s set venue_id = p_target where s.venue_id = p_source;
  get diagnostics v_moved = row_count;

  -- Aliases of the source move when the destination does not already answer to them and no other venue in the
  -- destination's city does; the rest are dropped and reported.
  for v_alias in select al.id, al.alias, al.alias_key from public.venue_aliases al where al.venue_id = p_source order by al.alias loop
    if v_alias.alias_key = private.venue_key(v_target.name)
       or exists (select 1 from public.venue_aliases t where t.venue_id = p_target and t.alias_key = v_alias.alias_key) then
      delete from public.venue_aliases al where al.id = v_alias.id;
    elsif private.venue_name_taken(v_target.city, v_alias.alias_key, array[p_source, p_target]) is not null then
      delete from public.venue_aliases al where al.id = v_alias.id;
      v_dropped := v_dropped || v_alias.alias;
    else
      update public.venue_aliases al set venue_id = p_target where al.id = v_alias.id;
      v_moved_aliases := v_moved_aliases + 1;
    end if;
  end loop;

  -- The source's own name becomes an alias of the destination, so imports and searches still find it.
  v_key := private.venue_key(v_source.name);
  if v_key <> private.venue_key(v_target.name)
     and not exists (select 1 from public.venue_aliases t where t.venue_id = p_target and t.alias_key = v_key)
     and private.venue_name_taken(v_target.city, v_key, array[p_source, p_target]) is null
     and char_length(btrim(v_source.name)) between 1 and 200 then
    insert into public.venue_aliases (venue_id, alias, alias_key) values (p_target, btrim(v_source.name), v_key);
    v_kept_name := true;
  end if;

  -- Old links: every slug the source ever had now opens the destination.
  update public.entity_slugs es set entity_id = p_target where es.entity_type = 'venue' and es.entity_id = p_source;

  perform private.audit_venue_note(p_target, jsonb_build_object(
    'merged_venue', jsonb_build_object('to', v_source.name || ', ' || v_source.city),
    'shows_moved', jsonb_build_object('to', v_moved))
    || case when private.venue_alias_list(p_target) is distinct from v_before
         then jsonb_build_object('aliases', jsonb_build_object('from', v_before, 'to', private.venue_alias_list(p_target)))
         else '{}'::jsonb end);

  delete from public.venues v where v.id = p_source;

  return jsonb_build_object('status', 'merged', 'target', p_target, 'shows_moved', v_moved,
    'aliases_moved', v_moved_aliases, 'aliases_dropped', to_jsonb(v_dropped), 'name_kept_as_alias', v_kept_name,
    'aliases', private.venue_alias_list(p_target), 'region_carried', v_country is distinct from v_target.country or v_region is distinct from v_target.region);
end;
$function$;

-- The audit records the new fields: a copy of the latest rules with more rows.
create or replace function private.audit_rules()
 RETURNS TABLE(table_name text, column_name text, rule text)
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'), ('shows', 'slug', 'excluded'),
    ('shows', 'recycled_at', 'excluded'), ('shows', 'recycled_by', 'excluded'), ('shows', 'recycle_note', 'excluded'),
    ('show_series', 'id', 'excluded'), ('show_series', 'name', 'value'), ('show_series', 'type', 'value'),
    ('show_series', 'description', 'value'), ('show_series', 'artwork_url', 'image'), ('show_series', 'created_at', 'excluded'),
    ('show_series', 'slug', 'excluded'),
    ('artists', 'id', 'excluded'), ('artists', 'artist_name', 'value'), ('artists', 'disambiguation', 'value'),
    ('artists', 'spotify_id', 'value'), ('artists', 'spotify_url', 'link'), ('artists', 'image_url', 'image'),
    ('artists', 'is_active', 'value'), ('artists', 'genres', 'excluded'), ('artists', 'popularity', 'excluded'),
    ('artists', 'followers_count', 'excluded'), ('artists', 'last_checked', 'excluded'), ('artists', 'created_by', 'excluded'),
    ('artists', 'created_at', 'excluded'), ('artists', 'slug', 'excluded'),
    ('artists', 'apple_music_artist_id', 'value'), ('artists', 'apple_music_url', 'link'),
    ('artists', 'soundcloud_url', 'link'),
    ('artists', 'apple_music_absent', 'value'), ('artists', 'soundcloud_absent', 'value'),
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
    ('venues', 'time_zone', 'value'), ('venues', 'region', 'value'), ('venues', 'country', 'value'),
    ('venues', 'stamp_design', 'value'),
    ('venues', 'latitude', 'value'), ('venues', 'longitude', 'value'), ('venues', 'coordinates_source', 'value'), ('venues', 'coordinates_checked_on', 'excluded'),
    ('venues', 'website_url', 'link'), ('venues', 'directions_url', 'link'), ('venues', 'stations', 'value'), ('venues', 'parking_places', 'value'), ('venues', 'places_source', 'value'),
    ('venues', 'transit_note', 'presence'), ('venues', 'parking_note', 'presence'), ('venues', 'entry_note', 'presence'), ('venues', 'access_note', 'presence'),
    ('venues', 'guide_checked_on', 'excluded'),
    ('show_lineup', 'id', 'value'), ('show_lineup', 'billed_name', 'value'), ('show_lineup', 'billing', 'value'),
    ('show_lineup', 'artist_id', 'value'), ('show_lineup', 'show_id', 'excluded'), ('show_lineup', 'slot', 'excluded'),
    ('show_lineup', 'added_revision', 'excluded'),
    ('show_lineup', 'set_tag', 'excluded'), ('show_lineup', 'b2b_group', 'excluded'),
    ('secret_badge_definitions', 'id', 'excluded'), ('secret_badge_definitions', 'key', 'excluded'),
    ('secret_badge_definitions', 'spotify_id', 'value'), ('secret_badge_definitions', 'name', 'value'),
    ('secret_badge_definitions', 'description', 'presence'), ('secret_badge_definitions', 'image_url', 'image'),
    ('secret_badge_definitions', 'created_at', 'excluded'), ('secret_badge_definitions', 'scope', 'value'),
    ('secret_badge_definitions', 'archived_at', 'value'), ('secret_badge_definitions', 'first_awarded_at', 'excluded'),
    ('secret_badge_definitions', 'revoked_at', 'value'), ('secret_badge_definitions', 'revoked_reason', 'value')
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
