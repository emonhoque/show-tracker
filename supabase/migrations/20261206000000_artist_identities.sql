-- Phase 6 (MIG-029): stable artist identities and the normalized show lineup.
--
-- Identity. `public.artists` already gives every Spotify-tracked artist a stable UUID, its tracking flag (`is_active`)
-- and its release history (`releases.artist_id`). That row stays the identity; nothing about it changes. This migration
-- lets an identity exist WITHOUT a Spotify profile (local acts, supporting acts), so `spotify_id` becomes optional.
-- Identity and release tracking are separate concepts: an identity is tracked only when `is_active` is true, which
-- now requires a Spotify ID. Identities created by members are never tracked automatically.
--
-- Lineup. `shows.show_artists` (JSON) stays exactly as it is: billing names, positions and order as originally entered,
-- read by cards, badges (DEC-089 key on lower-cased names), Recap, Home and the Discord bot. `public.show_lineup` adds
-- the relational association: one row per lineup slot (the JSON array index), the original billed name, the billing
-- position, and the artist identity when it is known. A NULL `artist_id` is an explicitly unresolved entry. Lineup
-- changes go through `public.set_show_lineup`, which writes both representations in one transaction; linked JSON
-- elements carry an `artist_id` key so cards can link to the artist page without another read.
--
-- Historical normalization (conservative, no guessing):
--   * A lineup entry is linked only by an exact Spotify ID match with an existing identity.
--   * A well-formed Spotify ID (22 base-62 characters) that has no identity yet gets one, untracked, named after the
--     entry's most recent billing; Spotify ID uniqueness makes this reliable.
--   * Entries without a Spotify ID (custom and local acts) are NEVER matched by name, not even to a single candidate.
--     They stay unresolved (artist_id NULL) and are corrected in Edit Show.
--   * Entries that are not objects or have no billed name get no row and are reported; their JSON is untouched.
--   Counts are raised as a NOTICE and can be re-run read-only with the reconciliation queries in DATABASE.md.
--
-- Permissions (owner decision, combined Phase 6 authorization): members read identities and lineups, create untracked
-- identities and edit them; members write lineups (shows are member-editable, DEC-014). Tracking stays a trusted
-- catalog operation (no member grant on `is_active` updates, releases or Discord follows). Deleting an identity is
-- administrator-only and only when nothing references it: `public.delete_unused_artist` is the single SECURITY DEFINER
-- function here, because the references it must rule out include private merchandise and Discord follows that
-- administrators cannot read; it checks `private.is_admin()` itself, pins an empty search_path, returns nothing but
-- success or a refusal, and is executable by `authenticated` only.
--
-- The Discord auto-follow trigger keeps its V1 function body. It now fires only for tracked inserts (`is_active` and a
-- Spotify ID), so an untracked identity creates no Discord follow.
--
-- Rollout: apply before deploying the application (it reads `show_lineup` and calls `set_show_lineup`). Recovery
-- (forward): drop `set_show_lineup`, `delete_unused_artist` and `show_lineup`, strip `artist_id` from the JSON elements,
-- delete identities with no Spotify ID or created by this migration if unreferenced, restore the NOT NULL and the
-- original trigger. No show, RSVP, ticket, expense, badge or release record is changed by this file except the
-- additive `artist_id` key in linked `show_artists` elements.

begin;

-- 1. Optional Spotify identity ------------------------------------------------------------------------------------
alter table public.artists alter column spotify_id drop not null;
alter table public.artists add column disambiguation text;

comment on column public.artists.spotify_id is
  'Optional Spotify artist ID. NULL for identities without a Spotify profile (local and supporting acts).';
comment on column public.artists.is_active is
  'Release tracking (Music page, cron). Independent of the identity; requires a Spotify ID.';
comment on column public.artists.disambiguation is
  'Optional short note that tells apart identities with the same name (for example a city). Never used for matching.';

-- Shape rules for values members can now write. NOT VALID: legacy catalog rows are not re-checked here (they came
-- from the Spotify API), but every new or updated row must satisfy them.
alter table public.artists add constraint artists_name_length
  check (char_length(btrim(artist_name)) between 1 and 200) not valid;
alter table public.artists add constraint artists_disambiguation_length
  check (disambiguation is null or char_length(btrim(disambiguation)) between 1 and 80);
