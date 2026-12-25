-- Show Tracker V2 · manual SoundCloud artist profile links (FT-0124, DEC-572)
--
-- Before: an artist identity can carry a Spotify and an Apple Music profile; local and DJ acts that are on neither have no
-- outbound link at all.
-- After: public.artists.soundcloud_url, an optional link to the artist's SoundCloud profile, entered by an administrator.
-- It is only a link: nothing requests SoundCloud, no catalogue is discovered, no API or key is involved, and it never feeds
-- release tracking, artwork or Discord.
--
-- 1. The column holds exactly https://soundcloud.com/<permalink> (permalink 3 to 25 characters of a-z, 0-9, _ and -, one
--    path segment, lower case: SoundCloud permalinks are case-insensitive). One profile belongs to one artist (unique).
--    Which pages are not profiles (discover, upload, ...) is decided by the application's parser; the database enforces the shape.
-- 2. public.set_artist_soundcloud(artist, url, expected url) is the only writer, like set_artist_apple_music. SECURITY DEFINER:
--    members hold no write grant on the column (the artists column grants name the Spotify identity columns only), so
--    authorization is the administrator check inside. The caller sends the link they saw (null: none); a changed artist is
--    answered 'stale' and nothing is written. Statuses: linked, unlinked, unchanged, stale, conflict (another artist holds that
--    profile), invalid, not_found. The audit trigger on artists records the change as the signed-in administrator.
-- 3. private.audit_rules() gains the column (rule 'link'): every column of an audited table needs exactly one rule, and
--    private.audit_safe_paths() gains soundcloud.com so the audit log keeps the permalink readable (it hides every other path).
--
-- Privileges (DATABASE section 2, DEC-081): the function is revoked from PUBLIC and the API roles, then granted to
-- authenticated only. Members read the column through their existing select grant on public.artists.
-- Compatibility: additive. The application in production neither reads nor writes the column.
begin;

alter table public.artists add column soundcloud_url text;
alter table public.artists add constraint artists_soundcloud_url_format
  check (soundcloud_url is null or soundcloud_url ~ '^https://soundcloud\.com/[a-z0-9_-]{3,25}$');
alter table public.artists add constraint artists_soundcloud_url_key unique (soundcloud_url);
comment on column public.artists.soundcloud_url is
  'Optional SoundCloud artist profile link, https://soundcloud.com/<permalink> in lower case (FT-0124). Written only by public.set_artist_soundcloud (administrators). A link only: never requested, never an API.';

