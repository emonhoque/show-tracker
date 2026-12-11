-- MAINT-09 (MIG-034): stable lineup entries, lineup revisions and a single lineup writer.
--
--   show_lineup.id             the entry's identity (new primary key). It survives reordering, billing changes,
--                              spelling corrections and artist linking, so a member's artist selection (MIG-035) can
--                              point at it. (show_id, slot) stays unique, now deferrable so entries move in place.
--   show_lineup.added_revision the lineup revision that added the entry (0 for everything that already existed).
--   shows.lineup_revision      increases on every real lineup change. A changed lineup must name the current value.
--   shows.show_artists         unchanged shape plus `entry_id` per element, which is how the editor learns the ids.
--
-- One writer: public.set_show_lineup becomes SECURITY DEFINER and members lose every direct write on show_lineup and
-- shows.show_artists, so the two representations cannot drift (B-55). It checks membership itself, uses an empty
-- search_path, and writes only the lineup, shows.show_artists and shows.lineup_revision of the one show named.
-- public.save_show stays SECURITY INVOKER and gains p_lineup_revision. The lineup limit rises from 50 to 200.
--
-- Conflicts raise PT409 (HTTP 409 through the Data API) and save nothing. A lineup equal to the stored one is never
-- a conflict: from a stale or unversioned caller it writes nothing at all.
--
-- Rollout requires a drained maintenance window paired with MIG-035 and the compatible application.
-- Unversioned lineup changes intentionally fail. Preserve entry IDs and revisions during forward recovery.

begin;

-- Entry IDs are copied into billing by slot. Refuse a drifted upgrade before assigning any IDs by position.
lock table public.shows, public.show_lineup in share row exclusive mode;
do $$
begin
  if exists (
    with billed as (
      select s.id as show_id, e.pos - 1 as slot, btrim(e.value ->> 'artist') as name,
             nullif(e.value ->> 'artist_id', '') as artist_id
        from public.shows s
       cross join lateral jsonb_array_elements(case when jsonb_typeof(s.show_artists) = 'array'
         then s.show_artists else '[]'::jsonb end) with ordinality e(value, pos)
       where jsonb_typeof(e.value) = 'object' and btrim(e.value ->> 'artist') <> ''
    )
    select 1 from billed b full join public.show_lineup l on l.show_id = b.show_id and l.slot = b.slot
     where b.show_id is null or l.show_id is null
        or b.name collate "C" is distinct from btrim(l.billed_name) collate "C"
        or b.artist_id is distinct from l.artist_id::text
  ) then
    raise exception using errcode = '23514', message = 'Normalized lineups and billing must align by slot before assigning entry IDs.';
  end if;
end;
$$;

alter table public.shows add column lineup_revision integer not null default 0;
comment on column public.shows.lineup_revision is
  'Increases on every change to the lineup. A save that changes the lineup must name the current value.';

alter table public.show_lineup add column id uuid not null default gen_random_uuid();
alter table public.show_lineup add column added_revision integer not null default 0;
alter table public.show_lineup drop constraint show_lineup_pkey;
alter table public.show_lineup add constraint show_lineup_pkey primary key (id);
alter table public.show_lineup add constraint show_lineup_show_slot_key unique (show_id, slot) deferrable initially deferred;
alter table public.show_lineup add constraint show_lineup_show_id_id_key unique (show_id, id);
comment on column public.show_lineup.id is
  'Stable identity of this lineup entry. Reordering, billing, spelling corrections and artist linking keep it.';
comment on column public.show_lineup.added_revision is
  'shows.lineup_revision at which the entry was added; 0 for entries that existed before revisions.';

