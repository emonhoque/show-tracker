-- MIG-141 (V2.3.2, FT-0383): "not on Spotify", like "not on Apple Music" and
-- "not on SoundCloud" (MIG-113).
--
-- An administrator may say that an artist has no Spotify profile. The mark takes the artist out of the Spotify list of missing links
-- (Artist Management's Spotify tab, "Not linked to Spotify") and stops the Spotify dialog searching on its own; nothing else changes. The
-- artist stays eligible for Apple Music and SoundCloud, its page, history, statistics, releases and attendance are untouched, and linking a
-- Spotify profile by any route clears the mark (the same trigger as MIG-113). A missing profile is not the same as an unavailable one: an
-- artist without a link and without the mark is still listed as missing it.
--
-- What was checked before changing anything: release tracking already requires a Spotify link (artists_tracking_requires_spotify), so a
-- marked artist, which has none, is never tracked and nothing here can stop tracking; release discovery reads only tracked artists (Spotify)
-- and Apple Music links, neither of which the mark touches; the Spotify suggestion searches of the importer start only for new artists of a
-- package and are not affected; popularity is no longer reported by Spotify and is not used. Nothing is unlinked and no tracking is
-- switched off by this migration or by the mark.
--
-- Same function as MIG-113: set_artist_platform_absent now also takes 'spotify' (same signature, administrators only, refuses to mark an
-- artist that has a Spotify link). The audit rules are the ones of MIG-138 with one more row, so nothing recorded since is lost.
--
-- Compatibility: additive; the previous application does not read the column and never sends 'spotify'. The new application selects
-- spotify_absent with every artist identity, so this migration must be applied before it. Rollback: restore the MIG-113 function bodies and
-- the audit rules of MIG-138, then drop the column.
begin;

alter table public.artists add column spotify_absent boolean default false not null;
comment on column public.artists.spotify_absent is 'An administrator has said this artist has no Spotify profile (FT-0383). Cleared by linking one.';

create or replace function private.clear_artist_platform_absent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.spotify_id is not null then new.spotify_absent := false; end if;
  if new.apple_music_artist_id is not null then new.apple_music_absent := false; end if;
  if new.soundcloud_url is not null then new.soundcloud_absent := false; end if;
  return new;
end;
$$;
revoke all on function private.clear_artist_platform_absent() from public, anon, authenticated, service_role;

create or replace function public.set_artist_platform_absent(p_artist_id uuid, p_platform text, p_absent boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_spotify text;
  v_apple text;
  v_soundcloud text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can mark an artist as not on a service.';
  end if;
  if p_artist_id is null or p_absent is null or p_platform is null or p_platform not in ('spotify', 'apple', 'soundcloud') then
    raise exception using errcode = '22023', message = 'Choose an artist and a service.';
  end if;
  select a.spotify_id, a.apple_music_artist_id, a.soundcloud_url into v_spotify, v_apple, v_soundcloud from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if p_absent and (case p_platform when 'spotify' then v_spotify when 'apple' then v_apple else v_soundcloud end) is not null then
    return jsonb_build_object('status', 'linked');
  end if;
  if p_platform = 'spotify' then
    update public.artists set spotify_absent = p_absent where id = p_artist_id;
  elsif p_platform = 'apple' then
    update public.artists set apple_music_absent = p_absent where id = p_artist_id;
  else
    update public.artists set soundcloud_absent = p_absent where id = p_artist_id;
  end if;
  return jsonb_build_object('status', 'saved');
end;
$$;
comment on function public.set_artist_platform_absent(uuid, text, boolean) is
  'Administrators only: mark or unmark an artist as having no Spotify, Apple Music or SoundCloud profile (FT-0383).';
revoke all on function public.set_artist_platform_absent(uuid, text, boolean) from public, anon, service_role;
grant execute on function public.set_artist_platform_absent(uuid, text, boolean) to authenticated;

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
    ('artists', 'apple_music_absent', 'value'), ('artists', 'soundcloud_absent', 'value'), ('artists', 'spotify_absent', 'value'),
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
    ('venues', 'time_zone', 'value'), ('venues', 'region', 'value'), ('venues', 'country', 'value'),
    ('venues', 'stamp_design', 'value'),
    ('venues', 'latitude', 'value'), ('venues', 'longitude', 'value'), ('venues', 'coordinates_source', 'value'), ('venues', 'coordinates_point', 'value'), ('venues', 'coordinates_checked_on', 'excluded'),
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
