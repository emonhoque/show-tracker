-- MAINT-20 (MIG-050, DEC-305): optional Apple Music identity for an artist, administrator-only writes, and the shared
-- request budget for Apple's public iTunes Search API.
--
--   public.artists                 apple_music_artist_id and apple_music_url, both nullable and independent of the Spotify
--                                  columns. Both or neither; the URL must be https://music.apple.com/<storefront>/artist/
--                                  [<slug>/]<id> and end with the stored id; the id is unique. Every existing row keeps
--                                  both columns empty. Members have NO column grant on them (the Spotify columns keep the
--                                  member grants they had), so only the functions below can write them.
--   private.apply_artist_apple_music
--                                  The one write rule: lock the artist row, compare the artist's current Apple Music id with
--                                  the id the caller saw (a stale caller changes nothing), then link, change or unlink; an
--                                  id another artist holds is a conflict that names that artist. No Apple column is written
--                                  anywhere else. Spotify fields, artwork, name, tracking and every association are never
--                                  touched. Not granted to anyone.
--   public.set_artist_apple_music  SECURITY DEFINER, administrators only (private.is_admin(), checked inside), fixed empty
--                                  search_path: link, change or unlink one artist.
--   public.link_artists_apple_music
--                                  SECURITY DEFINER, administrators only: the bulk writer. Up to 100 items, each only ever
--                                  linking an UNLINKED artist (the expected id is always empty, so an artist linked or
--                                  changed since the review is reported stale and never overwritten). Each item is its own
--                                  sub-transaction; one result per item, never a silent success.
--   private.apple_music_requests, public.claim_apple_music_request
--                                  The shared request budget (see DATABASE.md): every outbound Apple request first claims a
--                                  slot here, so the limit holds across every serverless instance. 15 requests per rolling
--                                  minute, at most 12 of them for bulk matching; an Apple 403 or 429 reports a penalty that
--                                  closes the budget for a minute. Administrators only.
--   audit                          private.audit_rules() gains the two columns, so every link, change and unlink is recorded
--                                  by the existing artist audit trigger (the actor is the signed-in administrator).
--
-- Data written by this migration: none (two nullable columns, constraints, one empty private table).
-- Apply before deploying the MAINT-20 application (the artist page and directory read the new columns; the routes call the
-- functions). The application deployed before it keeps working against it.
-- Recovery (forward), only while no artist is linked: drop the three public functions and the two private objects, restore
-- the MIG-048 private.audit_rules() body, drop the five constraints and the two columns. After artists are linked, unlink
-- them first (the audit log keeps the history).

begin;

alter table public.artists
  add column apple_music_artist_id text,
  add column apple_music_url text;

alter table public.artists
  add constraint artists_apple_music_id_format
    check (apple_music_artist_id is null or apple_music_artist_id ~ '^[1-9][0-9]{0,14}$'),
  add constraint artists_apple_music_url_format
    check (apple_music_url is null
      or apple_music_url ~ '^https://music\.apple\.com/[a-z]{2}/artist/([A-Za-z0-9%._~-]{1,200}/)?[0-9]{1,15}$'),
  add constraint artists_apple_music_pair
    check ((apple_music_artist_id is null) = (apple_music_url is null)),
  add constraint artists_apple_music_url_matches_id
    check (apple_music_url is null or substring(apple_music_url from '([0-9]+)$') = apple_music_artist_id),
  add constraint artists_apple_music_artist_id_key unique (apple_music_artist_id);

comment on column public.artists.apple_music_artist_id is
  'Optional Apple Music artist ID (MIG-050). Independent of spotify_id. Written only by public.set_artist_apple_music and public.link_artists_apple_music (administrators).';
comment on column public.artists.apple_music_url is
  'Apple Music artist profile URL, https://music.apple.com/<storefront>/artist/[<slug>/]<id>, ending with apple_music_artist_id (MIG-050).';

-- Audit coverage: the MIG-048 rules with the two Apple Music columns -----------------------------------------------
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
revoke all on function private.audit_rules() from public, anon, authenticated, service_role;

