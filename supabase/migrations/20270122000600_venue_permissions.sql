-- MIG-162 (V2.3.6, phase 5a): venues are managed with a permission (FT-0408, DEC-1019).
--
--   venues.manage   the list, other names, region and country, getting there and entry, the Passport stamp
--   venues.merge    merging two venues, and deleting one that no show uses
-- Stays with full administrators: the time zone, correcting start times with it, badges held back by that, and who is shown the guides.
--
-- save_venue_guide writes through private.apply_directory_change, which imports use too. For somebody who is no full administrator that function now
-- takes the guide of a venue that exists and nothing else, and a web address only with https.
--
-- Compatibility: additive; for a full administrator every function answers as before. The table rule for deleting stays with full administrators for the
-- previous application; the new one calls delete_unused_venue.
-- Rollback: create the nine functions from the baseline, their latest migrations and MIG-159 (merge_venues) again, drop public.delete_unused_venue, and let
-- private.grantable_permissions answer the permissions of MIG-161.
begin;
set local lock_timeout = '5s';

create or replace function private.grantable_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge', 'releases.manage', 'venues.manage', 'venues.merge'] $$;

create function public.delete_unused_venue(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_permission('venues.merge');
  perform 1 from public.venues v where v.id = p_id for update;
  if not found then
    return 'not_found';
  end if;
  -- Recycled shows count: one that comes back still needs its venue.
  if exists (select 1 from public.shows s where s.venue_id = p_id) then
    return 'in_use';
  end if;
  delete from public.venues v where v.id = p_id;
  return 'deleted';
end;
$$;
comment on function public.delete_unused_venue(uuid) is 'venues.merge: deletes a venue that no show uses, one in the recycling bin included.';
revoke all on function public.delete_unused_venue(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_unused_venue(uuid) to authenticated;

create or replace function public.add_venue_alias(p_venue_id uuid, p_alias text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_alias text := btrim(regexp_replace(coalesce(p_alias, ''), '\s+', ' ', 'g'));
  v_key text;
  v_venue public.venues;
  v_before jsonb;
  v_taken uuid;
begin
  perform private.require_permission('venues.manage');
  if char_length(v_alias) not between 1 and 200 then
    raise exception using errcode = '22023', message = 'Enter an alternative name of 1 to 200 characters.';
  end if;
  -- One alias change at a time across all venues, so two concurrent additions cannot create an ambiguity together.
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  select * into v_venue from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_key := private.venue_key(v_alias);
  if v_key = private.venue_key(v_venue.name) then
    return jsonb_build_object('status', 'same_as_name', 'aliases', private.venue_alias_list(v_venue.id));
  end if;
  if exists (select 1 from public.venue_aliases a where a.venue_id = v_venue.id and a.alias_key = v_key) then
    return jsonb_build_object('status', 'unchanged', 'aliases', private.venue_alias_list(v_venue.id));
  end if;
  v_taken := private.venue_name_taken(v_venue.city, v_key, array[v_venue.id]);
  if v_taken is not null then
    return jsonb_build_object('status', 'ambiguous', 'aliases', private.venue_alias_list(v_venue.id),
      'conflict', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = v_taken));
  end if;
  v_before := private.venue_alias_list(v_venue.id);
  insert into public.venue_aliases (venue_id, alias, alias_key) values (v_venue.id, v_alias, v_key);
  perform private.audit_venue_note(v_venue.id, jsonb_build_object('aliases',
    jsonb_build_object('from', v_before, 'to', private.venue_alias_list(v_venue.id))));
  return jsonb_build_object('status', 'added', 'aliases', private.venue_alias_list(v_venue.id));
end;
$function$;

create or replace function public.remove_venue_alias(p_venue_id uuid, p_alias text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_before jsonb;
begin
  perform private.require_permission('venues.manage');
  perform pg_advisory_xact_lock(hashtext('public.venue_aliases'));
  perform 1 from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_before := private.venue_alias_list(p_venue_id);
  delete from public.venue_aliases a where a.venue_id = p_venue_id and a.alias_key = private.venue_key(p_alias);
  if not found then
    return jsonb_build_object('status', 'unchanged', 'aliases', v_before);
  end if;
  perform private.audit_venue_note(p_venue_id, jsonb_build_object('aliases',
    jsonb_build_object('from', v_before, 'to', private.venue_alias_list(p_venue_id))));
  return jsonb_build_object('status', 'removed', 'aliases', private.venue_alias_list(p_venue_id));
end;
$function$;

create or replace function public.admin_venue_directory(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_filter text := p ->> 'filter';
  v_sort text := coalesce(p ->> 'sort', 'name');
  v_offset integer;
  v_limit integer;
  v_now timestamptz := now();
begin
  perform private.require_permission('venues.manage');
  begin
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end;
  if v_sort not in ('name', 'city', 'shows', 'upcoming', 'recent')
     or (v_filter is not null and v_filter not in ('unused', 'no_address', 'aliases', 'duplicates', 'no_region')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with dup as (
      select distinct unnest(array[d.a, d.b]) as id from private.venue_duplicate_pairs() d
    ), base as (
      select v.id, v.slug, v.name, v.city, v.address, v.image_url, v.created_at, v.region, v.country,
             (select count(*) from public.shows s where s.venue_id = v.id)::integer as show_count,
             (select count(*) from public.shows s where s.venue_id = v.id and s.date_time >= v_now)::integer as upcoming_count,
             (select max(s.date_time) from public.shows s where s.venue_id = v.id) as last_show,
             coalesce((select jsonb_agg(al.alias order by lower(al.alias)) from public.venue_aliases al where al.venue_id = v.id), '[]'::jsonb) as aliases,
             v.id in (select dup.id from dup) as possible_duplicate
        from public.venues v
       where v_like is null or lower(v.name) like v_like or lower(v.city) like v_like or lower(coalesce(v.address, '')) like v_like
          or exists (select 1 from public.venue_aliases al where al.venue_id = v.id and lower(al.alias) like v_like)
    ), filtered as (
      select * from base b
       where v_filter is null
          or (v_filter = 'unused' and b.show_count = 0)
          or (v_filter = 'no_address' and b.address is null)
          or (v_filter = 'aliases' and jsonb_array_length(b.aliases) > 0)
          or (v_filter = 'duplicates' and b.possible_duplicate)
          or (v_filter = 'no_region' and (b.region is null or b.country is null))
    ), page as (
      select o.* from (
        select f.*, row_number() over (order by
                 case when v_sort = 'city' then lower(f.city) end asc,
                 case when v_sort = 'shows' then f.show_count end desc,
                 case when v_sort = 'upcoming' then f.upcoming_count end desc,
                 case when v_sort = 'recent' then f.created_at end desc,
                 lower(f.name), lower(f.city), f.id) as ord
          from filtered f) o
       where o.ord > v_offset and o.ord <= v_offset + v_limit
    )
    select jsonb_build_object(
      'total', (select count(*) from filtered),
      'offset', v_offset, 'limit', v_limit,
      'venues', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'name', pg.name, 'city', pg.city, 'address', pg.address, 'image_url', pg.image_url,
          'created_at', pg.created_at, 'region', pg.region, 'country', pg.country, 'show_count', pg.show_count, 'upcoming_count', pg.upcoming_count,
          'past_count', pg.show_count - pg.upcoming_count, 'last_show', pg.last_show, 'aliases', pg.aliases,
          'possible_duplicate', pg.possible_duplicate) order by pg.ord)
        from page pg), '[]'::jsonb)
    )
  );