-- SECURITY DEFINER because members hold no write grant on the column; the administrator check is the first statement.
create function public.set_artist_soundcloud(p_artist_id uuid, p_url text, p_expected_url text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_current text;
  v_holder_id uuid;
  v_holder_name text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change an artist''s SoundCloud profile.';
  end if;
  if p_artist_id is null then
    raise exception using errcode = '22023', message = 'Choose an artist.';
  end if;

  select a.soundcloud_url into v_current from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_current is distinct from p_expected_url then
    return jsonb_build_object('status', 'stale', 'soundcloud_url', v_current);
  end if;

  if p_url is null then
    if v_current is null then
      return jsonb_build_object('status', 'unchanged', 'soundcloud_url', null);
    end if;
    update public.artists set soundcloud_url = null where id = p_artist_id;
    return jsonb_build_object('status', 'unlinked', 'soundcloud_url', null);
  end if;

  if p_url !~ '^https://soundcloud\.com/[a-z0-9_-]{3,25}$' then
    return jsonb_build_object('status', 'invalid', 'soundcloud_url', v_current);
  end if;
  if p_url = v_current then
    return jsonb_build_object('status', 'unchanged', 'soundcloud_url', v_current);
  end if;

  select a.id, a.artist_name into v_holder_id, v_holder_name from public.artists a where a.soundcloud_url = p_url and a.id <> p_artist_id;
  if found then
    return jsonb_build_object('status', 'conflict', 'soundcloud_url', v_current, 'holder', jsonb_build_object('id', v_holder_id, 'artist_name', v_holder_name));
  end if;

  update public.artists set soundcloud_url = p_url where id = p_artist_id;
  return jsonb_build_object('status', 'linked', 'soundcloud_url', p_url);
exception
  when unique_violation then
    -- Another administrator linked the same profile between the check and the write.
    return jsonb_build_object('status', 'conflict', 'soundcloud_url', v_current);
  when check_violation then
    return jsonb_build_object('status', 'invalid', 'soundcloud_url', v_current);
end;
$$;

revoke all on function public.set_artist_soundcloud(p_artist_id uuid, p_url text, p_expected_url text) from public, anon, authenticated, service_role;
grant execute on function public.set_artist_soundcloud(p_artist_id uuid, p_url text, p_expected_url text) to authenticated;

-- The new column needs its audit rule (a copy of the baseline function with one more row).

create or replace function private.audit_rules() returns table (table_name text, column_name text, rule text)
language sql immutable set search_path = ''
as $$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'), ('shows', 'slug', 'excluded'),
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
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
    ('show_lineup', 'id', 'value'), ('show_lineup', 'billed_name', 'value'), ('show_lineup', 'billing', 'value'),
    ('show_lineup', 'artist_id', 'value'), ('show_lineup', 'show_id', 'excluded'), ('show_lineup', 'slot', 'excluded'),
    ('show_lineup', 'added_revision', 'excluded'),
    ('secret_badge_definitions', 'id', 'excluded'), ('secret_badge_definitions', 'key', 'excluded'),
    ('secret_badge_definitions', 'spotify_id', 'value'), ('secret_badge_definitions', 'name', 'value'),
    ('secret_badge_definitions', 'description', 'presence'), ('secret_badge_definitions', 'image_url', 'image'),
    ('secret_badge_definitions', 'created_at', 'excluded'), ('secret_badge_definitions', 'scope', 'value'),
    ('secret_badge_definitions', 'archived_at', 'value'), ('secret_badge_definitions', 'first_awarded_at', 'excluded'),
    ('secret_badge_definitions', 'revoked_at', 'value'), ('secret_badge_definitions', 'revoked_reason', 'value')
$$;

-- Audit links keep only the host unless the path is on this allowlist (a copy of the baseline function with one more row):
-- a SoundCloud profile permalink is public and is what the administrator changed.
create or replace function private.audit_safe_paths() returns table (host text, path text)
language sql immutable set search_path = ''
as $$
  values
    ('open.spotify.com', '^((?:/intl-[a-z]{2})?/(?:artist|album|track|playlist)/[A-Za-z0-9]{22})/?$'),
    ('music.apple.com', '^(/[a-z]{2}/(?:album|artist|song)(?:/(?:[a-z0-9._-]|%[0-9A-F]{2})+)?/(?:id)?[0-9]+)/?$'),
    ('soundcloud.com', '^(/[a-z0-9_-]{3,25})/?$'),
    ('ticketmaster.com', '^(?:/[a-z0-9]+(?:-[a-z0-9]+)+)?(/event/[0-9A-Fa-f]{16})/?$'),
    ('ticketmaster.ca', '^(?:/[a-z0-9]+(?:-[a-z0-9]+)+)?(/event/[0-9A-Fa-f]{16})/?$'),
    ('livenation.com', '^(/event/[A-Za-z0-9]{10,24})(?:/[^/]*)?/?$'),
    ('axs.com', '^(/events/[0-9]+)(?:/[^/]*)?/?$'),
    ('dice.fm', '^(/event/[a-z0-9]+(?:-[a-z0-9]+)*-tickets)/?$'),
    ('eventbrite.com', '^(/e/(?:[a-z0-9-]|%[0-9A-F]{2})+-[0-9]{9,})/?$'),
    ('ticketweb.com', '^(/event/[a-z0-9-]+/[0-9]+)/?$'),
    ('universe.com', '^(/events/[a-z0-9-]+-tickets(?:-[A-Za-z0-9]+)+)/?$'),
    ('ra.co', '^(/events/[0-9]+)/?$'),
    ('seetickets.us', '^(/event/[a-z0-9-]+(?:/[a-z0-9-]+)?/[0-9]+)/?$'),
    ('etix.com', '^(/ticket/p/[0-9]+)(?:/[^/]*)?/?$')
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
