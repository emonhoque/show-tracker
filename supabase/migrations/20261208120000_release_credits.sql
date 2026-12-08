-- MAINT-15 part D (MIG-041): collaborative releases belong to every credited artist.
--
--   releases_artists_credits_idx        GIN index on the stored Spotify credits (releases.artists).
--   public.release_feed(date)           releases since a date with at least one tracked credited artist.
--   public.artist_releases(uuid, date)  releases since a date credited to one artist identity.
--
-- One canonical row per Spotify release is unchanged (releases_spotify_id_key). releases.artist_id stays the artist
-- whose refresh first recorded the release; the application no longer rewrites it on later refreshes. A release is
-- associated with an artist identity when that identity first recorded it or when the stored credits name the
-- identity's exact Spotify ID. Names are never matched, no artist row is created or changed, and no existing row is
-- written, so no backfill is needed: the credits already hold each artist's Spotify ID.
--
-- Both functions are SECURITY INVOKER: the member's own grants and RLS on releases and artists decide what is read,
-- exactly as for the table reads they replace. The Discord bot's tables and its reads of releases are unchanged.
-- Recover by dropping the two functions and the index; the application then needs its previous release reads.

begin;

create index releases_artists_credits_idx on public.releases using gin (artists jsonb_path_ops);

-- The Music feed: a release is listed when any artist identity that recorded it or is credited on it is tracked.
create function public.release_feed(p_since date)
returns setof public.releases
language sql stable security invoker set search_path = ''
as $$
  select r.*
    from public.releases r
   where r.release_date >= p_since
     and exists (
       select 1 from public.artists a
        where a.is_active is true
          and (a.id = r.artist_id
               or (a.spotify_id is not null
                   and r.artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id)))))
$$;

-- An artist page: releases the identity recorded or is credited on, tracked or not.
create function public.artist_releases(p_artist uuid, p_since date)
returns setof public.releases
language sql stable security invoker set search_path = ''
as $$
  select r.*
    from public.releases r
   where r.release_date >= p_since
     and (r.artist_id = p_artist
          or exists (
            select 1 from public.artists a
             where a.id = p_artist and a.spotify_id is not null
               and r.artists @> jsonb_build_array(jsonb_build_object('id', a.spotify_id))))
$$;

revoke all on function public.release_feed(date) from public, anon, authenticated, service_role;
revoke all on function public.artist_releases(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.release_feed(date) to authenticated;
grant execute on function public.artist_releases(uuid, date) to authenticated;

commit;