end;
$function$;

create or replace function public.admin_venue_duplicates()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  perform private.require_permission('venues.manage');
  return (
    with p as (select * from private.venue_duplicate_pairs()),
    card as (
      select v.id, jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city, 'address', v.address,
               'aliases', coalesce((select jsonb_agg(al.alias order by lower(al.alias)) from public.venue_aliases al where al.venue_id = v.id), '[]'::jsonb),
               'show_count', (select count(*) from public.shows s where s.venue_id = v.id)) as j
        from public.venues v where v.id in (select p.a from p union select p.b from p)
    )
    select jsonb_build_object(
      'total', (select count(*) from p),
      'pairs', coalesce((select jsonb_agg(jsonb_build_object('a', ca.j, 'b', cb.j, 'reasons', to_jsonb(x.reasons))
                                          order by ca.j ->> 'name', ca.j ->> 'city', x.a, x.b)
                           from (select * from p order by p.a, p.b limit 200) x
                           join card ca on ca.id = x.a join card cb on cb.id = x.b), '[]'::jsonb))
  );
end;
$function$;

create or replace function public.save_venue_guide(p_venue_id uuid, p_expected jsonb, p_set jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform private.require_permission('venues.manage');
  if exists (select 1 from jsonb_object_keys(p_set) k where k in ('name', 'city', 'address', 'region', 'country', 'time_zone', 'aliases')) then
    raise exception using errcode = '22023', message = 'This is not part of the guide.';
  end if;
  if not exists (select 1 from public.venues v where v.id = p_venue_id) then return null; end if;
  perform private.apply_directory_change('venues', p_venue_id, p_expected, p_set);
  return (select to_jsonb(v) from public.venues v where v.id = p_venue_id);
end;
$function$;

create or replace function public.set_venue_region(p_venue_id uuid, p_region text, p_country text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_region text := nullif(btrim(p_region), '');
  v_country text := nullif(upper(btrim(p_country)), '');
  v_before record;
begin
  perform private.require_permission('venues.manage');
  if v_region is not null and v_country is null then
    raise exception using errcode = '22023', message = 'Choose a country as well as a region.';
  end if;
  select v.region, v.country into v_before from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_before.region is not distinct from v_region and v_before.country is not distinct from v_country then
    return jsonb_build_object('status', 'unchanged', 'region', v_region, 'country', v_country);
  end if;
  update public.venues set region = v_region, country = v_country where id = p_venue_id;
  return jsonb_build_object('status', 'updated', 'region', v_region, 'country', v_country);
end;
$function$;

create or replace function public.set_venue_stamp(p_venue_id uuid, p_design integer, p_swap_with uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_old smallint;
  v_holders uuid[];
begin
  perform private.require_permission('venues.manage');
  if p_venue_id is null or p_design is null or not p_design = any (private.stamp_designs()) or p_swap_with = p_venue_id then
    raise exception using errcode = '22023', message = 'Choose one of the stamps.';
  end if;
  -- Always in the same order, so two swaps cannot deadlock.
  perform 1 from public.venues v where v.id = p_venue_id or v.stamp_design = p_design order by v.id for update;
  select v.stamp_design into v_old from public.venues v where v.id = p_venue_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_old = p_design then
    return jsonb_build_object('status', 'unchanged', 'stamp_design', v_old);
  end if;
  select coalesce(array_agg(v.id order by v.id), '{}') into v_holders from public.venues v where v.stamp_design = p_design;
  if cardinality(v_holders) > 0 and p_swap_with is null or p_swap_with is not null and not p_swap_with = any (v_holders) then
    return jsonb_build_object('status', 'changed');
  end if;
  update public.venues set stamp_design = p_design where id = p_venue_id;
  if p_swap_with is not null then
    update public.venues set stamp_design = v_old where id = p_swap_with;
  end if;
  return jsonb_build_object('status', 'updated', 'stamp_design', p_design, 'swapped_with', p_swap_with);
end;
$function$;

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
  perform private.require_permission('venues.merge');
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

  -- Where it is and how to get there (MIG-128): what the destination lacks comes from the source, the five values of a place together.
  update public.venues v
     set (latitude, longitude, coordinates_source, coordinates_point, coordinates_checked_on) = (
           select p.latitude, p.longitude, p.coordinates_source, p.coordinates_point, p.coordinates_checked_on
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

  -- What members reported about either venue (MIG-159).
  perform private.move_corrections('venue', p_source, p_target);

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

create or replace function private.apply_directory_change(p_kind text, p_id uuid, p_expected jsonb, p_set jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    -- Somebody who only manages venues comes here through save_venue_guide: the guide of a venue that exists, and nothing else (MIG-162).
    if p_kind is distinct from 'venues' or p_id is null or p_set is null or jsonb_typeof(p_set) <> 'object' then
      raise exception using errcode = '42501', message = 'Only administrators can import directories.';
    end if;
    if p_set - array['coordinates', 'coordinates_source', 'coordinates_point', 'website_url', 'directions_url', 'stations', 'transit_note', 'parking_places', 'parking_note',
                     'places_source', 'entry_note', 'access_note'] <> '{}'::jsonb then
      raise exception using errcode = '42501', message = 'Only administrators can import directories.';
    end if;
    perform private.require_permission('venues.manage');
    if coalesce(p_set ->> 'website_url', 'https://') !~ '^https://' or coalesce(p_set ->> 'directions_url', 'https://') !~ '^https://' then
      raise exception using errcode = '22023', message = 'A web address must start with https://.', hint = 'https';
    end if;
  end if;
  if p_set is null or jsonb_typeof(p_set) <> 'object' or p_set = '{}'::jsonb then
    raise exception using errcode = '22023', message = 'A change in this import is empty.';
  end if;
  v_allowed := case p_kind
    when 'artists' then array['artist_name', 'disambiguation', 'spotify_id', 'image_url', 'apple_music_url', 'soundcloud_url']
    when 'venues' then array['name', 'city', 'address', 'region', 'country', 'time_zone', 'aliases', 'coordinates', 'coordinates_source', 'coordinates_point', 'website_url', 'directions_url',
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
    if p_set ?| array['coordinates', 'coordinates_source', 'coordinates_point', 'website_url', 'directions_url', 'stations', 'transit_note', 'parking_places', 'parking_note', 'places_source', 'entry_note', 'access_note'] then
      update public.venues v set
             latitude = case when p_set ? 'coordinates' then split_part(p_set ->> 'coordinates', ',', 1)::numeric else v.latitude end,
             longitude = case when p_set ? 'coordinates' then split_part(p_set ->> 'coordinates', ',', 2)::numeric else v.longitude end,
             -- A new place without a source has none: the old one described another point.
             coordinates_source = case when p_set ? 'coordinates_source' then p_set ->> 'coordinates_source' when p_set ? 'coordinates' then null else v.coordinates_source end,
             -- What the point marks belongs to the point, as its source does.
             coordinates_point = case when p_set ? 'coordinates_point' then p_set ->> 'coordinates_point' when p_set ? 'coordinates' then null else v.coordinates_point end,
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
