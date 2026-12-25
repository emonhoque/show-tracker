-- MIG-105 (FT-0355 correction): a refresh moves past an artist the provider does not know.
-- The answer "unknown" left the earlier snapshot's date untouched, so the artist stayed stale, was asked for first in every batch, and
-- used the whole day's request budget again and again. Now the date is recorded and every earlier figure (and the identity it belongs
-- to) is kept. Everything else is the function of MIG-100, word for word. No data is changed.
begin;

create or replace function public.record_artist_popularity(p_artist_id uuid, p_year integer, p_spotify_id text, p_values jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_known boolean;
begin
  if not private.is_admin() then
    raise exception 'Administrators only' using errcode = '42501';
  end if;
  if not private.popularity_year_ok(p_year) then
    raise exception 'That year cannot be imported' using errcode = '22023';
  end if;
  if not exists (select 1 from public.artists a where a.id = p_artist_id and a.spotify_id = p_spotify_id) then
    raise exception 'The Spotify identity is not this artist''s' using errcode = '22023';
  end if;
  v_known := p_values is not null and p_values <> '{}'::jsonb;
  insert into public.artist_popularity as t (artist_id, year, spotify_id, songstats_artist_id, retrieved_on, spotify_listeners, spotify_followers,
      tracklist_unique_support, tracklist_total_support, beatport_dj_charts, traxsource_dj_charts)
  values (p_artist_id, p_year, p_spotify_id, nullif(p_values ->> 'songstats_artist_id', ''), current_date,
      (p_values ->> 'spotify_listeners')::bigint, (p_values ->> 'spotify_followers')::bigint,
      (p_values ->> 'tracklist_unique_support')::integer, (p_values ->> 'tracklist_total_support')::integer,
      (p_values ->> 'beatport_dj_charts')::integer, (p_values ->> 'traxsource_dj_charts')::integer)
  on conflict (artist_id, year) do update set
      spotify_id = case when v_known then excluded.spotify_id else t.spotify_id end, songstats_artist_id = coalesce(excluded.songstats_artist_id, t.songstats_artist_id), retrieved_on = excluded.retrieved_on,
      spotify_listeners = coalesce(excluded.spotify_listeners, t.spotify_listeners), spotify_followers = coalesce(excluded.spotify_followers, t.spotify_followers),
      tracklist_unique_support = coalesce(excluded.tracklist_unique_support, t.tracklist_unique_support),
      tracklist_total_support = coalesce(excluded.tracklist_total_support, t.tracklist_total_support),
      beatport_dj_charts = coalesce(excluded.beatport_dj_charts, t.beatport_dj_charts),
      traxsource_dj_charts = coalesce(excluded.traxsource_dj_charts, t.traxsource_dj_charts);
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
