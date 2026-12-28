-- MIG-142 (V2.3.2): the data-quality checks say what is wrong, what is only missing, and what was decided (FT-0232, FT-0239, FT-0358).
--
-- Why. (1) Nothing reported a venue without a time zone, a place or an address, a show whose written time is not its stored start (DR-519), or
-- a show whose venue text no longer fits the venue it is linked to. (2) An artist deliberately marked as not being on the platforms was still
-- counted as missing a profile. (3) Shows with a placeholder venue ("TBA") were left out of the count "not linked to a venue" but listed by the
-- filter that count opens, and the placeholder filter itself was refused for want of one privilege. (4) "Lineup names without an artist record" counts names, and its link lists shows.
--
-- What. Four small helpers, and two functions of this database with the checks and filters that use them: public.admin_data_overview (baseline
-- r2) and public.admin_show_directory (MIG-118). Both only read, both still refuse everyone but administrators, and create or replace keeps
-- their privileges. No table, row or policy changes; nothing is corrected.
--
-- Depends on MIG-141 (artists.spotify_absent).
-- Compatibility: additive. The previous application ignores the new checks and never sends the new filters. The application of this migration
-- works without it too: a check that is not in the answer is not shown.
-- Rollback: restore both functions from 20270103000100 and 20270107000000, then drop the four private functions and take private.is_placeholder_venue
-- back from authenticated.
begin;

-- Whether a show's written time ("19:30") is another one than its stored start shows on the clock of its venue, or New York's without a zone
-- (lib/show-calendar.ts zoneOfShow). Text that is no clock time is the check show_time_irregular's, not this one's.
create function private.show_clock_differs(p_start timestamptz, p_written text, p_zone text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_zone text := case when p_zone ~ '^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+){1,2}$' then p_zone else 'America/New_York' end;
begin
  if p_start is null or p_written is null or p_written !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$' then return false; end if;
  return lpad(p_written, 5, '0') <> to_char(p_start at time zone v_zone, 'HH24:MI');
exception when invalid_parameter_value then
  -- A zone this server does not know: the venue is reported by its own check.
  return lpad(p_written, 5, '0') <> to_char(p_start at time zone 'America/New_York', 'HH24:MI');
end;
$function$;

-- Whether two city texts can be the same city: "Boston" and "Boston, MA" can, "Boston" and "Cambridge" cannot. A state written as a code and one
-- written out ("Las Vegas, NV", "Las Vegas, Nevada") are not compared: the check "Check venue names" of Import & Export, which knows the states,
-- must never find less than this one (lib/entity-names.ts sameCity).
create function private.same_city_text(p_a text, p_b text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO ''
AS $function$
  select a = '' or b = '' or a = b or a like b || ' %' or b like a || ' %'
      or (coded_a <> coded_b and case when coded_a then p_b else p_a end like '%,%'
          and private.venue_loose_key(case when coded_a then regexp_replace(p_a, state, '') else regexp_replace(p_a, ',[^,]*$', '') end)
            = private.venue_loose_key(case when coded_b then regexp_replace(p_b, state, '') else regexp_replace(p_b, ',[^,]*$', '') end))
    from (select private.venue_loose_key(p_a) as a, private.venue_loose_key(p_b) as b) k,
         (select '[,[:space:]]+[A-Z]{2}[.]?[[:space:]]*$' as state) r, lateral (select p_a ~ r.state as coded_a, p_b ~ r.state as coded_b) c
$function$;

-- The shows without a venue record whose text names a venue that has one: its name or another name of it, in the same city. As one list, so each
-- name is made comparable once and not again for every show.
create function private.linkable_shows()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with names as materialized (
    select v.city, private.venue_loose_key(v.name) as key from public.venues v
    union all
    select v.city, private.venue_loose_key(al.alias) from public.venue_aliases al join public.venues v on v.id = al.venue_id
  ), open_shows as materialized (
    select s.id, s.city, private.venue_loose_key(s.venue) as key from public.shows s
     where s.recycled_at is null and s.venue_id is null and not private.is_placeholder_venue(s.venue)
  )
  select distinct o.id from open_shows o join names n on n.key = o.key where o.key <> '' and private.same_city_text(n.city, o.city)
$function$;

-- Whether the text kept on a show names another venue or city than the venue it is linked to. The text is the show's own record, so an old name
-- is right there; it fits once it is one of the venue's other names.
create function private.venue_text_differs(p_venue_id uuid, p_venue text, p_city text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.venues v
     where v.id = p_venue_id
       and (not private.same_city_text(v.city, p_city)
            or (private.venue_loose_key(p_venue) <> private.venue_loose_key(v.name)
                and not exists (select 1 from public.venue_aliases al where al.venue_id = v.id and private.venue_loose_key(al.alias) = private.venue_loose_key(p_venue)))))
$function$;

-- The show directory runs as the administrator who calls it, so these run as the caller and read only what every member may read.
-- private.is_placeholder_venue was never granted, so the directory's filter "Placeholder venue" was refused; it is a fixed list of words.
revoke all on function private.show_clock_differs(timestamptz, text, text), private.same_city_text(text, text), private.linkable_shows(),
  private.venue_text_differs(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function private.is_placeholder_venue(text), private.show_clock_differs(timestamptz, text, text), private.same_city_text(text, text), private.linkable_shows(),
  private.venue_text_differs(uuid, text, text) to authenticated;

-- The checks. New: show_clock_mismatch, shows_venue_differs, venues_unknown_time_zone, venues_without_time_zone, venues_without_location,
-- venues_without_address, artists_marked_unavailable, and a second number ("related") on two checks. Changed: artists_without_streaming no
-- longer counts the marked ones. The rest is as it was in revision r2.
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
         and not exists (select 1 from public.show_lineup l where l.artist_id = a.id)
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
               where not exists (select 1 from public.shows s where s.venue_id = v.id)) v
      union all
      select 'empty_groups', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) order by g.name)
                       filter (where g.rn <= v_samples)), '[]'::jsonb)
        from (select g.*, row_number() over (order by g.name, g.id) rn from public.show_series g
               where not exists (select 1 from public.shows s where s.series_id = g.id)) g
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