alter table public.artists add constraint artists_spotify_id_format
  check (spotify_id is null or spotify_id ~ '^[A-Za-z0-9]{22}$') not valid;
alter table public.artists add constraint artists_spotify_url_format
  check (spotify_url is null or spotify_url ~ '^https://open\.spotify\.com/artist/[A-Za-z0-9]{22}$') not valid;
-- Artwork: Spotify's image host or this application's own Blob store (DEC-076), nothing else.
alter table public.artists add constraint artists_image_url_trusted
  check (
    image_url is null
    or (
      char_length(image_url) <= 2048
      and (
        image_url ~* '^https://i\.scdn\.co/[^[:space:]]*$'
        or image_url ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$'
      )
    )
  ) not valid;
-- Every existing row has a Spotify ID (it was NOT NULL), so this one is validated.
alter table public.artists add constraint artists_tracking_requires_spotify
  check (is_active is not true or spotify_id is not null);

create index idx_artists_name_lower on public.artists using btree (lower(artist_name));

-- Discord follows are created only for tracked artists (function body unchanged, V1 verbatim).
drop trigger trigger_auto_follow_artist on public.artists;
create trigger trigger_auto_follow_artist after insert on public.artists
  for each row when (new.is_active is true and new.spotify_id is not null)
  execute function public.auto_follow_new_artist();

-- 2. The relational lineup --------------------------------------------------------------------------------------
create table public.show_lineup (
  show_id uuid not null,
  slot smallint not null,
  billed_name text not null,
  billing text,
  artist_id uuid,
  constraint show_lineup_pkey primary key (show_id, slot),
  constraint show_lineup_show_id_fkey foreign key (show_id) references public.shows (id) on delete cascade,
  constraint show_lineup_artist_id_fkey foreign key (artist_id) references public.artists (id) on delete restrict,
  constraint show_lineup_slot_range check (slot between 0 and 199),
  constraint show_lineup_billed_name_length check (char_length(btrim(billed_name)) between 1 and 500),
  constraint show_lineup_billing_check check (billing is null or billing in ('Headliner', 'Support', 'Local'))
);

comment on table public.show_lineup is
  'One row per entry of shows.show_artists (slot = array index): the billed name as written, the billing position and, when known, the artist identity. artist_id NULL means unresolved.';
comment on column public.show_lineup.billing is
  'Headliner, Support or Local. NULL only for a historical entry whose stored position was none of these.';

create index idx_show_lineup_artist on public.show_lineup using btree (artist_id, show_id) where artist_id is not null;

alter table public.show_lineup enable row level security;
revoke all on table public.show_lineup from public, anon, authenticated, service_role;
grant select, delete on public.show_lineup to authenticated;
grant insert (show_id, slot, billed_name, billing, artist_id) on public.show_lineup to authenticated;

create policy show_lineup_select_members on public.show_lineup
  for select to authenticated using ((select private.is_member()));
create policy show_lineup_insert_members on public.show_lineup
  for insert to authenticated with check ((select private.is_member()));
create policy show_lineup_delete_members on public.show_lineup
  for delete to authenticated using ((select private.is_member()));

-- 3. Member access to identities ---------------------------------------------------------------------------------
-- Members create untracked identities and edit names, notes, Spotify links and artwork. Tracking (is_active updates)
-- and deletion are not granted.
grant insert (artist_name, disambiguation, spotify_id, spotify_url, image_url, is_active) on public.artists to authenticated;
grant update (artist_name, disambiguation, spotify_id, spotify_url, image_url) on public.artists to authenticated;

create policy artists_insert_members on public.artists
  for insert to authenticated
  with check ((select private.is_member()) and is_active is false);
create policy artists_update_members on public.artists
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));

