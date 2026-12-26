-- MIG-117 (V2.2.3): every venue has one Passport stamp design of its own (FT-0382, DEC-921).
--
-- The number of a design is stored with the venue. A venue gets one when it is added and keeps it: the least used design its name fits,
-- and not one of its own city while that can be avoided. With fewer venues than designs no design is used twice. An administrator can
-- choose another; choosing one another venue has swaps the two. Existing venues get theirs here, in the order they were added.
-- The drawings are in the application (components/passport/designs); a test holds the two lists equal.
--
-- Compatibility: the previous application neither reads nor writes the column, and the trigger fills it for venues it adds.
-- Rollback: drop the trigger, the four functions and the column, and restore private.audit_rules() from 20270104000400.
begin;

alter table public.venues add column stamp_design smallint;
comment on column public.venues.stamp_design is
  'The Passport stamp design of the venue (FT-0382, MIG-117), a number of private.stamp_designs(). Given when the venue is added; changed only by an administrator (set_venue_stamp).';

create function private.stamp_designs()
returns smallint[]
language sql
immutable
set search_path = ''
as $$
  select array[
    3, 5, 8, 9, 12, 14, 16, 18, 19, 21, 22, 24, 26, 28, 30, 31, 32, 34, 37, 39, 40, 42, 43, 44, 45, 46, 48, 49, 50, 52, 57,
    58, 61, 64, 66, 68, 71, 72, 74, 76, 78, 79, 81, 83, 85, 90, 91, 94, 95, 96, 97, 99, 101, 102, 104, 112, 115, 116, 119,
    120, 121, 122, 123, 125, 128, 129, 130, 131, 132, 133, 134, 137, 138, 139, 153, 160, 161, 164, 168, 169, 185, 192, 196,
    208, 209, 210, 218, 221, 222, 224, 225, 226, 227, 228, 229, 230, 237, 239, 241, 242, 243, 250
  ]::smallint[]
$$;
comment on function private.stamp_designs() is 'The Passport stamp designs the application can draw (FT-0382).';

create function private.roomy_stamp_designs()
returns smallint[]
language sql
immutable
set search_path = ''
as $$
  select array[
    14, 19, 21, 26, 28, 37, 39, 42, 46, 49, 50, 57, 58, 64, 68, 71, 72, 74, 76, 81, 83, 85, 90, 91, 94, 96, 97, 99, 102,
    112, 115, 119, 121, 122, 125, 129, 130, 131, 133, 134, 138, 139, 153, 161, 164, 168, 169, 196, 209, 218, 221, 222, 224,
    225, 226, 227, 228, 229, 230, 239, 243, 250
  ]::smallint[]
$$;
comment on function private.roomy_stamp_designs() is 'The Passport stamp designs that also hold a long venue name, of 16 characters or more (FT-0382).';

-- A short name takes a design that only holds short names first, so that the roomy ones last for the long names.
-- SECURITY DEFINER: which designs are taken is decided over all venues, whoever adds one. Two venues added at the same moment may get
-- the same design; that harms nothing, and an administrator can change one.
create function private.next_stamp_design(p_id uuid, p_name text, p_city text)
returns smallint
language sql
security definer
set search_path = ''
as $$
  select d.design
    from unnest(case when char_length(btrim(p_name)) >= 16 then private.roomy_stamp_designs() else private.stamp_designs() end) as d(design)
    left join public.venues v on v.stamp_design = d.design and v.id <> p_id
   group by d.design
   order by count(v.id) filter (where lower(btrim(split_part(v.city, ',', 1))) = lower(btrim(split_part(p_city, ',', 1)))) > 0,
            count(v.id), d.design = any (private.roomy_stamp_designs()), md5(p_id::text || ':' || d.design::text)
   limit 1
$$;

create function private.assign_venue_stamp()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.stamp_design is null then
    new.stamp_design := private.next_stamp_design(new.id, new.name, new.city);
  end if;
  return new;
end;
$$;

revoke all on function private.stamp_designs() from public, anon, authenticated, service_role;
revoke all on function private.roomy_stamp_designs() from public, anon, authenticated, service_role;
revoke all on function private.next_stamp_design(uuid, text, text) from public, anon, authenticated, service_role;
revoke all on function private.assign_venue_stamp() from public, anon, authenticated, service_role;

-- The venues there are: a system step, not an edit by anyone, so it writes no history.
alter table public.venues disable trigger user;
do $backfill$
declare
  v_venue record;
begin
  for v_venue in select v.id, v.name, v.city from public.venues v order by v.created_at, v.id loop
    update public.venues set stamp_design = private.next_stamp_design(v_venue.id, v_venue.name, v_venue.city) where id = v_venue.id;
  end loop;
end;
$backfill$;
alter table public.venues enable trigger user;
alter table public.venues alter column stamp_design set not null;

create trigger venues_assign_stamp before insert on public.venues
  for each row execute function private.assign_venue_stamp();

-- SECURITY DEFINER because members hold no write grant on the column; the administrator check is the first statement.
-- The caller names the venue it expects to swap with, so nobody's stamp changes that the administrator did not see.
create function public.set_venue_stamp(p_venue_id uuid, p_design integer, p_swap_with uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old smallint;
  v_holders uuid[];
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only an administrator can choose a venue stamp.';
  end if;
  if p_venue_id is null or p_design is null or not p_design = any (private.stamp_designs()) or p_swap_with = p_venue_id then
    raise exception using errcode = '22023', message = 'Choose one of the stamps.';
  end if;
  -- Always in the same order, so two swaps cannot deadlock.
  perform 1 from public.venues v where v.id = p_venue_id or v.stamp_design = p_design order by v.id for update;
  select v.stamp_design into v_old from public.venues v where v.id = p_venue_id;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_old = p_design then
    return jsonb_build_object('status', 'unchanged', 'stamp_design', v_old);
  end if;
  select coalesce(array_agg(v.id order by v.id), '{}') into v_holders from public.venues v where v.stamp_design = p_design;
  if cardinality(v_holders) > 0 and p_swap_with is null or p_swap_with is not null and not p_swap_with = any (v_holders) then
    return jsonb_build_object('status', 'changed');
  end if;
  update public.venues set stamp_design = p_design where id = p_venue_id;
  if p_swap_with is not null then
    update public.venues set stamp_design = v_old where id = p_swap_with;
  end if;
  return jsonb_build_object('status', 'updated', 'stamp_design', p_design, 'swapped_with', p_swap_with);
end;
$$;
comment on function public.set_venue_stamp(uuid, integer, uuid) is
  'Administrators only: choose the Passport stamp design of a venue. One another venue has is swapped with that venue, named by the caller; "changed" when that is no longer true (FT-0382).';
revoke all on function public.set_venue_stamp(uuid, integer, uuid) from public, anon, service_role;
grant execute on function public.set_venue_stamp(uuid, integer, uuid) to authenticated;

-- The audit records the choice: a copy of the latest rules with one more row.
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
    ('venues', 'stamp_design', 'value'),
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