-- The directory. New values of "flag": clock, venue_known, venue_differs. Changed: no_venue leaves out placeholders, which have their own filter
-- and are never linked. Every row says whether its two times differ (clock_differs). The rest is as it was in MIG-118.
create or replace function public.admin_show_directory(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_when text := coalesce(p ->> 'when', 'all');
  v_year integer;
  v_venue uuid;
  v_artist uuid;
  v_group uuid;
  v_flag text := p ->> 'flag';
  v_sort text := coalesce(p ->> 'sort', 'date_desc');
  v_offset integer;
  v_limit integer;
  v_now timestamptz := now();
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage shows.';
  end if;
  begin
    v_year := nullif(p ->> 'year', '')::integer;
    v_venue := nullif(p ->> 'venue_id', '')::uuid;
    v_artist := nullif(p ->> 'artist_id', '')::uuid;
    v_group := nullif(p ->> 'group_id', '')::uuid;
    v_offset := greatest(0, coalesce(nullif(p ->> 'offset', '')::integer, 0));
    v_limit := least(100, greatest(1, coalesce(nullif(p ->> 'limit', '')::integer, 25)));
  exception when others then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end;
  if v_when not in ('all', 'upcoming', 'past') or v_sort not in ('date_desc', 'date_asc', 'title', 'venue', 'added')
     or (v_flag is not null and v_flag not in ('no_poster', 'no_lineup', 'no_headliner', 'unlinked', 'no_venue', 'time', 'mirror', 'placeholder', 'no_rsvp', 'no_rsvp_year', 'clock', 'venue_known', 'venue_differs')) then
    raise exception using errcode = '22023', message = 'Invalid directory request.';
  end if;

  return (
    with base as (
      select s.id, s.slug, s.title, s.date_time, s.time_local, s.venue, s.city, s.venue_id, s.poster_url, s.series_id,
             s.created_at,
             (select count(*) from public.show_lineup l where l.show_id = s.id)::integer as lineup_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.billing = 'Headliner')::integer as headliner_count,
             (select count(*) from public.show_lineup l where l.show_id = s.id and l.artist_id is null)::integer as unlinked_count,
             case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) else 0 end as mirror_count
        from public.shows s
       where (v_when = 'all' or (v_when = 'upcoming' and s.date_time >= v_now) or (v_when = 'past' and s.date_time < v_now))
         and (v_year is null or extract(year from s.date_time at time zone 'America/New_York')::integer = v_year)
         and (v_venue is null or s.venue_id = v_venue)
         and (v_group is null or s.series_id = v_group)
         and (v_artist is null or exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id = v_artist))
         and (v_like is null
              or lower(s.title) like v_like or lower(s.venue) like v_like or lower(s.city) like v_like
              or exists (select 1 from public.venues v where v.id = s.venue_id and lower(v.name) like v_like)
              or exists (select 1 from public.venue_aliases al where al.venue_id = s.venue_id and lower(al.alias) like v_like)
              or exists (select 1 from public.show_series g where g.id = s.series_id and lower(g.name) like v_like)
              or exists (select 1 from public.show_lineup l left join public.artists a on a.id = l.artist_id
                          where l.show_id = s.id and (lower(l.billed_name) like v_like or lower(a.artist_name) like v_like)))
    ), filtered as (
      select * from base b
       where v_flag is null
          or (v_flag = 'no_poster' and b.poster_url is null)
          or (v_flag = 'no_lineup' and b.lineup_count = 0)
          or (v_flag = 'no_headliner' and b.lineup_count > 0 and b.headliner_count = 0)
          or (v_flag = 'unlinked' and b.unlinked_count > 0)
          or (v_flag = 'no_venue' and b.venue_id is null and not private.is_placeholder_venue(b.venue))
          or (v_flag = 'venue_known' and b.id in (select private.linkable_shows()))
          or (v_flag = 'venue_differs' and b.venue_id is not null and private.venue_text_differs(b.venue_id, b.venue, b.city))
          or (v_flag = 'clock' and private.show_clock_differs(b.date_time, b.time_local, (select v.time_zone from public.venues v where v.id = b.venue_id)))
          or (v_flag = 'time' and b.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$')
          or (v_flag = 'mirror' and b.lineup_count <> b.mirror_count)
          or (v_flag = 'placeholder' and b.venue_id is null and private.is_placeholder_venue(b.venue))
          or (v_flag in ('no_rsvp', 'no_rsvp_year')
              and (v_flag = 'no_rsvp' or b.date_time < v_now - interval '1 year')
              and not exists (select 1 from public.rsvps r where r.show_id = b.id and r.status is not null))
    ), page as (
      select o.* from (
        select f.*, row_number() over (order by
                 case when v_sort = 'date_asc' then f.date_time end asc,
                 case when v_sort = 'date_desc' then f.date_time end desc,
                 case when v_sort = 'title' then lower(f.title) end asc,
                 case when v_sort = 'venue' then lower(f.venue) end asc,
                 case when v_sort = 'added' then f.created_at end desc nulls last,
                 f.date_time desc, f.id) as ord
          from filtered f) o
       where o.ord > v_offset and o.ord <= v_offset + v_limit
    )
    select jsonb_build_object(
      'total', (select count(*) from filtered),
      'offset', v_offset, 'limit', v_limit,
      'shows', coalesce((select jsonb_agg(jsonb_build_object(
          'id', pg.id, 'slug', pg.slug, 'title', pg.title, 'date_time', pg.date_time, 'time_local', pg.time_local,
          'venue', pg.venue, 'city', pg.city, 'venue_id', pg.venue_id, 'poster_url', pg.poster_url, 'created_at', pg.created_at,
          'upcoming', pg.date_time >= v_now,
          'venue_identity', (select jsonb_build_object('id', v.id, 'slug', v.slug, 'name', v.name, 'city', v.city) from public.venues v where v.id = pg.venue_id),
          'group', (select jsonb_build_object('id', g.id, 'slug', g.slug, 'name', g.name, 'type', g.type) from public.show_series g where g.id = pg.series_id),
          'lineup', coalesce((select jsonb_agg(jsonb_build_object('name', coalesce(a.artist_name, l.billed_name), 'billing', l.billing,
                                                                  'artist_id', l.artist_id, 'artist_slug', a.slug) order by l.slot)
                                from (select * from public.show_lineup l2 where l2.show_id = pg.id order by l2.slot limit 12) l
                                left join public.artists a on a.id = l.artist_id), '[]'::jsonb),
          'lineup_count', pg.lineup_count, 'headliner_count', pg.headliner_count, 'unlinked_count', pg.unlinked_count,
          'time_irregular', pg.time_local !~ '^([01]?[0-9]|2[0-3]):[0-5][0-9]$',
          'clock_differs', private.show_clock_differs(pg.date_time, pg.time_local, (select v.time_zone from public.venues v where v.id = pg.venue_id)))
        order by pg.ord) from page pg), '[]'::jsonb),
      'years', coalesce((select jsonb_agg(y.year order by y.year desc) from (
          select distinct extract(year from s.date_time at time zone 'America/New_York')::integer as year from public.shows s) y), '[]'::jsonb)
    )
  );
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
