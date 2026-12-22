-- Show Tracker V2 · V2.2 WS-J · FT-0202 · Venue regions for the Concert Passport (MIG-094)
--
-- STATUS: LOCAL. NOT PUSHED, NOT APPLIED to any hosted database. Pinned in the commit that is applied to hosted development. Roll forward only.
--
-- A venue may carry the state or province and the country it is in. Both are optional and NOTHING is backfilled or guessed: every venue that exists
-- today stays "region not set", and the Passport then still stamps the venue and its city from the text it already has. Only an administrator sets
-- them, through public.set_venue_region (the member column grants on public.venues are unchanged, so no member can write the columns). The values are
-- geographic, public venue facts, never a member's location. Same pattern as the venue time zone (MIG-090).
--
-- 1. public.venues.region and public.venues.country (an ISO 3166 alpha-2 code); a region always has a country.
-- 2. public.set_venue_region(venue, region, country): administrators only; the venue audit trigger records the change.
-- 3. The audit rules classify the new columns (copy of the latest function with two more rows).
-- 4. public.admin_venue_directory returns the two columns and gains the "no_region" filter (copy of the baseline body with those changes), so the
--    missing-region review is part of the existing venue administration.

begin;

alter table public.venues
  add column region  text,
  add column country text,
  add constraint venues_region_length check (region is null or char_length(btrim(region)) between 1 and 60),
  add constraint venues_country_code check (country is null or country ~ '^[A-Z]{2}$'),
  add constraint venues_region_has_country check (region is null or country is not null);
comment on column public.venues.region is
  'State, province or similar of the venue (WS-J, MIG-094). Null means not set; it is never inferred. Set only by an administrator (set_venue_region).';
comment on column public.venues.country is
  'ISO 3166 alpha-2 country code of the venue (WS-J, MIG-094). Null means not set; it is never inferred. Set only by an administrator (set_venue_region).';

create function public.set_venue_region(p_venue_id uuid, p_region text, p_country text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_region text := nullif(btrim(p_region), '');
  v_country text := nullif(upper(btrim(p_country)), '');
  v_before record;
begin
  if (select auth.uid()) is null or not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only an administrator can set a venue region.';
  end if;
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
$$;

revoke all on function public.set_venue_region(uuid, text, text) from public, anon, authenticated, service_role;
grant execute on function public.set_venue_region(uuid, text, text) to authenticated;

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
$$;

create or replace function public.admin_venue_directory(p jsonb) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_like text := private.admin_like(left(p ->> 'q', 100));
  v_filter text := p ->> 'filter';
  v_sort text := coalesce(p ->> 'sort', 'name');
  v_offset integer;
  v_limit integer;
  v_now timestamptz := now();
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can manage venues.';
  end if;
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
