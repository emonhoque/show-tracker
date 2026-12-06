-- Phase 6 (MIG-030): stable venue identities.
--
--   public.venues     name, city, optional street address, optional artwork. Names are not unique: two venues may
--                     share a name (in different cities, or even the same one); identity is the UUID.
--   shows.venue_id    nullable; the show's venue identity. ON DELETE RESTRICT: a referenced venue cannot be deleted.
--
-- `shows.venue` and `shows.city` stay exactly as entered. They remain the historical text every existing reader uses
-- (cards, badges' distinct-venue and city rules, Recap, calendar export, the Discord bot). Selecting a venue in Add or
-- Edit Show sets `venue_id` and copies the venue's current name and city into that text; renaming a venue later never
-- rewrites a show's historical text, and the venue page URL is the UUID.
--
-- Historical normalization (conservative):
--   * Shows are grouped by their venue text AND city text, compared after trimming, collapsing internal whitespace and
--     ignoring letter case. One identity per group, named after the group's most recent show. Name alone never groups:
--     "The Sinclair" in two cities becomes two venues.
--   * Placeholder venue text (TBA, TBD, TBC, Unknown, Secret location, Various, N/A, None, "-", "?") is never turned
--     into a venue; those shows stay unresolved (venue_id NULL).
--   * Spelling variants ("Royale" and "Royale Boston") are NOT merged; they become separate identities that members
--     correct in Edit Show, after which an administrator may delete the unused one.
--   Counts are raised as a NOTICE and can be re-run with the reconciliation queries in DATABASE.md.
--
-- Permissions: members read, create and edit venues and set a show's venue; only administrators delete a venue, and
-- the foreign key refuses the delete while any show references it. No SECURITY DEFINER function, no trigger, no
-- service_role-only path.
--
-- Atomic show save (B-54): public.save_show(uuid, jsonb, jsonb), SECURITY INVOKER, writes a show and its lineup
-- (set_show_lineup, MIG-029) in one transaction for Add, Edit and Duplicate Show. Defined here because it writes
-- shows.venue_id, which this migration adds.
--
-- Rollout: apply before deploying the application. Recovery (forward): drop the column (revoke its grants first) and
-- the table; no show text is lost because none was changed.

begin;

create table public.venues (
  id uuid not null default gen_random_uuid(),
  name text not null,
  city text not null,
  address text,
  image_url text,
  created_at timestamptz not null default now(),
  constraint venues_pkey primary key (id),
  constraint venues_name_length check (char_length(btrim(name)) between 1 and 200),
  constraint venues_city_length check (char_length(btrim(city)) between 1 and 100),
  constraint venues_address_length check (address is null or char_length(btrim(address)) between 1 and 200),
  constraint venues_image_url_trusted check (
    image_url is null
    or (
      char_length(image_url) <= 2048
      and image_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'
    )
  )
);

comment on table public.venues is
  'Stable venue identities. Names are not unique; shows keep their own venue and city text as historical record.';

create index idx_venues_name_lower on public.venues using btree (lower(name));

alter table public.shows add column venue_id uuid;
alter table public.shows add constraint shows_venue_id_fkey
  foreign key (venue_id) references public.venues (id) on delete restrict;
comment on column public.shows.venue_id is
  'The venue identity, when known. shows.venue and shows.city remain the text as entered at the time.';
create index idx_shows_venue_id on public.shows using btree (venue_id, date_time) where venue_id is not null;

alter table public.venues enable row level security;
revoke all on table public.venues from public, anon, authenticated, service_role;
grant select, delete on public.venues to authenticated;
grant insert (name, city, address, image_url) on public.venues to authenticated;
grant update (name, city, address, image_url) on public.venues to authenticated;

create policy venues_select_members on public.venues
  for select to authenticated using ((select private.is_member()));
create policy venues_insert_members on public.venues
  for insert to authenticated with check ((select private.is_member()));
create policy venues_update_members on public.venues
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));
create policy venues_delete_admins on public.venues
  for delete to authenticated using ((select private.is_admin()));

-- Shows insert and update are granted by column; the existing shows policies apply unchanged.
grant insert (venue_id) on public.shows to authenticated;
grant update (venue_id) on public.shows to authenticated;