-- The write rule ----------------------------------------------------------------------------------------------------
-- p_expected is the Apple Music id the caller saw (null when it saw none). p_id null unlinks. Returns a jsonb object whose
-- "status" is one of: linked, unlinked, unchanged, stale, conflict, invalid, not_found.
create function private.apply_artist_apple_music(p_artist_id uuid, p_id text, p_url text, p_expected text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_found boolean;
  v_current text;
  v_current_url text;
  v_holder_id uuid;
  v_holder_name text;
begin
  select a.apple_music_artist_id, a.apple_music_url into v_current, v_current_url
    from public.artists a where a.id = p_artist_id for update;
  v_found := found;
  if not v_found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_current is distinct from p_expected then
    return jsonb_build_object('status', 'stale', 'current_id', v_current);
  end if;

  if p_id is null then
    if v_current is null then
      return jsonb_build_object('status', 'unchanged');
    end if;
    update public.artists set apple_music_artist_id = null, apple_music_url = null where id = p_artist_id;
    return jsonb_build_object('status', 'unlinked');
  end if;

  if p_id !~ '^[1-9][0-9]{0,14}$'
     or p_url is null
     or p_url !~ '^https://music\.apple\.com/[a-z]{2}/artist/([A-Za-z0-9%._~-]{1,200}/)?[0-9]{1,15}$'
     or substring(p_url from '([0-9]+)$') is distinct from p_id then
    return jsonb_build_object('status', 'invalid');
  end if;
  if p_id = v_current and p_url = v_current_url then
    return jsonb_build_object('status', 'unchanged');
  end if;

  select a.id, a.artist_name into v_holder_id, v_holder_name
    from public.artists a where a.apple_music_artist_id = p_id and a.id <> p_artist_id;
  if found then
    return jsonb_build_object('status', 'conflict', 'holder', jsonb_build_object('id', v_holder_id, 'artist_name', v_holder_name));
  end if;

  update public.artists set apple_music_artist_id = p_id, apple_music_url = p_url where id = p_artist_id;
  return jsonb_build_object('status', 'linked');
exception
  when unique_violation then
    -- Another administrator linked the same id between the check and the write.
    return jsonb_build_object('status', 'conflict');
  when check_violation then
    return jsonb_build_object('status', 'invalid');
end;
$$;
revoke all on function private.apply_artist_apple_music(uuid, text, text, text) from public, anon, authenticated, service_role;

-- SECURITY DEFINER: members hold no grant on the Apple Music columns. Authorization is the administrator check inside.
create function public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can change an artist''s Apple Music profile.';
  end if;
  if p_artist_id is null then
    raise exception using errcode = '22023', message = 'Choose an artist.';
  end if;
  v_result := private.apply_artist_apple_music(p_artist_id, p_apple_music_id, p_apple_music_url, p_expected_id);
  return v_result || coalesce((select jsonb_build_object('apple_music_artist_id', a.apple_music_artist_id, 'apple_music_url', a.apple_music_url)
                                 from public.artists a where a.id = p_artist_id), '{}'::jsonb);
end;
$$;
revoke all on function public.set_artist_apple_music(uuid, text, text, text) from public, anon, authenticated, service_role;
grant execute on function public.set_artist_apple_music(uuid, text, text, text) to authenticated;

-- The bulk writer: items are [{ "artist_id": uuid, "apple_music_id": text, "apple_music_url": text }]. It only links artists
-- that are still unlinked; there is no way to replace or unlink through it.
create function public.link_artists_apple_music(p_items jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_item jsonb;
  v_artist uuid;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can link artists to Apple Music.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception using errcode = '22023', message = 'Send between 1 and 100 artists at a time.';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_items) e loop
    v_artist := null;
    begin
      if jsonb_typeof(v_item) <> 'object' or coalesce(v_item ->> 'apple_music_id', '') = '' then
        -- An item without an id would unlink; the bulk writer never unlinks.
        v_result := jsonb_build_object('status', 'invalid');
      else
        v_artist := (v_item ->> 'artist_id')::uuid;
        v_result := private.apply_artist_apple_music(
          v_artist, v_item ->> 'apple_music_id', v_item ->> 'apple_music_url', null);
      end if;
    exception when others then
      v_result := jsonb_build_object('status', 'invalid');
    end;
    v_results := v_results || jsonb_build_array(jsonb_build_object('artist_id', v_artist) || v_result);
  end loop;
  return jsonb_build_object('results', v_results);
end;
$$;
revoke all on function public.link_artists_apple_music(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.link_artists_apple_music(jsonb) to authenticated;

-- The shared request budget -------------------------------------------------------------------------------------------
create table private.apple_music_requests (
  id         bigint generated always as identity primary key,
  kind       text not null constraint apple_music_requests_kind check (kind in ('interactive', 'bulk', 'penalty')),
  claimed_at timestamptz not null default clock_timestamp()
);
create index apple_music_requests_claimed on private.apple_music_requests (claimed_at);
comment on table private.apple_music_requests is
  'Recent outbound Apple iTunes Search API requests (MIG-050), for the shared per-minute budget. Rows older than ten minutes are deleted by every claim.';
alter table private.apple_music_requests enable row level security;
revoke all on table private.apple_music_requests from public, anon, authenticated, service_role;
revoke all on sequence private.apple_music_requests_id_seq from public, anon, authenticated, service_role;

-- Claims one outbound request. Returns 0 when the request may be sent now (the claim is recorded), otherwise the number of
-- seconds to wait. p_kind 'penalty' is reported after Apple answered 403 or 429: it closes the budget for a minute.
-- SECURITY DEFINER because the table is private; administrators only, checked inside.
create function public.claim_apple_music_request(p_kind text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  c_window constant interval := interval '60 seconds';
  c_total constant integer := 15;
  c_bulk constant integer := 12;
  v_now timestamptz := clock_timestamp();
  v_total integer;
  v_bulk integer;
  v_wait numeric := 0;
  v_at timestamptz;
  v_penalty timestamptz;
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can search Apple Music.';
  end if;
  if p_kind is null or p_kind not in ('interactive', 'bulk', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;

  perform pg_advisory_xact_lock(hashtext('show_tracker.apple_music_requests'));
  delete from private.apple_music_requests r where r.claimed_at < v_now - interval '10 minutes';

  if p_kind = 'penalty' then
    select max(r.claimed_at) into v_penalty from private.apple_music_requests r
     where r.kind = 'penalty' and r.claimed_at > v_now - c_window;
    if v_penalty is null then
      insert into private.apple_music_requests (kind, claimed_at)
        select 'penalty', v_now from generate_series(1, c_total);
      return 60;
    end if;
    return greatest(1, ceil(extract(epoch from (v_penalty + c_window - v_now)))::integer);
  end if;

  select count(*)::integer, (count(*) filter (where r.kind = 'bulk'))::integer into v_total, v_bulk
    from private.apple_music_requests r where r.claimed_at > v_now - c_window;

  if v_total >= c_total then
    select r.claimed_at into v_at from private.apple_music_requests r
     where r.claimed_at > v_now - c_window order by r.claimed_at offset (v_total - c_total) limit 1;
    v_wait := greatest(v_wait, extract(epoch from (v_at + c_window - v_now)));
  end if;
  if p_kind = 'bulk' and v_bulk >= c_bulk then
    select r.claimed_at into v_at from private.apple_music_requests r
     where r.kind = 'bulk' and r.claimed_at > v_now - c_window order by r.claimed_at offset (v_bulk - c_bulk) limit 1;
    v_wait := greatest(v_wait, extract(epoch from (v_at + c_window - v_now)));
  end if;

  if v_wait > 0 then
    return greatest(1, ceil(v_wait)::integer);
  end if;
  insert into private.apple_music_requests (kind, claimed_at) values (p_kind, v_now);
  return 0;
end;
$$;
revoke all on function public.claim_apple_music_request(text) from public, anon, authenticated, service_role;
grant execute on function public.claim_apple_music_request(text) to authenticated;

commit;
