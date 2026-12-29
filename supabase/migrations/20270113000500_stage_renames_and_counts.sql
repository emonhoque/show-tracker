-- MIG-146 (V2.3.2, acceptance round 1). Additive: one new function each in public and private, one replaced read-only function. No table,
-- column, policy or stored row changes.
--
-- 1. A stage that is renamed keeps its colour (FT-0174, MIG-145). Colours belong to the whole festival and only administrators choose
--    them, while every member may edit a day's timetable and a rename changes that day only. So the rename says what it was
--    (p_renames), and the colour is carried in the same transaction as the timetable:
--      * the new name gets the old name's colour, unless it is a stage that was in use before with a colour of its own;
--      * the old name keeps its colour while another day of the festival still uses it, and leaves the map when none does;
--      * nothing else about the branding can be changed this way: only a name this day had, and one it has now, count.
--    The timetable itself is saved by public.save_show_schedule, unchanged: entry ids, plans, reminders and its checks stay as they are.
-- 2. Data Management counts venues, groups and artists without shows as the lists it opens do: a show in the recycling bin is hidden there,
--    so it is not counted as use here either.
begin;

create function private.carry_stage_colors(p_show_id uuid, p_before text[], p_renames jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_series uuid;
  v_old jsonb;
  v_new jsonb;
  v_after text[];
  v_others text[];
  v_froms text[] := '{}';
  v_taken text[] := '{}';
  v_rename record;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a schedule.';
  end if;
  -- A day in the recycling bin is not found, as for every reader. Another day there still counts below: it may be restored with its stages.
  select s.series_id into v_series from public.shows s where s.id = p_show_id and s.recycled_at is null;
  if v_series is null then return false; end if;
  select b.stage_colors into v_old from public.festival_branding b where b.series_id = v_series for update;
  if not found or v_old = '{}'::jsonb then return false; end if;

  select coalesce(array_agg(distinct pg_catalog.btrim(i.stage)), '{}') into v_after
    from public.show_schedule_items i where i.show_id = p_show_id and i.stage is not null;
  select coalesce(array_agg(distinct pg_catalog.btrim(i.stage)), '{}') into v_others
    from public.show_schedule_items i join public.shows s on s.id = i.show_id
   where s.series_id = v_series and s.id <> p_show_id and i.stage is not null;

  -- Only a name this day had, whose sets now stand under a name this day has.
  select coalesce(array_agg(r.value ->> 'from'), '{}') into v_froms
    from pg_catalog.jsonb_array_elements(p_renames) r
   where r.value ->> 'from' = any (p_before) and r.value ->> 'to' = any (v_after) and r.value ->> 'from' <> r.value ->> 'to';

  -- An old name leaves the map only when no day of the festival uses it any more.
  select coalesce(pg_catalog.jsonb_object_agg(c.key, c.value), '{}'::jsonb) into v_new
    from pg_catalog.jsonb_each(v_old) c
   where not (c.key = any (v_froms)) or c.key = any (v_after) or c.key = any (v_others);

  for v_rename in
    select r.value ->> 'from' as was, r.value ->> 'to' as now
      from pg_catalog.jsonb_array_elements(p_renames) with ordinality as r(value, ord)
     where r.value ->> 'from' = any (v_froms) and r.value ->> 'to' = any (v_after) and r.value ->> 'from' <> r.value ->> 'to'
     order by r.ord
  loop
    -- Read from the colours as they were, so two stages can trade names. A stage two others join takes the first one's colour.
    continue when not (v_old ? v_rename.was) or v_rename.now = any (v_taken);
    -- A stage that was there before keeps its own colour, unless its name was itself given away here and no other day uses it.
    continue when v_old ? v_rename.now
      and (v_rename.now = any (v_others) or (v_rename.now = any (p_before) and not (v_rename.now = any (v_froms))));
    v_new := v_new || pg_catalog.jsonb_build_object(v_rename.now, v_old -> v_rename.was);
    v_taken := v_taken || v_rename.now;
  end loop;

  -- The limits of the map (MIG-145): a full one keeps what it has rather than stopping the timetable from being saved.
  if v_new = v_old or (select count(*) from pg_catalog.jsonb_object_keys(v_new)) > 40 or pg_catalog.length(v_new::text) > 4000 then
    return false;
  end if;
  update public.festival_branding b set stage_colors = v_new where b.series_id = v_series;
  return true;
end;
$function$;
comment on function private.carry_stage_colors(uuid, text[], jsonb) is
  'Carries stage colours along when a day''s stages are renamed (MIG-146). Called only by public.save_show_schedule_renamed, in its transaction. SECURITY DEFINER because members may rename a stage and only administrators may write the branding: it can only move or drop the colour of a renamed stage.';
revoke all on function private.carry_stage_colors(uuid, text[], jsonb) from public, anon, authenticated, service_role;
grant execute on function private.carry_stage_colors(uuid, text[], jsonb) to authenticated;

create function public.save_show_schedule_renamed(p_show_id uuid, p_items jsonb, p_known_ids uuid[], p_renames jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_before text[];
  v_count integer;
begin
  if p_renames is null or pg_catalog.jsonb_typeof(p_renames) <> 'array' or pg_catalog.jsonb_array_length(p_renames) > 40
     or exists (select 1 from pg_catalog.jsonb_array_elements(p_renames) r
                 where pg_catalog.jsonb_typeof(r.value) <> 'object'
                    or pg_catalog.jsonb_typeof(r.value -> 'from') is distinct from 'string' or pg_catalog.jsonb_typeof(r.value -> 'to') is distinct from 'string'
                    or pg_catalog.char_length(pg_catalog.btrim(r.value ->> 'from')) not between 1 and 80
                    or pg_catalog.char_length(pg_catalog.btrim(r.value ->> 'to')) not between 1 and 80) then
    raise exception using errcode = '22023', hint = 'companion', message = 'The renamed stages are not valid.';
  end if;
  -- Held before the stages are read, so a save of the same day at the same moment waits (save_show_schedule takes the same lock).
  perform 1 from public.shows s where s.id = p_show_id for no key update;
  select coalesce(array_agg(distinct pg_catalog.btrim(i.stage)), '{}') into v_before
    from public.show_schedule_items i where i.show_id = p_show_id and i.stage is not null;
  v_count := public.save_show_schedule(p_show_id, p_items, p_known_ids);
  perform private.carry_stage_colors(p_show_id, v_before,
    (select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('from', pg_catalog.btrim(r.value ->> 'from'), 'to', pg_catalog.btrim(r.value ->> 'to')) order by r.ord), '[]'::jsonb)
       from pg_catalog.jsonb_array_elements(p_renames) with ordinality as r(value, ord)));
  return v_count;