-- NFC, JavaScript whitespace collapsed and trimmed, then ASCII case folded. Non-ASCII case stays distinct.
-- Match normalizedArtistName in lib/artist-attendance.ts. C collation makes the regex range lexical.
create function private.artist_name_key(p_name text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select translate(btrim(regexp_replace(normalize(p_name, NFC) collate "C",
    '[\t\n\v\f\r    -     　﻿]+', ' ', 'g'), ' '),
    'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz')
$$;
revoke all on function private.artist_name_key(text) from public, anon, authenticated, service_role;

-- Copies each entry's id into the billing JSON the editor reads. Idempotent. Run here for existing shows, and by the
-- production import after it loads lineups (as the database owner; no application role may execute it).
create function private.sync_billing_entry_ids() returns integer
language sql set search_path = ''
as $$
  with rebuilt as (
    select s.id, (
      select jsonb_agg(case when l.id is null or jsonb_typeof(e.value) <> 'object' then e.value
                            else e.value || jsonb_build_object('entry_id', l.id) end order by e.ord)
        from jsonb_array_elements(s.show_artists) with ordinality e(value, ord)
        left join public.show_lineup l on l.show_id = s.id and l.slot = e.ord - 1
    ) as billing
    from public.shows s
    where case when jsonb_typeof(s.show_artists) = 'array' then jsonb_array_length(s.show_artists) > 0 else false end
  ), updated as (
    update public.shows s set show_artists = r.billing from rebuilt r
     where r.id = s.id and s.show_artists is distinct from r.billing returning 1
  )
  select count(*)::integer from updated
$$;
revoke all on function private.sync_billing_entry_ids() from public, anon, authenticated, service_role;
select private.sync_billing_entry_ids();

-- The one lineup writer --------------------------------------------------------------------------------------------
-- p_lineup: [{ "name", "position": "Headliner" | "Support" | "Local", "artist_id": uuid or null,
--              "entry_id": the existing entry this is, or absent for a new one,
--              "same_act": true when a different name or artist still means the same act,
--              "spotify_id", "spotify_url", "image_url" (kept only for an unresolved entry, and only when trusted) }]
-- p_expected_revision: the shows.lineup_revision the caller read. Required to change a lineup that has one.
drop function public.set_show_lineup(uuid, jsonb);
create function public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_slot integer := 0;
  v_name text;
  v_position text;
  v_artist_id uuid;
  v_artist record;
  v_old record;
  v_id uuid;
  v_kept uuid[] := '{}';
  v_element jsonb;
  v_url text;
  v_image text;
  v_result jsonb := '[]'::jsonb;
  v_billing jsonb;
  v_revision integer;
  v_changed boolean;
begin
  if not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members can change a lineup.';
  end if;
  if p_lineup is null or jsonb_typeof(p_lineup) <> 'array' then
    raise exception using errcode = '22023', message = 'The lineup must be a list.';
  end if;
  if jsonb_array_length(p_lineup) > 200 then
    raise exception using errcode = '22023', message = 'A lineup can list at most 200 artists.';
  end if;

  -- Proves the show exists and serializes concurrent saves of one lineup.
  select s.lineup_revision, s.show_artists into v_revision, v_billing
    from public.shows s where s.id = p_show_id for no key update;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  v_changed :=
    (select coalesce(jsonb_agg(jsonb_build_array(l.billed_name, l.billing, l.artist_id) order by l.slot), '[]'::jsonb)
       from public.show_lineup l where l.show_id = p_show_id)
    is distinct from
    (select coalesce(jsonb_agg(jsonb_build_array(btrim(coalesce(e.value ->> 'name', '')), e.value ->> 'position',
              nullif(e.value ->> 'artist_id', '')::uuid) order by e.ord), '[]'::jsonb)
       from jsonb_array_elements(p_lineup) with ordinality e(value, ord));

  if not v_changed then
    -- Nothing to change. A caller that has not seen the current revision must not rewrite anything.
    if p_expected_revision is distinct from v_revision then
      return coalesce(v_billing, '[]'::jsonb);
    end if;
  else
    -- A page that has not seen the current lineup may not replace it, including one that was deliberately cleared.
    if p_expected_revision is distinct from v_revision
       and (v_revision > 0 or exists (select 1 from public.show_lineup l where l.show_id = p_show_id)) then
      raise exception using errcode = 'PT409', message = 'The lineup changed since you opened it. Reload and try again.';
    end if;
    v_revision := v_revision + 1;
  end if;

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

    -- Which existing entry is this? An unchanged lineup matches in order (historical slots may have gaps); an edit by
    -- the id the editor sent.
    v_id := null;
    if not v_changed then
      -- Earlier turns have already renumbered the first v_slot rows to 0..v_slot-1, so order still holds.
      select l.id into v_id from public.show_lineup l where l.show_id = p_show_id order by l.slot offset v_slot limit 1;
    elsif nullif(v_entry ->> 'entry_id', '') is not null then
      select l.id, l.billed_name, l.artist_id into v_old from public.show_lineup l
       where l.show_id = p_show_id and l.id = (v_entry ->> 'entry_id')::uuid;
      if not found then
        raise exception using errcode = 'PT409', message = 'The lineup changed since you opened it. Reload and try again.';
      end if;
      if v_old.id = any (v_kept) then
        raise exception using errcode = '22023', message = 'A lineup entry was sent twice.';
      end if;
      -- Same act: spelling, billing, order, linking and unlinking keep the entry. A different name, or a move from one
      -- artist to another, keeps it only when the editor says it is the same act.
      if coalesce((v_entry ->> 'same_act')::boolean, false)
         or (private.artist_name_key(v_old.billed_name) collate "C" = private.artist_name_key(v_name) collate "C"
             and not coalesce(v_old.artist_id <> v_artist_id, false))
         or coalesce(v_old.artist_id = v_artist_id, false) then
        v_id := v_old.id;
      end if;
    end if;

    if v_id is null then
      insert into public.show_lineup (show_id, slot, billed_name, billing, artist_id, added_revision)
        values (p_show_id, v_slot, v_name, v_position, v_artist_id, v_revision)
        returning id into v_id;
    else
      update public.show_lineup set slot = v_slot, billed_name = v_name, billing = v_position, artist_id = v_artist_id
       where id = v_id;
    end if;
    v_kept := v_kept || v_id;
    v_result := v_result || jsonb_build_array(v_element || jsonb_build_object('entry_id', v_id));
    v_slot := v_slot + 1;
  end loop;

  delete from public.show_lineup l where l.show_id = p_show_id and not (l.id = any (v_kept));
  update public.shows set show_artists = v_result, lineup_revision = v_revision where id = p_show_id;
  return v_result;
end;
$$;
revoke all on function public.set_show_lineup(uuid, jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_show_lineup(uuid, jsonb, integer) to authenticated;

-- save_show: the MIG-030 body plus p_lineup_revision. The default keeps a caller that does not send it working for a
-- new show and for an unchanged lineup.
drop function public.save_show(uuid, jsonb, jsonb);
create function public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer default null)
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
    perform public.set_show_lineup(v_id, p_lineup, p_lineup_revision);
  end if;

  select * into v_row from public.shows where id = v_id;
  return v_row;
end;
$$;
revoke all on function public.save_show(uuid, jsonb, jsonb, integer) from public, anon, authenticated, service_role;
grant execute on function public.save_show(uuid, jsonb, jsonb, integer) to authenticated;

-- set_show_lineup is now the only way to write either representation.
revoke insert (show_artists), update (show_artists) on public.shows from authenticated;
revoke insert, delete on public.show_lineup from authenticated;
revoke insert (show_id, slot, billed_name, billing, artist_id) on public.show_lineup from authenticated;
drop policy show_lineup_insert_members on public.show_lineup;
drop policy show_lineup_delete_members on public.show_lineup;

commit;
