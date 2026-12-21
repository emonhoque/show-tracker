-- Show Tracker V2 · V2.2 WS-G · FT-0140 · Artist bucket list (MIG-092)
--
-- STATUS: LOCAL. NOT PUSHED, NOT APPLIED to any hosted database. Pinned in the commit that is applied to hosted development. Roll forward only.
--
-- Owner decision D-19 (WS-G): the bucket list is PRIVATE to the member, alerts are optional and off by default, and the list is
-- independent of artist tracking and follows. Additive: one new table and one service-role read; nothing existing changes.
--
-- 1. public.artist_bucket_list              a member's own want-to-see artists; own rows only, no other member (not even an
--                                           administrator) can read them. Completion is NOT stored: it is derived from confirmed
--                                           attendance at read time (lib/bucket-list.ts), so un-confirming attendance reopens it.
-- 3. public.admin_merge_artists            carries members' bucket list entries to the kept artist (copy of the 20261222110000 body plus step 3b).
-- 2. public.notification_bucket_list_candidates   service-role read for the optional alert step: upcoming shows that list an artist
--                                           a member put on their list with alerts on, when the member has not already answered.

begin;

create table public.artist_bucket_list (
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  artist_id  uuid not null references public.artists (id) on delete cascade,
  alerts     boolean not null default false,
  created_at timestamp with time zone not null default now(),
  constraint artist_bucket_list_pkey primary key (user_id, artist_id)
);
create index artist_bucket_list_artist on public.artist_bucket_list (artist_id);
comment on table public.artist_bucket_list is
  'A member''s private want-to-see artists (WS-G, FT-0140). Own rows only. Independent of tracking and follows. Completion is derived from confirmed attendance after created_at, never stored. alerts is off by default.';

alter table public.artist_bucket_list enable row level security;
revoke all on table public.artist_bucket_list from public, anon, authenticated, service_role;
grant select, delete on table public.artist_bucket_list to authenticated;
grant insert (artist_id, alerts), update (alerts) on table public.artist_bucket_list to authenticated;

create policy artist_bucket_list_select_own on public.artist_bucket_list
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy artist_bucket_list_insert_own on public.artist_bucket_list
  for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy artist_bucket_list_update_own on public.artist_bucket_list
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy artist_bucket_list_delete_own on public.artist_bucket_list
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

-- 2. Alert candidates ----------------------------------------------------------------------------------------------------------
-- Upcoming shows (not recycled, starting after p_now and within a year) whose lineup holds a listed artist, for members whose
-- entry has alerts on and who have not already answered Going or Maybe for that show. Inactive accounts are left out. The
-- consumer's dedup key (member, artist, show) makes each alert once only.
create function public.notification_bucket_list_candidates(p_now timestamp with time zone)
returns table (user_id uuid, artist_id uuid, artist_name text, show_id uuid, title text, venue text, city text, starts_at timestamp with time zone)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct b.user_id, b.artist_id, a.artist_name, s.id, s.title, s.venue, s.city, s.date_time
    from public.artist_bucket_list b
    join public.artists a on a.id = b.artist_id
    join public.show_lineup l on l.artist_id = b.artist_id
    join public.shows s on s.id = l.show_id and s.recycled_at is null
                       and s.date_time > p_now and s.date_time < p_now + interval '1 year'
   where b.alerts
     and private.account_is_active(b.user_id)
     and not exists (select 1 from public.rsvps r where r.show_id = s.id and r.user_id = b.user_id and r.status in ('going', 'maybe'))
   order by s.date_time, b.user_id
   limit 5000;
$$;
comment on function public.notification_bucket_list_candidates(p_now timestamp with time zone) is
  'Upcoming shows whose lineup holds an artist a member listed with alerts on, for the service-role bucket list alert step (FT-0140). Excludes recycled shows, inactive accounts and shows the member already answered Going or Maybe. SECURITY DEFINER; service role only.';
revoke all on function public.notification_bucket_list_candidates(p_now timestamp with time zone)
  from public, anon, authenticated, service_role;
grant execute on function public.notification_bucket_list_candidates(p_now timestamp with time zone) to service_role;

