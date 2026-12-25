-- MIG-104 (FT-0358): the data overview's streaming check counts an artist only when it has none of the three platforms.
-- Before, a lineup artist without Spotify was counted even with an Apple Music or SoundCloud profile. The check is renamed from
-- artists_without_spotify to artists_without_streaming; Artist Management's "No streaming link" filter uses the same rule. Only that
-- one count changes: the rest of the function is the text of MIG-077 (20261222100000), word for word. No data is changed.
begin;

create or replace function public.admin_data_overview() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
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
      select 'artists_without_streaming', count(*)::integer, '[]'::jsonb
        from public.artists a where a.spotify_id is null and a.apple_music_artist_id is null and a.soundcloud_url is null and exists (select 1 from public.show_lineup l join public.shows s on s.id = l.show_id
                                                         where l.artist_id = a.id and s.recycled_at is null)
      union all
      select 'legacy_unclaimed', count(*)::integer, '[]'::jsonb from public.legacy_identities li where li.user_id is null
      union all
      select 'recycled_shows', count(*)::integer,
             coalesce((jsonb_agg(jsonb_build_object('id', r.id, 'slug', r.slug, 'title', r.title, 'date_time', r.date_time, 'venue', r.venue, 'city', r.city)
                                 order by r.recycled_at desc) filter (where r.rn <= v_samples)), '[]'::jsonb)
        from (select s.*, row_number() over (order by s.recycled_at desc, s.id) rn from public.shows s where s.recycled_at is not null) r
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
      'checks', (select jsonb_object_agg(c.id, jsonb_build_object('count', c.count, 'samples', c.samples)) from check_rows c)
    )
  );
end;
$$;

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