-- 4. Saving a lineup: both representations in one transaction ------------------------------------------------------
-- p_lineup: [{ "name": billed name, "position": "Headliner" | "Support" | "Local", "artist_id": uuid or null,
--              "spotify_id", "spotify_url", "image_url" (kept only for an unresolved entry, and only when trusted) }]
create function public.set_show_lineup(p_show_id uuid, p_lineup jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_slot integer := 0;
  v_name text;
  v_position text;
  v_artist_id uuid;
  v_artist record;
  v_element jsonb;
  v_url text;
  v_image text;
  v_result jsonb := '[]'::jsonb;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a lineup.';
  end if;
  if p_lineup is null or jsonb_typeof(p_lineup) <> 'array' then
    raise exception using errcode = '22023', message = 'The lineup must be a list.';
  end if;
  if jsonb_array_length(p_lineup) > 50 then
    raise exception using errcode = '22023', message = 'A lineup can list at most 50 artists.';
  end if;

  -- Proves the show exists and is visible to the caller, and serializes concurrent saves of one lineup.
  perform 1 from public.shows where id = p_show_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  delete from public.show_lineup where show_id = p_show_id;

  for v_entry in select e.value from jsonb_array_elements(p_lineup) with ordinality as e(value, ord) order by e.ord loop
    if jsonb_typeof(v_entry) <> 'object' then
      raise exception using errcode = '22023', message = 'Each lineup entry must be an object.';
    end if;
    v_name := btrim(coalesce(v_entry ->> 'name', ''));
    if char_length(v_name) not between 1 and 200 then
      raise exception using errcode = '22023', message = 'Each artist needs a billed name of 1 to 200 characters.';
    end if;
    v_position := v_entry ->> 'position';
    if v_position is null or v_position not in ('Headliner', 'Support', 'Local') then
      raise exception using errcode = '22023', message = 'Each artist needs a billing position: Headliner, Support or Local.';
    end if;
    v_artist_id := nullif(v_entry ->> 'artist_id', '')::uuid;

    if v_artist_id is not null then
      select a.id, a.spotify_id, a.spotify_url, a.image_url into v_artist from public.artists a where a.id = v_artist_id;
      if not found then
        raise exception using errcode = '23503', message = 'An artist in this lineup no longer exists.';
      end if;
      v_element := jsonb_build_object('artist', v_name, 'position', v_position, 'artist_id', v_artist.id,
        'spotify_id', coalesce(v_artist.spotify_id, ''), 'spotify_url', coalesce(v_artist.spotify_url, ''));
      if v_artist.image_url is not null then
        v_element := v_element || jsonb_build_object('image_url', v_artist.image_url);
      end if;
    else
      -- Unresolved: keep the entry's own Spotify fields and artwork only when they have a trusted shape.
      v_url := nullif(v_entry ->> 'spotify_url', '');
      v_image := nullif(v_entry ->> 'image_url', '');
      v_element := jsonb_build_object('artist', v_name, 'position', v_position,
        'spotify_id', case when coalesce(v_entry ->> 'spotify_id', '') ~ '^[A-Za-z0-9]{22}$' then v_entry ->> 'spotify_id' else '' end,
        'spotify_url', case when v_url ~ '^https://open\.spotify\.com/artist/[A-Za-z0-9]{22}$' then v_url else '' end);
      if char_length(v_image) <= 2048 and (v_image ~* '^https://i\.scdn\.co/[^[:space:]]*$'
          or v_image ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$') then
        v_element := v_element || jsonb_build_object('image_url', v_image);
      end if;
    end if;

    insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id)
      values (p_show_id, v_slot, v_name, v_position, v_artist_id);
    v_result := v_result || jsonb_build_array(v_element);
    v_slot := v_slot + 1;
  end loop;

  update public.shows set show_artists = v_result where id = p_show_id;
  return v_result;
end;
$$;

revoke all on function public.set_show_lineup(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.set_show_lineup(uuid, jsonb) to authenticated;

-- 5. Administrator deletion of an unused identity ----------------------------------------------------------------
create function public.delete_unused_artist(p_artist_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_spotify text;
  v_active boolean;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can delete an artist.';
  end if;
  -- The row lock makes the checks and the delete one decision: a concurrent lineup save waits and then fails its
  -- foreign key.
  select a.spotify_id, a.is_active into v_spotify, v_active from public.artists a where a.id = p_artist_id for update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Artist not found.';
  end if;
  if v_active is true then
    raise exception using errcode = '23503', message = 'This artist is tracked for new releases. Stop tracking it first.';
  end if;
  if exists (select 1 from public.show_lineup l where l.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'This artist is on a show lineup.';
  end if;
  if exists (select 1 from public.releases r where r.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'This artist has release history.';
  end if;
  if exists (select 1 from public.user_artists u where u.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Members follow this artist.';
  end if;
  if exists (select 1 from public.merch_items m where m.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Merchandise is linked to this artist.';
  end if;
  if exists (select 1 from public.discord_artist_follows d where d.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Release notifications are configured for this artist.';
  end if;
  if v_spotify is not null and exists (select 1 from public.secret_badge_definitions s where s.spotify_id = v_spotify) then
    raise exception using errcode = '23503', message = 'A badge definition references this artist.';
  end if;
  delete from public.artists a where a.id = p_artist_id;
end;
$$;

revoke all on function public.delete_unused_artist(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_unused_artist(uuid) to authenticated;

-- 6. Historical normalization ------------------------------------------------------------------------------------
create temporary table mig029_lineup_source on commit drop as
select s.id as show_id,
       s.date_time,
       (e.ord - 1)::integer as slot,
       e.elem,
       case when jsonb_typeof(e.elem) = 'object' then nullif(btrim(e.elem ->> 'artist'), '') end as billed_name,
       case when jsonb_typeof(e.elem) = 'object' and e.elem ->> 'position' in ('Headliner', 'Support', 'Local')
            then e.elem ->> 'position' end as billing,
       case when jsonb_typeof(e.elem) = 'object' then nullif(btrim(e.elem ->> 'spotify_id'), '') end as spotify_id
from public.shows s
cross join lateral jsonb_array_elements(
  case when jsonb_typeof(s.show_artists) = 'array' then s.show_artists else '[]'::jsonb end
) with ordinality as e(elem, ord);

-- Spotify IDs with no identity yet: one untracked identity each, named after the most recent billing.
create temporary table mig029_created (id uuid) on commit drop;
with created as (
  insert into public.artists (artist_name, spotify_id, spotify_url, image_url, is_active)
  select distinct on (l.spotify_id)
         left(l.billed_name, 200),
         l.spotify_id,
         'https://open.spotify.com/artist/' || l.spotify_id,
         case when char_length(l.elem ->> 'image_url') <= 2048
                and (l.elem ->> 'image_url' ~* '^https://i\.scdn\.co/[^[:space:]]*$'
                  or l.elem ->> 'image_url' ~* '^https://dorosdstv5ifoevu\.public\.blob\.vercel-storage\.com/[^[:space:]]*$')
              then l.elem ->> 'image_url' end,
         false
  from mig029_lineup_source l
  where l.spotify_id ~ '^[A-Za-z0-9]{22}$'
    and l.billed_name is not null
    and not exists (select 1 from public.artists a where a.spotify_id = l.spotify_id)
  order by l.spotify_id, l.date_time desc, l.slot
  returning id
)
insert into mig029_created (id) select id from created;

-- Every usable entry gets a row; only an exact Spotify ID links it.
insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id)
select l.show_id, l.slot, l.billed_name, l.billing, a.id
from mig029_lineup_source l
left join public.artists a on a.spotify_id = l.spotify_id
where l.billed_name is not null;

-- Linked JSON elements gain an `artist_id` key; nothing else in the JSON changes, order included.
update public.shows s
set show_artists = (
  select jsonb_agg(case when l.artist_id is not null then e.elem || jsonb_build_object('artist_id', l.artist_id) else e.elem end order by e.ord)
  from jsonb_array_elements(s.show_artists) with ordinality as e(elem, ord)
  left join public.show_lineup l on l.show_id = s.id and l.slot = e.ord - 1
)
where exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id is not null);

do $$
declare
  v_entries integer; v_rows integer; v_linked integer; v_unresolved integer; v_created integer; v_candidates integer;
begin
  select count(*) into v_entries from mig029_lineup_source;
  select count(*) into v_rows from public.show_lineup;
  select count(*) into v_linked from public.show_lineup where artist_id is not null;
  select count(*) into v_unresolved from public.show_lineup where artist_id is null;
  select count(*) into v_created from mig029_created;
  select count(*) into v_candidates from public.show_lineup l
    where l.artist_id is null and exists (select 1 from public.artists a where lower(a.artist_name) = lower(l.billed_name));
  raise notice 'MIG-029 artist normalization: % lineup entries, % rows, % linked by Spotify ID, % unresolved (% share a name with an identity and need review), % skipped (no billed name), % identities created (untracked)',
    v_entries, v_rows, v_linked, v_unresolved, v_candidates, v_entries - v_rows, v_created;
end;
$$;

commit;
