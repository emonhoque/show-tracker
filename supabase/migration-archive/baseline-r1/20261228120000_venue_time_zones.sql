-- Show Tracker V2 · V2.1.4 · FT-0321 · Venue time zones (MIG-090)
--
-- STATUS: LOCAL. NOT PUSHED, NOT APPLIED to any hosted database. Pinned in the commit that is applied to hosted development. Roll forward only.
--
-- A venue may carry the IANA time zone it is in (for example America/Chicago). It is optional and nothing is backfilled: every venue that exists
-- today stays "unknown", and unknown means exactly what the application did before (one show zone, America/New_York; calendar files in UTC).
-- Only an administrator sets it, through public.set_venue_time_zone (the member column grants on public.venues are unchanged, so no member
-- can write the column). The zone is geographic, not personal, and is returned by the calendar feed with the show it belongs to.
--
-- 1. public.venues.time_zone, validated against the database's own zone list (a trigger, because a check constraint cannot read a catalog).
-- 2. public.set_venue_time_zone(venue, zone): administrators only; the venue audit trigger records the change.
-- 3. The audit rules classify the new column (copy of the latest function with one more row).
-- 4. public.calendar_feed_events returns the venue's zone beside each show (copy of the latest body with one more field).

begin;

alter table public.venues add column time_zone text;
comment on column public.venues.time_zone is
  'IANA time zone name of the venue (FT-0321, MIG-090). Null means unknown: the application then uses its one show zone and writes calendar files in UTC.';

create function private.venue_time_zone_is_valid() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.time_zone is not null and not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = new.time_zone) then
    raise exception using errcode = '22023', message = 'That is not a time zone name.';
  end if;
  return new;
end;
$$;
create trigger venues_time_zone_valid before insert or update of time_zone on public.venues
  for each row execute function private.venue_time_zone_is_valid();

create function public.set_venue_time_zone(p_venue_id uuid, p_time_zone text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_zone text := nullif(btrim(p_time_zone), '');
  v_before text;
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only an administrator can set a venue time zone.';
  end if;
  select v.time_zone into v_before from public.venues v where v.id = p_venue_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_before is not distinct from v_zone then
    return jsonb_build_object('status', 'unchanged', 'time_zone', v_zone);
  end if;
  update public.venues set time_zone = v_zone where id = p_venue_id;
  return jsonb_build_object('status', 'updated', 'time_zone', v_zone);
end;
$$;

revoke all on function private.venue_time_zone_is_valid() from public, anon, authenticated, service_role;
revoke all on function public.set_venue_time_zone(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_venue_time_zone(uuid, text) to authenticated;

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
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'), ('venues', 'slug', 'excluded'),
    ('venues', 'time_zone', 'value'),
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
$$;

create or replace function public.calendar_feed_events(p_token_hash text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select c.user_id into v_user
    from private.calendar_feed_credentials c
    join public.profiles p on p.id = c.user_id
   where c.token_hash = p_token_hash
     and private.account_is_active(c.user_id);
  if v_user is null then
    return null;
  end if;
  update private.calendar_feed_credentials c
     set last_fetched_at = now()
   where c.user_id = v_user
     and (c.last_fetched_at is null or c.last_fetched_at < now() - interval '30 minutes');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'title', s.title, 'venue', s.venue, 'city', s.city,
             'date_time', s.date_time, 'time_local', s.time_local, 'time_zone', v.time_zone
           ) order by s.date_time, s.id)
      from public.rsvps r
      join public.shows s on s.id = r.show_id and s.recycled_at is null
      left join public.venues v on v.id = s.venue_id
     where r.user_id = v_user
       and r.status = 'going'
       and s.date_time >= ((now() at time zone 'UTC' - interval '12 months') at time zone 'UTC')
  ), '[]'::jsonb);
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