end;
$function$;
comment on function public.save_show_schedule_renamed(uuid, jsonb, uuid[], jsonb) is
  'Members: public.save_show_schedule for a day on which stages were renamed ([{from, to}]), and the renamed stages keep their festival colour (MIG-146). SECURITY INVOKER. Returns the number of items kept.';
revoke all on function public.save_show_schedule_renamed(uuid, jsonb, uuid[], jsonb) from public, anon, service_role;
grant execute on function public.save_show_schedule_renamed(uuid, jsonb, uuid[], jsonb) to authenticated;

-- The function of MIG-142 with three conditions changed: unused artists, venues and groups leave out shows in the recycling bin.
create or replace function public.admin_data_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_now timestamptz := now();
  v_samples constant integer := 10;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can review data.';
  end if;
  return (
    with show_card as (
      select s.id, jsonb_build_object('id', s.id, 'slug', s.slug, 'title', s.title, 'date_time', s.date_time,
                                      'venue', s.venue, 'city', s.city) as j, s.date_time
        from public.shows s where s.recycled_at is null
    ), lineup as (
      select s.id, count(l.slot)::integer as entries, count(*) filter (where l.billing = 'Headliner')::integer as headliners,
             count(l.slot) filter (where l.artist_id is null)::integer as unlinked,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror
        from public.shows s left join public.show_lineup l on l.show_id = s.id
       where s.recycled_at is null
       group by s.id
    ), artist_groups as (
      select private.venue_loose_key(a.artist_name) as key,
             jsonb_agg(jsonb_build_object('id', a.id, 'slug', a.slug, 'name', a.artist_name, 'disambiguation', a.disambiguation,
                                          'spotify_linked', a.spotify_id is not null) order by a.artist_name, a.id) as artists
        from public.artists a where private.venue_loose_key(a.artist_name) <> ''
       group by 1 having count(*) > 1
    ), unused_artists as (
      select a.id, a.slug, a.artist_name from public.artists a
       where a.is_active is not true
         and not exists (select 1 from public.show_lineup l join public.shows s on s.id = l.show_id where l.artist_id = a.id and s.recycled_at is null)
         and not exists (select 1 from public.releases r where r.artist_id = a.id)
    ), venue_gaps as (
      -- The rule of the Missing details view (lib/venue-details.ts), so a count and the list it opens agree: a placeholder is not a place.
      select v.id, jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) as j, v.name,
             (select count(*) from public.shows s where s.venue_id = v.id and s.recycled_at is null) as uses,
             coalesce(btrim(v.address), '') = '' as no_address, v.time_zone is null as no_zone,
             v.country is null or (v.country in ('US', 'CA') and coalesce(btrim(v.region), '') = '') as no_location
        from public.venues v where not private.is_placeholder_venue(v.name)
    ), without_link as (
      -- Artists in a lineup with no streaming profile. "nowhere": marked as not being on any of the three platforms (FT-0383).
      select a.id, a.slug, a.artist_name, a.apple_music_absent and a.soundcloud_absent and a.spotify_absent as nowhere
        from public.artists a
       where a.spotify_id is null and a.apple_music_artist_id is null and a.soundcloud_url is null
         and exists (select 1 from public.show_lineup l join public.shows s on s.id = l.show_id where l.artist_id = a.id and s.recycled_at is null)
    ), venue_pairs as (
      select * from private.venue_duplicate_pairs()
    ), check_rows as (
      select 'artist_duplicates' as id, (select count(*) from artist_groups)::integer as count,
             coalesce((select jsonb_agg(jsonb_build_object('key', g.key, 'artists', g.artists)) from (select * from artist_groups order by key limit v_samples) g), '[]'::jsonb) as samples
      union all
      select 'venue_duplicates', (select count(*) from venue_pairs)::integer,
             coalesce((select jsonb_agg(jsonb_build_object('reasons', to_jsonb(x.reasons),
                 'a', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = x.a),
                 'b', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = x.b)))
               from (select * from venue_pairs order by a, b limit v_samples) x), '[]'::jsonb)
      union all
      select 'shows_without_venue', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join public.shows s on s.id = c.id
               where s.venue_id is null and not private.is_placeholder_venue(s.venue)) sc
      union all
      select 'shows_placeholder_venue', count(*)::integer, '[]'::jsonb
        from public.shows s where s.recycled_at is null and s.venue_id is null and private.is_placeholder_venue(s.venue)
      union all
      select 'shows_without_lineup', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id where l.entries = 0) sc
      union all
      select 'shows_without_headliner', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id
               where l.entries > 0 and l.headliners = 0) sc
      union all
      select 'lineup_unlinked', coalesce(sum(l.unlinked), 0)::integer,
             coalesce((select jsonb_agg(sc.j order by sc.date_time desc) from (
                 select c.* from show_card c join lineup l2 on l2.id = c.id where l2.unlinked > 0 order by c.date_time desc limit v_samples) sc), '[]'::jsonb)
        from lineup l
      union all
      select 'lineup_mirror_mismatch', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join lineup l on l.id = c.id
               where l.entries <> l.mirror) sc
      union all
      select 'show_time_irregular', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.*, row_number() over (order by c.date_time desc) rn from show_card c join public.shows s on s.id = c.id
               where s.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$') sc
      union all
      -- The time written on the show and the start stored for it say different things on the venue's clock (DR-519).
      select 'show_clock_mismatch', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.date_time, c.j || jsonb_build_object('time_local', s.time_local, 'time_zone', v.time_zone) as j, row_number() over (order by c.date_time desc) rn
                from show_card c join public.shows s on s.id = c.id left join public.venues v on v.id = s.venue_id
               where private.show_clock_differs(s.date_time, s.time_local, v.time_zone)) sc
      union all
      select 'shows_venue_differs', count(*)::integer,
             coalesce((jsonb_agg(sc.j order by sc.date_time desc) filter (where sc.rn <= v_samples)), '[]'::jsonb)
        from (select c.date_time, c.j || jsonb_build_object('linked', jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city)) as j,
                     row_number() over (order by c.date_time desc) rn
                from show_card c join public.shows s on s.id = c.id join public.venues v on v.id = s.venue_id
               where private.venue_text_differs(s.venue_id, s.venue, s.city)) sc
      union all
      -- A name the application does not read as a zone ("EST") leaves the venue on Eastern time, as if it had none (lib/calendar-time-zone.ts
      -- isCalendarTimeZone: an area and a place that is known). The server's list is read once, not for every venue: that takes a while.
      select 'venues_unknown_time_zone', count(*)::integer,
             coalesce((jsonb_agg(z.j order by z.name) filter (where z.rn <= v_samples)), '[]'::jsonb)
        from (select v.name, jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city, 'time_zone', v.time_zone) as j, row_number() over (order by v.name, v.id) rn
                from public.venues v where v.time_zone is not null
                 and (v.time_zone !~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){1,2}$' or v.time_zone not in (select n.name from pg_catalog.pg_timezone_names n))) z
      union all
      select 'venues_without_time_zone', count(*)::integer,
             coalesce((jsonb_agg(g.j order by g.uses desc, g.name) filter (where g.rn <= v_samples)), '[]'::jsonb)
        from (select x.*, row_number() over (order by x.uses desc, x.name, x.id) rn from venue_gaps x where x.no_zone) g
      union all
      select 'venues_without_location', count(*)::integer,
             coalesce((jsonb_agg(g.j order by g.uses desc, g.name) filter (where g.rn <= v_samples)), '[]'::jsonb)
        from (select x.*, row_number() over (order by x.uses desc, x.name, x.id) rn from venue_gaps x where x.no_location) g
      union all
      select 'venues_without_address', count(*)::integer, '[]'::jsonb from venue_gaps x where x.no_address
      union all
      select 'shows_without_poster', count(*)::integer, '[]'::jsonb from public.shows s where s.recycled_at is null and s.poster_url is null
      union all
      select 'unused_venues', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) order by v.name)
                       filter (where v.rn <= v_samples)), '[]'::jsonb)
        from (select v.*, row_number() over (order by v.name, v.id) rn from public.venues v
               where not exists (select 1 from public.shows s where s.venue_id = v.id and s.recycled_at is null)) v
      union all
      select 'empty_groups', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) order by g.name)
                       filter (where g.rn <= v_samples)), '[]'::jsonb)
        from (select g.*, row_number() over (order by g.name, g.id) rn from public.show_series g
               where not exists (select 1 from public.shows s where s.series_id = g.id and s.recycled_at is null)) g
      union all
      select 'unused_artists', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', u.id, 'slug', u.slug, 'name', u.artist_name) order by u.artist_name)
                       filter (where u.rn <= v_samples)), '[]'::jsonb)
        from (select u.*, row_number() over (order by u.artist_name, u.id) rn from unused_artists u) u
      union all
      select 'artists_without_streaming', count(*)::integer, '[]'::jsonb from without_link w where not w.nowhere
      union all
      select 'artists_marked_unavailable', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', u.id, 'slug', u.slug, 'name', u.artist_name) order by u.artist_name) filter (where u.rn <= v_samples)), '[]'::jsonb)
        from (select w.*, row_number() over (order by w.artist_name, w.id) rn from without_link w where w.nowhere) u
      union all
      select 'legacy_unclaimed', count(*)::integer, '[]'::jsonb from public.legacy_identities li where li.user_id is null
      union all
      select 'recycled_shows', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', r.id, 'slug', r.slug, 'title', r.title, 'date_time', r.date_time, 'venue', r.venue, 'city', r.city)
                                 order by r.recycled_at desc) filter (where r.rn <= v_samples)), '[]'::jsonb)
        from (select s.*, row_number() over (order by s.recycled_at desc, s.id) rn from public.shows s where s.recycled_at is not null) r
    ), related (id, n) as (
      -- A second number where the first alone misleads: names stand on fewer shows, and some unlinked shows only need a choice.
      values ('lineup_unlinked', (select count(*) from lineup l where l.unlinked > 0)),
             ('shows_without_venue', (select count(*) from private.linkable_shows()))
    )
    select jsonb_build_object(
      'generated_at', clock_timestamp(),
      'counts', jsonb_build_object(
        'shows', (select count(*) from public.shows s where s.recycled_at is null),
        'shows_recycled', (select count(*) from public.shows s where s.recycled_at is not null),
        'shows_upcoming', (select count(*) from public.shows s where s.recycled_at is null and s.date_time >= v_now),
        'shows_past', (select count(*) from public.shows s where s.recycled_at is null and s.date_time < v_now),
        'lineup_entries', (select count(*) from public.show_lineup l join public.shows s on s.id = l.show_id where s.recycled_at is null),
        'artists', (select count(*) from public.artists),
        'artists_spotify', (select count(*) from public.artists a where a.spotify_id is not null),
        'artists_apple_music', (select count(*) from public.artists a where a.apple_music_artist_id is not null),
        'artists_tracked', (select count(*) from public.artists a where a.is_active is true),
        'releases', (select count(*) from public.releases),
        'releases_apple_music', (select count(*) from public.releases r where r.apple_music_id is not null),
        'venues', (select count(*) from public.venues),
        'venue_aliases', (select count(*) from public.venue_aliases),
        'groups', (select count(*) from public.show_series),
        'member_accounts', (select count(*) from public.profiles),
        'legacy_identities', (select count(*) from public.legacy_identities),
        'attendance_going', (select count(*) from public.rsvps r join public.shows s on s.id = r.show_id where r.status = 'going' and s.recycled_at is null),
        'achievement_records', (select count(*) from public.user_badges)),
      'checks', (select jsonb_object_agg(c.id, jsonb_build_object('count', c.count, 'samples', c.samples)
                    || coalesce((select jsonb_build_object('related', x.n) from related x where x.id = c.id), '{}'::jsonb)) from check_rows c)
    )
  );
end;
$function$;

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
