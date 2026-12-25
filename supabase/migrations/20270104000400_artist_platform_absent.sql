-- MIG-113 (V2.2.1): an administrator may mark an artist as not on Apple Music or not on SoundCloud (FT-0383).
--
-- A marked artist leaves that service's list of missing links and its bulk matching, and nothing else. The mark can be taken
-- back, and linking a profile removes it. Compatibility: the previous application does not read the columns. Rollback: drop the
-- trigger, the two functions and the columns, and restore private.audit_rules() from the baseline.
begin;

alter table public.artists add column apple_music_absent boolean default false not null;
alter table public.artists add column soundcloud_absent boolean default false not null;
comment on column public.artists.apple_music_absent is 'An administrator has said this artist has no Apple Music profile (FT-0383). Cleared by linking one.';
comment on column public.artists.soundcloud_absent is 'An administrator has said this artist has no SoundCloud profile (FT-0383). Cleared by linking one.';

create function private.clear_artist_platform_absent()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.apple_music_artist_id is not null then new.apple_music_absent := false; end if;
  if new.soundcloud_url is not null then new.soundcloud_absent := false; end if;
  return new;
end;
$$;
revoke all on function private.clear_artist_platform_absent() from public, anon, authenticated, service_role;
create trigger artists_clear_platform_absent before insert or update on public.artists
  for each row execute function private.clear_artist_platform_absent();

-- SECURITY DEFINER because members hold no write grant on the columns; the administrator check is the first statement.
create function public.set_artist_platform_absent(p_artist_id uuid, p_platform text, p_absent boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_apple text;
  v_soundcloud text;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can mark an artist as not on a service.';
  end if;
  if p_artist_id is null or p_absent is null or p_platform is null or p_platform not in ('apple', 'soundcloud') then
    raise exception using errcode = '22023', message = 'Choose an artist and a service.';
  end if;
  select a.apple_music_artist_id, a.soundcloud_url into v_apple, v_soundcloud from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if p_absent and (case p_platform when 'apple' then v_apple else v_soundcloud end) is not null then
    return jsonb_build_object('status', 'linked');
  end if;
  if p_platform = 'apple' then
    update public.artists set apple_music_absent = p_absent where id = p_artist_id;
  else
    update public.artists set soundcloud_absent = p_absent where id = p_artist_id;
  end if;
  return jsonb_build_object('status', 'saved');
end;
$$;
comment on function public.set_artist_platform_absent(uuid, text, boolean) is
  'Administrators only: mark or unmark an artist as having no Apple Music or SoundCloud profile (FT-0383).';
revoke all on function public.set_artist_platform_absent(uuid, text, boolean) from public, anon, service_role;
grant execute on function public.set_artist_platform_absent(uuid, text, boolean) to authenticated;

-- The audit records the two marks: a copy of the baseline rules with one more row.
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