-- Atomic show save (B-54, DEC-141) ----------------------------------------------------------------------------------
-- Add Show, Edit Show and Duplicate write the show row and its lineup (public.set_show_lineup, MIG-029) in ONE call,
-- so a failure anywhere (an invalid or deleted artist, a deleted venue or series, a refused value) rolls back the whole
-- save: no show without its lineup, no edited show with a stale lineup. SECURITY INVOKER: the caller's existing shows
-- grants (by column) and the shows RLS policies decide, exactly as for a direct insert or update; nothing is elevated.
--   p_show_id  NULL creates a show; otherwise the show to update (P0002 when it does not exist or is not visible).
--   p_show     the show fields. Only the keys present are written, so a caller that omits series_id or venue_id leaves
--              them unchanged (Edit Show semantics). Unknown keys are refused; the lineup never travels in p_show.
--   p_lineup   NULL leaves the lineup as it is (a new show starts with none); an array replaces it through
--              set_show_lineup (same validation, billing, order and identity rules).
create function public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb)
returns public.shows
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid;
  v_unknown text;
  v_row public.shows;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can save a show.';
  end if;
  if p_show is null or jsonb_typeof(p_show) <> 'object' then
    raise exception using errcode = '22023', message = 'The show details must be an object.';
  end if;
  select k into v_unknown from jsonb_object_keys(p_show) as k
   where k not in ('title', 'date_time', 'time_local', 'venue', 'city', 'ticket_url', 'ticket_provider',
                   'google_photos_url', 'poster_url', 'notes', 'series_id', 'venue_id')
   limit 1;
  if v_unknown is not null then
    raise exception using errcode = '22023', message = 'Unknown show field: ' || v_unknown || '.';
  end if;

  if p_show_id is null then
    insert into public.shows (title, date_time, time_local, venue, city, ticket_url, ticket_provider,
                              google_photos_url, poster_url, notes, series_id, venue_id)
    values (p_show ->> 'title', (p_show ->> 'date_time')::timestamptz, p_show ->> 'time_local', p_show ->> 'venue',
            p_show ->> 'city', p_show ->> 'ticket_url', p_show ->> 'ticket_provider', p_show ->> 'google_photos_url',
            p_show ->> 'poster_url', p_show ->> 'notes', (p_show ->> 'series_id')::uuid, (p_show ->> 'venue_id')::uuid)
    returning id into v_id;
  else
    update public.shows s set
      title             = case when p_show ? 'title' then p_show ->> 'title' else s.title end,
      date_time         = case when p_show ? 'date_time' then (p_show ->> 'date_time')::timestamptz else s.date_time end,
      time_local        = case when p_show ? 'time_local' then p_show ->> 'time_local' else s.time_local end,
      venue             = case when p_show ? 'venue' then p_show ->> 'venue' else s.venue end,
      city              = case when p_show ? 'city' then p_show ->> 'city' else s.city end,
      ticket_url        = case when p_show ? 'ticket_url' then p_show ->> 'ticket_url' else s.ticket_url end,
      ticket_provider   = case when p_show ? 'ticket_provider' then p_show ->> 'ticket_provider' else s.ticket_provider end,
      google_photos_url = case when p_show ? 'google_photos_url' then p_show ->> 'google_photos_url' else s.google_photos_url end,
      poster_url        = case when p_show ? 'poster_url' then p_show ->> 'poster_url' else s.poster_url end,
      notes             = case when p_show ? 'notes' then p_show ->> 'notes' else s.notes end,
      series_id         = case when p_show ? 'series_id' then (p_show ->> 'series_id')::uuid else s.series_id end,
      venue_id          = case when p_show ? 'venue_id' then (p_show ->> 'venue_id')::uuid else s.venue_id end
    where s.id = p_show_id
    returning s.id into v_id;
    if v_id is null then
      raise exception using errcode = 'P0002', message = 'Show not found.';
    end if;
  end if;

  if p_lineup is not null then
    perform public.set_show_lineup(v_id, p_lineup);
  end if;

  select * into v_row from public.shows where id = v_id;
  return v_row;
end;
$$;

revoke all on function public.save_show(uuid, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_show(uuid, jsonb, jsonb) to authenticated;

-- Historical normalization ------------------------------------------------------------------------------------------
create temporary table mig030_keys on commit drop as
select s.id as show_id,
       s.date_time,
       regexp_replace(btrim(s.venue), '\s+', ' ', 'g') as venue_text,
       regexp_replace(btrim(s.city), '\s+', ' ', 'g') as city_text,
       lower(regexp_replace(btrim(s.venue), '\s+', ' ', 'g')) || E'\n' || lower(regexp_replace(btrim(s.city), '\s+', ' ', 'g')) as group_key
from public.shows s
where char_length(btrim(coalesce(s.venue, ''))) > 0
  and char_length(btrim(coalesce(s.city, ''))) > 0
  and lower(regexp_replace(btrim(s.venue), '\s+', ' ', 'g')) not in
      ('tba', 'tbd', 'tbc', 'unknown', 'secret location', 'secret', 'various', 'various venues', 'n/a', 'na', 'none', '-', '?');

create temporary table mig030_groups on commit drop as
select distinct on (k.group_key) k.group_key, gen_random_uuid() as venue_id, k.venue_text, k.city_text
from mig030_keys k
order by k.group_key, k.date_time desc, k.show_id;

insert into public.venues (id, name, city)
select g.venue_id, left(g.venue_text, 200), left(g.city_text, 100) from mig030_groups g;

update public.shows s
set venue_id = g.venue_id
from mig030_keys k
join mig030_groups g on g.group_key = k.group_key
where s.id = k.show_id;

do $$
declare v_shows integer; v_linked integer; v_venues integer; v_shared integer;
begin
  select count(*) into v_shows from public.shows;
  select count(*) into v_linked from public.shows where venue_id is not null;
  select count(*) into v_venues from public.venues;
  select count(*) into v_shared from (select lower(name) from public.venues group by lower(name) having count(*) > 1) d;
  raise notice 'MIG-030 venue normalization: % shows, % linked, % unresolved (placeholder or empty text), % venues created, % names shared by more than one venue',
    v_shows, v_linked, v_shows - v_linked, v_venues, v_shared;
end;
$$;

commit;