-- 3. Artist merge (admin_merge_artists, 20261222110000) --------------------------------------------------------------------
-- A new reference to artists must be handled by the merge (the integration guard in tests/db/features/artist-merge-database.mjs).
-- This is the 20261222110000 definition, unchanged, plus step 3b: bucket list entries move to the kept artist, one per member. Its
-- grants are kept by CREATE OR REPLACE.
create or replace function public.admin_merge_artists(p_source uuid, p_target uuid, p_expected text, p_resolution jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_plan jsonb;
  v_s public.artists;
  v_t public.artists;
  v_conflict jsonb;
  v_choice text;
  v_spotify_id text;
  v_spotify_url text;
  v_apple_id text;
  v_apple_url text;
  v_soundcloud text;
  v_image text;
  v_dropped jsonb;
  v_show_ids uuid[];
  v_entries integer;
  v_releases integer;
  v_follow record;
  v_target_follow public.discord_artist_follows;
  v_followers_merged integer := 0;
  v_discord_merged integer := 0;
  v_lost_ids text[] := '{}';
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge artists.';
  end if;
  if p_expected is null or p_expected !~ '^[0-9a-f]{32}$' or p_resolution is null or jsonb_typeof(p_resolution) <> 'object' then
    raise exception using errcode = '22023', message = 'Invalid merge request.';
  end if;
  if p_source is null or p_target is null or p_source = p_target then
    return jsonb_build_object('status', 'invalid');
  end if;

  -- One merge at a time; both rows in a fixed order so two opposite merges cannot deadlock.
  perform pg_advisory_xact_lock(hashtext('public.artists.merge'));
  perform 1 from public.artists a where a.id in (p_source, p_target) order by a.id for update;
  v_plan := private.artist_merge_plan(p_source, p_target);
  if v_plan ->> 'status' <> 'ready' then
    return jsonb_build_object('status', v_plan ->> 'status');
  end if;
  if v_plan ->> 'digest' <> p_expected then
    return jsonb_build_object('status', 'stale', 'plan', v_plan);
  end if;
  if jsonb_array_length(v_plan -> 'shared_shows') > 0 then
    return jsonb_build_object('status', 'blocked', 'reason', 'shared_shows', 'plan', v_plan);
  end if;

  select * into v_s from public.artists a where a.id = p_source;
  select * into v_t from public.artists a where a.id = p_target;

  -- The profiles the kept artist will hold. A difference needs an explicit choice.
  v_spotify_id := v_t.spotify_id; v_spotify_url := v_t.spotify_url;
  v_apple_id := v_t.apple_music_artist_id; v_apple_url := v_t.apple_music_url;
  v_soundcloud := v_t.soundcloud_url;
  for v_conflict in select * from jsonb_array_elements(v_plan -> 'profile_conflicts') loop
    v_choice := p_resolution ->> (v_conflict ->> 'field');
    if v_choice is null or v_choice not in ('source', 'target') then
      return jsonb_build_object('status', 'unresolved', 'field', v_conflict ->> 'field', 'plan', v_plan);
    end if;
  end loop;
  v_choice := p_resolution ->> 'spotify';
  if v_t.spotify_id is null then v_spotify_id := v_s.spotify_id; v_spotify_url := v_s.spotify_url;
  elsif v_s.spotify_id is not null and v_s.spotify_id <> v_t.spotify_id and v_choice = 'source' then v_spotify_id := v_s.spotify_id; v_spotify_url := v_s.spotify_url; end if;
  v_choice := p_resolution ->> 'apple_music';
  if v_t.apple_music_artist_id is null then v_apple_id := v_s.apple_music_artist_id; v_apple_url := v_s.apple_music_url;
  elsif v_s.apple_music_artist_id is not null and v_s.apple_music_artist_id <> v_t.apple_music_artist_id and v_choice = 'source' then v_apple_id := v_s.apple_music_artist_id; v_apple_url := v_s.apple_music_url; end if;
  v_choice := p_resolution ->> 'soundcloud';
  if v_t.soundcloud_url is null then v_soundcloud := v_s.soundcloud_url;
  elsif v_s.soundcloud_url is not null and v_s.soundcloud_url <> v_t.soundcloud_url and v_choice = 'source' then v_soundcloud := v_s.soundcloud_url; end if;
  v_image := coalesce(v_t.image_url, v_s.image_url);

  -- Profiles that are dropped are recorded, never silently lost.
  v_dropped := coalesce(v_plan -> 'dropped', '{}'::jsonb);
  if v_s.spotify_id is not null and v_spotify_id is distinct from v_s.spotify_id then
    v_dropped := v_dropped || jsonb_build_object('spotify_id', v_s.spotify_id); v_lost_ids := v_lost_ids || v_s.spotify_id;
  end if;
  if v_t.spotify_id is not null and v_spotify_id is distinct from v_t.spotify_id then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_spotify_id', v_t.spotify_id); v_lost_ids := v_lost_ids || v_t.spotify_id;
  end if;
  if v_s.apple_music_artist_id is not null and v_apple_id is distinct from v_s.apple_music_artist_id then
    v_dropped := v_dropped || jsonb_build_object('apple_music_artist_id', v_s.apple_music_artist_id);
  end if;
  if v_t.apple_music_artist_id is not null and v_apple_id is distinct from v_t.apple_music_artist_id then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_apple_music_artist_id', v_t.apple_music_artist_id);
  end if;
  if v_s.soundcloud_url is not null and v_soundcloud is distinct from v_s.soundcloud_url then
    v_dropped := v_dropped || jsonb_build_object('soundcloud_url', v_s.soundcloud_url);
  end if;
  if v_t.soundcloud_url is not null and v_soundcloud is distinct from v_t.soundcloud_url then
    v_dropped := v_dropped || jsonb_build_object('kept_artist_soundcloud_url', v_t.soundcloud_url);
  end if;

  -- A secret achievement is tied to a Spotify profile: it must still belong to an artist after the merge.
  if cardinality(v_lost_ids) > 0 and exists (select 1 from public.secret_badge_definitions d where d.spotify_id = any (v_lost_ids)) then
    return jsonb_build_object('status', 'blocked', 'reason', 'secret_achievement', 'plan', v_plan);
  end if;

  -- 1. Lineups (every show, recycled ones included) and the saved lineup copy of each.
  select coalesce(array_agg(distinct l.show_id), '{}') into v_show_ids from public.show_lineup l where l.artist_id = p_source;
  update public.show_lineup l set artist_id = p_target where l.artist_id = p_source;
  get diagnostics v_entries = row_count;
  update public.shows s set lineup_revision = s.lineup_revision + 1,
    show_artists = (
      select coalesce(jsonb_agg(case when jsonb_typeof(e.value) = 'object' and e.value ->> 'artist_id' = p_source::text
                                     then e.value || jsonb_build_object('artist_id', p_target, 'spotify_id', coalesce(v_spotify_id, ''), 'spotify_url', coalesce(v_spotify_url, ''))
                                          || case when v_image is not null then jsonb_build_object('image_url', v_image) else '{}'::jsonb end
                                     else e.value end order by e.ord), '[]'::jsonb)
        from jsonb_array_elements(s.show_artists) with ordinality e(value, ord))
   where s.id = any (v_show_ids) and jsonb_typeof(s.show_artists) = 'array';

  -- 2. Releases and merchandise.
  update public.releases r set artist_id = p_target where r.artist_id = p_source;
  get diagnostics v_releases = row_count;
  update public.merch_items m set artist_id = p_target where m.artist_id = p_source;

  -- 3. Members' follows: one follow each, with the earlier date.
  for v_follow in select u.id, u.user_id, u.legacy_user_name, u.added_at from public.user_artists u where u.artist_id = p_source order by u.id loop
    if exists (select 1 from public.user_artists t where t.artist_id = p_target
                and ((v_follow.user_id is not null and t.user_id = v_follow.user_id)
                     or (v_follow.legacy_user_name is not null and t.legacy_user_name = v_follow.legacy_user_name))) then
      update public.user_artists t set added_at = least(t.added_at, v_follow.added_at)
       where t.artist_id = p_target
         and ((v_follow.user_id is not null and t.user_id = v_follow.user_id)
              or (v_follow.legacy_user_name is not null and t.legacy_user_name = v_follow.legacy_user_name));
      delete from public.user_artists u where u.id = v_follow.id;
      v_followers_merged := v_followers_merged + 1;
    else
      update public.user_artists u set artist_id = p_target where u.id = v_follow.id;
    end if;
  end loop;

  -- 3b. Bucket lists (WS-G, MIG-092): one entry per member, the earlier date, alerts on if either entry had them. Private rows are
  -- never read or reported here beyond this merge of the member's own two entries.
  update public.artist_bucket_list t set alerts = t.alerts or s.alerts, created_at = least(t.created_at, s.created_at)
    from public.artist_bucket_list s
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id;
  delete from public.artist_bucket_list s using public.artist_bucket_list t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id;
  update public.artist_bucket_list b set artist_id = p_target where b.artist_id = p_source;

  -- 4. Discord follows: a channel that follows both keeps the target's row, the later posted marker and every release type.
  for v_follow in select f.* from public.discord_artist_follows f where f.artist_id = p_source order by f.id loop
    select * into v_target_follow from public.discord_artist_follows t
     where t.artist_id = p_target and t.guild_id is not distinct from v_follow.guild_id and t.channel_id is not distinct from v_follow.channel_id;
    if found then
      update public.discord_artist_follows t set
        notify_types = (select coalesce(array_agg(distinct x), '{}') from unnest(coalesce(t.notify_types, '{}') || coalesce(v_follow.notify_types, '{}')) x),
        is_paused = coalesce(t.is_paused, false) and coalesce(v_follow.is_paused, false),
        latest_posted_release_date = case when v_follow.latest_posted_release_date is not null
                                           and (t.latest_posted_release_date is null or v_follow.latest_posted_release_date > t.latest_posted_release_date)
                                          then v_follow.latest_posted_release_date else t.latest_posted_release_date end,
        latest_posted_release_spotify_id = case when v_follow.latest_posted_release_date is not null
                                                 and (t.latest_posted_release_date is null or v_follow.latest_posted_release_date > t.latest_posted_release_date)
                                                then v_follow.latest_posted_release_spotify_id else t.latest_posted_release_spotify_id end
       where t.id = v_target_follow.id;
      delete from public.discord_artist_follows f where f.id = v_follow.id;
      v_discord_merged := v_discord_merged + 1;
    else
      update public.discord_artist_follows f set artist_id = p_target where f.id = v_follow.id;
    end if;
  end loop;

  -- 5. Old addresses of the source open the target.
  update public.entity_slugs es set entity_id = p_target where es.entity_type = 'artist' and es.entity_id = p_source;

  -- 6. The audit note (before the source disappears, so its name is recorded), then the source goes: nothing references it now.
  perform private.audit_artist_note(p_target, jsonb_build_object(
    'merged_artist', jsonb_build_object('to', v_s.artist_name || coalesce(' (' || v_s.disambiguation || ')', '')),
    'merged_entries', jsonb_build_object('to', v_entries),
    'merged_shows', jsonb_build_object('to', cardinality(v_show_ids)),
    'merged_releases', jsonb_build_object('to', v_releases))
    || case when v_dropped <> '{}'::jsonb then jsonb_build_object('merge_dropped', jsonb_build_object('to', v_dropped)) else '{}'::jsonb end);
  delete from public.artists a where a.id = p_source;

  -- 7. The kept artist takes the chosen profiles (the removed artist's unique values are free now), keeps tracking on if either had it.
  update public.artists a set
    spotify_id = v_spotify_id, spotify_url = v_spotify_url,
    apple_music_artist_id = v_apple_id, apple_music_url = v_apple_url,
    soundcloud_url = v_soundcloud, image_url = v_image,
    is_active = case when coalesce(a.is_active, false) or coalesce(v_s.is_active, false) then true else a.is_active end
   where a.id = p_target;

  return jsonb_build_object('status', 'merged', 'target', p_target, 'entries_moved', v_entries, 'shows_affected', cardinality(v_show_ids),
    'releases_moved', v_releases, 'followers_combined', v_followers_merged, 'discord_follows_combined', v_discord_merged,
    'dropped', v_dropped);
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
