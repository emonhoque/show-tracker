-- MIG-107 (V2.2): earlier bucket list listings are kept when an artist is listed again (FT-0140).
--
-- Why: an entry is one row per member and artist, and its completion is derived from the attendance after its date. Listing an artist
-- again after seeing them replaced that date, so the night that completed the first listing left the Seen list, and a bucket list goal
-- that had counted it could go down.
--
-- 1. public.artist_bucket_history              closed listings: the member, the artist, when they were listed and when that listing ended
--    because the member listed them again. The night that completed a listing is NOT stored: it is derived from confirmed attendance
--    inside the listing's own dates by the same rule as the open entry (lib/bucket-list.ts), so an attendance correction still counts.
--    Own rows only: a member reads and removes their own; there is no grant to write one. No administrator exception.
-- 2. public.relist_bucket_artist(p_artist_id)  closes the caller's entry and starts a new one, in one transaction. SECURITY DEFINER because
--    a member has no grant to set a listing date or to write a closed listing (either would let a client invent history); it acts only for
--    auth.uid(), checks membership, needs a started show the caller is Going to that lists the artist since the entry's date, and has an
--    empty search path. The alert choice stays as it is.
-- 3. Copies of their latest bodies plus the lines for the new table: public.admin_merge_artists (MIG-093), private.consolidation_plan,
--    private.consolidation_fingerprint, private.consolidate_accounts, public.delete_unused_artist, private.member_removal_plan (MIG-099).
--    Grants are kept by CREATE OR REPLACE.
--
-- No backfill: what was removed and listed again before this migration left no trace, and nothing is invented for it.
-- Compatibility: the previous application neither reads nor writes any of it and keeps working. Additive.
begin;

create table public.artist_bucket_history (
  id         uuid not null default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  artist_id  uuid not null references public.artists (id) on delete cascade,
  listed_at  timestamp with time zone not null,
  ended_at   timestamp with time zone not null,
  constraint artist_bucket_history_pkey primary key (id),
  constraint artist_bucket_history_order check (ended_at > listed_at)
);
create index artist_bucket_history_member on public.artist_bucket_history (user_id, artist_id);
create index artist_bucket_history_artist on public.artist_bucket_history (artist_id);
comment on table public.artist_bucket_history is
  'A member''s closed bucket list listings (MIG-107): the artist was listed at listed_at and listed again at ended_at. Own rows only. The night that completed one is derived from confirmed attendance between the two, never stored. Written only by public.relist_bucket_artist() and the artist merge.';

alter table public.artist_bucket_history enable row level security;
revoke all on table public.artist_bucket_history from public, anon, authenticated, service_role;
grant select, delete on table public.artist_bucket_history to authenticated;
create policy artist_bucket_history_select_own on public.artist_bucket_history
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy artist_bucket_history_delete_own on public.artist_bucket_history
  for delete to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

create function public.relist_bucket_artist(p_artist_id uuid) returns boolean
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_listed timestamptz;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have a bucket list.';
  end if;
  -- The lock makes two devices one decision: the second finds an entry that starts now and has no show of its own.
  select b.created_at into v_listed from public.artist_bucket_list b where b.user_id = v_user and b.artist_id = p_artist_id for update;
  if v_listed is null or v_listed >= now() or not exists (
    select 1 from public.show_lineup l
      join public.shows s on s.id = l.show_id and s.recycled_at is null and s.date_time >= v_listed and s.date_time <= now()
      join public.rsvps r on r.show_id = s.id and r.user_id = v_user and r.status = 'going'
     where l.artist_id = p_artist_id) then
    return false;
  end if;
  insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at) values (v_user, p_artist_id, v_listed, now());
  update public.artist_bucket_list b set created_at = now() where b.user_id = v_user and b.artist_id = p_artist_id;
  return true;
end;
$$;
comment on function public.relist_bucket_artist(uuid) is
  'Lists an artist the caller has seen again (MIG-107): closes their entry into artist_bucket_history and starts a new one now. False when there is no entry with a show since it was made. Acts only for auth.uid().';
revoke all on function public.relist_bucket_artist(uuid) from public, anon, authenticated, service_role;
grant execute on function public.relist_bucket_artist(uuid) to authenticated;

-- 3. The artist merge, account consolidation, artist deletion and the member removal preview ------------------------------------------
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
  -- Earlier listings (MIG-107) move as they are. Where the member listed either artist again after seeing them, the two entries are not
  -- one listing with the earlier date: the earlier one is closed at the later one's date, so neither the night it holds nor the wish to
  -- see them again is lost.
  insert into public.artist_bucket_history (user_id, artist_id, listed_at, ended_at)
  select t.user_id, p_target, least(t.created_at, s.created_at), greatest(t.created_at, s.created_at)
    from public.artist_bucket_list s
    join public.artist_bucket_list t on t.user_id = s.user_id and t.artist_id = p_target
   where s.artist_id = p_source and s.created_at <> t.created_at
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_list t set created_at = greatest(t.created_at, s.created_at)
    from public.artist_bucket_list s
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_list s set created_at = t.created_at
    from public.artist_bucket_list t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id and s.created_at < t.created_at
     and exists (select 1 from public.artist_bucket_history h where h.user_id = s.user_id and h.artist_id in (p_source, p_target));
  update public.artist_bucket_history h set artist_id = p_target where h.artist_id = p_source;
  update public.artist_bucket_list t set alerts = t.alerts or s.alerts, created_at = least(t.created_at, s.created_at)
    from public.artist_bucket_list s
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id;
  delete from public.artist_bucket_list s using public.artist_bucket_list t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id;
  update public.artist_bucket_list b set artist_id = p_target where b.artist_id = p_source;

  -- 3c. Goals (WS-J, MIG-093): a member's goal about the removed artist moves to the kept artist; when the member already has the same goal
  -- for the kept artist, the removed artist's copy is dropped. Private rows are never read or reported here beyond this repointing.
  delete from public.member_goals s using public.member_goals t
   where s.artist_id = p_source and t.artist_id = p_target and t.user_id = s.user_id and t.kind = s.kind
     and t.period_kind = s.period_kind and t.period_start is not distinct from s.period_start and t.period_end is not distinct from s.period_end;
  update public.member_goals g set artist_id = p_target where g.artist_id = p_source;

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

create or replace function private.consolidation_plan(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean) returns jsonb
language plpgsql stable set search_path = ''
as $$
declare
  a         public.profiles;
  b         public.profiles;
  v_blocked text;
  v_done    private.account_consolidations;
begin
  if p_canonical is null or p_secondary is null or p_canonical = p_secondary then
    return jsonb_build_object('status', 'same_account');
  end if;
  select * into v_done from private.account_consolidations c
   where c.canonical_user_id = p_canonical and c.secondary_sha256 = encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex');
  if found then
    return jsonb_build_object('status', 'already_consolidated', 'consolidation_id', v_done.id, 'counts', v_done.counts);
  end if;
  select * into a from public.profiles p where p.id = p_canonical;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'canonical'); end if;
  select * into b from public.profiles p where p.id = p_secondary;
  if not found then return jsonb_build_object('status', 'not_a_member', 'account', 'secondary'); end if;

  v_blocked := case
    when exists (select 1 from public.app_admins x where x.user_id = p_secondary) then 'secondary_is_administrator'
    when exists (select 1 from auth.users u where u.id in (p_canonical, p_secondary) and (u.email_confirmed_at is null or u.is_anonymous)) then 'email_not_verified'
    when exists (select 1 from auth.users u where u.id = p_canonical and u.banned_until > now()) then 'canonical_is_frozen'
    when not exists (select 1 from auth.users u where u.id = p_secondary and u.banned_until > now()) then 'secondary_not_frozen'
    -- A frozen account cannot sign in or refresh, but a token issued before stays valid until it expires (at most one hour).
    when exists (select 1 from auth.sessions s where s.user_id = p_secondary
                  and greatest(s.created_at, s.updated_at, s.refreshed_at at time zone 'UTC') > now() - interval '1 hour') then 'recent_session'
    when (p_adopt_photo and (a.avatar_url is not null or b.avatar_url is null)) or (p_adopt_bio and (a.bio is not null or b.bio is null)) then 'nothing_to_adopt'
  end;

  return jsonb_build_object(
    'status', 'ok',
    'blocked', v_blocked,
    'confirm_with', format('keep %s retire %s', lower(coalesce(a.username, btrim(a.display_name))), lower(coalesce(b.username, btrim(b.display_name)))),
    'choices', jsonb_build_object('adopt_photo', p_adopt_photo, 'adopt_bio', p_adopt_bio),
    'offer', jsonb_build_object('photo', a.avatar_url is null and b.avatar_url is not null, 'bio', a.bio is null and b.bio is not null),
    'rsvps', jsonb_build_object(
      'secondary', (select count(*) from public.rsvps x where x.user_id = p_secondary),
      'both_answered', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary),
      'secondary_wins', (select count(*) from public.rsvps x join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical
                          where x.user_id = p_secondary and coalesce(x.updated_at, '-infinity') > coalesce(y.updated_at, '-infinity'))),
    'tickets', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_status x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_status x join public.show_ticket_status y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'ticket_details', jsonb_build_object(
      'secondary', (select count(*) from public.show_ticket_private x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_ticket_private x join public.show_ticket_private y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'attendance_choices', jsonb_build_object(
      'secondary', (select count(*) from public.show_attendance_selections x where x.user_id = p_secondary),
      'both', (select count(*) from public.show_attendance_selections x join public.show_attendance_selections y on y.show_id = x.show_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'expenses', jsonb_build_object(
      'secondary', (select count(*) from public.show_costs x where x.user_id = p_secondary),
      'possible_duplicates', (select count(*) from public.show_costs x where x.user_id = p_secondary and exists (
          select 1 from public.show_costs y where y.user_id = p_canonical and y.show_id = x.show_id and y.category = x.category
             and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')))),
    'merchandise', jsonb_build_object(
      'secondary', (select count(*) from public.merch_items x where x.user_id = p_secondary),
      'images', (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_secondary)),
    'artists', jsonb_build_object(
      'secondary', (select count(*) from public.user_artists x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_artists x join public.user_artists y on y.artist_id = x.artist_id and y.user_id = p_canonical where x.user_id = p_secondary)),
    'achievements', jsonb_build_object(
      'secondary', (select count(*) from public.user_badges x where x.user_id = p_secondary),
      'both', (select count(*) from public.user_badges x join public.user_badges y on y.user_id = p_canonical and y.badge_key = x.badge_key
                 and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0) where x.user_id = p_secondary)),
    -- WS-Q (MIG-099): the member-owned tables added in V2.2, counts only. Nothing here is dropped without being named: a goal that is
    -- not kept (the same goal with another target, or beyond the 12-goal limit) stays in the consolidation archive.
    'goals', jsonb_build_object(
      'secondary', (select count(*) from public.member_goals x where x.user_id = p_secondary),
      'identical', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target),
      'same_period_other_target', (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target),
      'beyond_limit', greatest(
        (select count(*) from public.member_goals x where x.user_id = p_secondary and not exists (
            select 1 from public.member_goals y where y.user_id = p_canonical and y.kind = x.kind
               and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
               and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end))
        - greatest(12 - (select count(*) from public.member_goals y where y.user_id = p_canonical), 0), 0),
      -- One goal per kind, artist and period is the rule (member_goals_one_each). Said in words, so the preview explains the outcome.
      'explanation', concat_ws(' ',
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target <> x.target) > 0
          then 'A goal of the retired account has the same kind, artist and period as a goal of the kept account with another target. A member keeps one such goal, so the kept account''s target stands and the other goal is saved, with its target, in the archive.' end,
        case when (select count(*) from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
                      and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
                      and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
                     where x.user_id = p_secondary and y.target = x.target) > 0
          then 'Identical goals are kept once.' end)),
    'bucket_list', jsonb_build_object(
      'secondary', (select count(*) from public.artist_bucket_list x where x.user_id = p_secondary),
      'both', (select count(*) from public.artist_bucket_list x join public.artist_bucket_list y on y.user_id = p_canonical and y.artist_id = x.artist_id where x.user_id = p_secondary),
      'earlier', (select count(*) from public.artist_bucket_history x where x.user_id = p_secondary)),
    'explore_progress', jsonb_build_object(
      'secondary', (select count(*) from public.explore_progress x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key where x.user_id = p_secondary),
      'secondary_ahead', (select count(*) from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key
                           where x.user_id = p_secondary and x.revision > y.revision)),
    'explore_dismissal', jsonb_build_object(
      'secondary', (select count(*) from public.explore_home_dismissal x where x.user_id = p_secondary),
      'both', (select count(*) from public.explore_home_dismissal x join public.explore_home_dismissal y on y.user_id = p_canonical where x.user_id = p_secondary)),
    'arrivals', jsonb_build_object(
      'secondary', (select count(*) from public.companion_arrivals x where x.user_id = p_secondary),
      'both', (select count(*) from public.companion_arrivals x join public.companion_arrivals y on y.user_id = p_canonical and y.show_id = x.show_id where x.user_id = p_secondary)),
    'historical_identities', (select count(*) from public.legacy_identities x where x.user_id = p_secondary),
    'usernames_retired', (select count(*) from public.member_usernames x where x.user_id = p_secondary),
    -- What a later Remove member of the duplicate would anonymise, and approvals that only its address could claim.
    'secondary_invitations_used', (select count(*) from public.invitations i where i.used_by = p_secondary),
    'secondary_audit_events', (select count(*) from private.audit_events e where e.actor_id = p_secondary),
    'secondary_pending_approvals', (select count(*) from public.invitations i
        join public.invitation_legacy_identities l on l.invitation_id = i.id
        join public.legacy_identities li on li.id = l.legacy_identity_id and li.user_id is null
        join auth.users u on lower(u.email) = i.email and u.id = p_secondary
       where i.revoked_at is null),
    'state', private.consolidation_fingerprint(p_canonical) || private.consolidation_fingerprint(p_secondary));
end;
$$;

create or replace function private.consolidation_fingerprint(p_user uuid) returns text
language plpgsql stable set search_path = ''
as $$
begin
  return encode(sha256(convert_to(concat_ws('|',
    (select to_jsonb(p)::text from public.profiles p where p.id = p_user),
    (select to_jsonb(m)::text from public.member_preferences m where m.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.rsvps x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_ticket_status x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_ticket_private x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.show_attendance_selections x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id, x.entry_id) from public.show_attendance_entries x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.show_costs x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.merch_items x where x.user_id = p_user),
    (select string_agg(to_jsonb(i)::text, ',' order by i.id) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.user_artists x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.badge_key, x.scope_year) from public.user_badges x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.legacy_identities x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.username) from public.member_usernames x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.member_goals x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.artist_id) from public.artist_bucket_list x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.id) from public.artist_bucket_history x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.guide_key) from public.explore_progress x where x.user_id = p_user),
    (select to_jsonb(x)::text from public.explore_home_dismissal x where x.user_id = p_user),
    (select string_agg(to_jsonb(x)::text, ',' order by x.show_id) from public.companion_arrivals x where x.user_id = p_user),
    (select concat(lower(u.email), u.email_confirmed_at, u.banned_until) from auth.users u where u.id = p_user),
    (select 'administrator' from public.app_admins a where a.user_id = p_user)
  ), 'UTF8')), 'hex');
end;
$$;

create or replace function private.consolidate_accounts(
  p_canonical uuid, p_secondary uuid, p_administrator uuid, p_ownership_basis text, p_digest text, p_confirm text,
  p_adopt_photo boolean default false, p_adopt_bio boolean default false) returns jsonb
language plpgsql set search_path = ''
as $$
declare
  v_plan    jsonb;
  v_counts  jsonb;
  v_id      uuid;
  v_event   bigint;
  v_b_wins  uuid[];
  v_guests  jsonb;
  v_touched uuid[];
  v_before  jsonb;
  v_after   jsonb;
  v_dropped jsonb;
  b         public.profiles;
begin
  if p_administrator is null or p_administrator in (p_canonical, p_secondary)
     or not exists (select 1 from public.app_admins x where x.user_id = p_administrator) then
    raise exception using errcode = '42501', message = 'Name the administrator doing this. It cannot be either of the two accounts.';
  end if;
  if p_ownership_basis is null or p_ownership_basis not in ('signed_in_to_both', 'requested_from_both_addresses') then
    raise exception using errcode = '22023', message = 'State how common ownership was verified.', hint = 'ownership';
  end if;

  -- Locks, in the order every writer meets them: removals, claims, the award epoch, the accounts, then the rows.
  perform pg_advisory_xact_lock(hashtextextended('show_tracker.member_removal', 0));
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || least(p_canonical, p_secondary)::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('legacy_claim:' || greatest(p_canonical, p_secondary)::text, 0));
  perform 1 from private.badge_input_epoch e where e.singleton for update;
  perform 1 from auth.users u where u.id in (p_canonical, p_secondary) order by u.id for update;
  perform 1 from public.profiles p where p.id in (p_canonical, p_secondary) order by p.id for update;
  perform 1 from public.app_admins x for update;
  -- A change to an existing row takes no lock on the account, so the rows themselves are held too.
  perform 1 from public.member_preferences x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.rsvps x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.rsvp_guests x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_ticket_status x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_ticket_private x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_attendance_selections x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.show_costs x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.festival_costs x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.merch_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_artists x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.user_badges x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.legacy_identities x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_set_picks x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_checklist_items x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.attendance_reviews x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.member_goals x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.artist_bucket_list x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.artist_bucket_history x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.explore_progress x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.explore_home_dismissal x where x.user_id in (p_canonical, p_secondary) for update;
  perform 1 from public.companion_arrivals x where x.user_id in (p_canonical, p_secondary) for update;

  v_plan := private.consolidation_plan(p_canonical, p_secondary, p_adopt_photo, p_adopt_bio);
  -- Running it again changes nothing and returns what was done.
  if v_plan ->> 'status' = 'already_consolidated' then return v_plan; end if;
  -- A show in the recycling bin does not stop its rows moving: the insert guard honours this setting until the function ends.
  perform set_config('show_tracker.recycled_writes', 'consolidation', true);
  if v_plan ->> 'status' <> 'ok' then
    raise exception using errcode = 'P0002', message = 'These two accounts cannot be consolidated.', hint = v_plan ->> 'status';
  end if;
  if v_plan ->> 'blocked' is not null then
    raise exception using errcode = '23503', message = 'Consolidation is refused: ' || (v_plan ->> 'blocked') || '.', hint = v_plan ->> 'blocked';
  end if;
  if p_digest is distinct from encode(sha256(convert_to(v_plan::text, 'UTF8')), 'hex') then
    raise exception using errcode = 'PT409', message = 'Something changed after the preview. Preview again.', hint = 'stale';
  end if;
  if lower(btrim(coalesce(p_confirm, ''))) <> (v_plan ->> 'confirm_with') then
    raise exception using errcode = '22023', message = 'The confirmation does not match.', hint = 'confirmation';
  end if;

  v_counts := v_plan - array['status', 'blocked', 'confirm_with', 'state', 'offer'];
  insert into private.account_consolidations (canonical_user_id, secondary_sha256, performed_by, ownership_basis, counts)
  values (p_canonical, encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex'), p_administrator, p_ownership_basis, v_counts)
  returning id into v_id;

  -- Rows held by the two accounts before, per table: every one is afterwards on the kept account or in the archive.
  select jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id in (p_canonical, p_secondary)),
      'rsvp_guests', (select count(*) from public.rsvp_guests where user_id in (p_canonical, p_secondary)),
      'show_ticket_status', (select count(*) from public.show_ticket_status where user_id in (p_canonical, p_secondary)),
      'show_ticket_private', (select count(*) from public.show_ticket_private where user_id in (p_canonical, p_secondary)),
      'show_attendance_selections', (select count(*) from public.show_attendance_selections where user_id in (p_canonical, p_secondary)),
      'show_costs', (select count(*) from public.show_costs where user_id in (p_canonical, p_secondary)),
      'festival_costs', (select count(*) from public.festival_costs where user_id in (p_canonical, p_secondary)),
      'merch_items', (select count(*) from public.merch_items where user_id in (p_canonical, p_secondary)),
      'user_artists', (select count(*) from public.user_artists where user_id in (p_canonical, p_secondary)),
      'user_badges', (select count(*) from public.user_badges where user_id in (p_canonical, p_secondary)),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id in (p_canonical, p_secondary)),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id in (p_canonical, p_secondary)),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id in (p_canonical, p_secondary)),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id in (p_canonical, p_secondary)),
      'member_goals', (select count(*) from public.member_goals where user_id in (p_canonical, p_secondary)),
      'artist_bucket_list', (select count(*) from public.artist_bucket_list where user_id in (p_canonical, p_secondary)),
      'artist_bucket_history', (select count(*) from public.artist_bucket_history where user_id in (p_canonical, p_secondary)),
      'explore_progress', (select count(*) from public.explore_progress where user_id in (p_canonical, p_secondary)),
      'explore_home_dismissal', (select count(*) from public.explore_home_dismissal where user_id in (p_canonical, p_secondary)),
      'companion_arrivals', (select count(*) from public.companion_arrivals where user_id in (p_canonical, p_secondary)))
    into v_before;

  -- The shows where the duplicate has anything, and those where its answer wins (or it is the only one that answered).
  select coalesce(array_agg(distinct s), '{}') into v_touched from (
    select show_id as s from public.rsvps where user_id = p_secondary
    union all select show_id from public.show_ticket_status where user_id = p_secondary
    union all select show_id from public.show_ticket_private where user_id = p_secondary
    union all select show_id from public.show_attendance_selections where user_id = p_secondary) t;
  select coalesce(array_agg(x.show_id), '{}') into v_b_wins from public.rsvps x
    left join public.rsvps y on y.show_id = x.show_id and y.user_id = p_canonical
   where x.user_id = p_secondary and (y.id is null or coalesce(x.updated_at, '-infinity') > coalesce(y.updated_at, '-infinity'));

  -- Guest counts (FT-0315), decided now, while both accounts' answers are as they were. For each show the standing answer is the
  -- duplicate's where it wins (v_b_wins) and the kept account's otherwise; a count survives only on a Going answer, and is that
  -- answer's own count, else the other account's. Both accounts' counts are taken off before the answers move (the trigger
  -- on rsvps would otherwise clear them, unrecorded); the chosen ones are put back on the kept account after the answers have moved.
  select coalesce(jsonb_agg(jsonb_build_object('show_id', k.show_id, 'user_id', k.user_id, 'guests', k.guests, 'updated_at', k.updated_at)
                            order by k.show_id), '[]'::jsonb)
    into v_guests
    from (
      select distinct on (g.show_id) g.show_id, g.user_id, g.guests, g.updated_at
        from public.rsvp_guests g
        join public.rsvps r on r.show_id = g.show_id and r.status = 'going'
         and r.user_id = case when g.show_id = any (v_b_wins) then p_secondary else p_canonical end
       where g.user_id in (p_canonical, p_secondary)
       order by g.show_id, (g.user_id = case when g.show_id = any (v_b_wins) then p_secondary else p_canonical end) desc) k;
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvp_guests', case when c.show_id is not null then 'moved' else 'superseded' end,
         case when c.show_id is not null then jsonb_build_object('show_id', g.show_id, 'guests', g.guests) else to_jsonb(g) end
    from public.rsvp_guests g
    left join jsonb_to_recordset(v_guests) as c(show_id uuid, user_id uuid) on c.show_id = g.show_id and c.user_id = g.user_id
   where g.user_id in (p_canonical, p_secondary) and not (c.show_id is not null and g.user_id = p_canonical);
  delete from public.rsvp_guests g where g.user_id in (p_canonical, p_secondary);

  -- Ticket details first: which side "secured" is decided by the statuses as they are now. A secured side wins; otherwise the
  -- more recently changed details, the kept account's on a tie.
  with clash as (
    select x.show_id,
           case when coalesce(sb.status, '') = 'secured' and coalesce(sa.status, '') <> 'secured' then true
                when coalesce(sa.status, '') = 'secured' and coalesce(sb.status, '') <> 'secured' then false
                else x.updated_at > y.updated_at end as b_wins
      from public.show_ticket_private x
      join public.show_ticket_private y on y.show_id = x.show_id and y.user_id = p_canonical
      left join public.show_ticket_status sa on sa.show_id = x.show_id and sa.user_id = p_canonical
      left join public.show_ticket_status sb on sb.show_id = x.show_id and sb.user_id = p_secondary
     where x.user_id = p_secondary
  ), gone as (
    delete from public.show_ticket_private t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_private', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.show_ticket_private set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_private', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Ticket status: secured beats not yet; equal values keep the kept account's row.
  with clash as (
    select x.show_id, (x.status = 'secured' and y.status <> 'secured') as b_wins
      from public.show_ticket_status x join public.show_ticket_status y on y.show_id = x.show_id and y.user_id = p_canonical
     where x.user_id = p_secondary
  ), gone as (
    delete from public.show_ticket_status t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.show_ticket_status set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Attendance choices follow the winning answer. A choice made on only one side is kept whichever answer won.
  with gone as (
    select x.user_id, x.show_id from public.show_attendance_selections x
     where x.user_id in (p_canonical, p_secondary)
       and x.user_id = case when x.show_id = any (v_b_wins) then p_canonical else p_secondary end
       and exists (select 1 from public.show_attendance_selections o where o.show_id = x.show_id
                    and o.user_id = case when x.user_id = p_canonical then p_secondary else p_canonical end)
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_attendance_selections', 'superseded', to_jsonb(x) || jsonb_build_object('entries',
           coalesce((select jsonb_agg(e.entry_id order by e.entry_id) from public.show_attendance_entries e where e.user_id = x.user_id and e.show_id = x.show_id), '[]'::jsonb))
    from gone g join public.show_attendance_selections x on x.user_id = g.user_id and x.show_id = g.show_id;
  delete from public.show_attendance_selections x
   using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'show_attendance_selections' and k.reason = 'superseded'
     and x.user_id = (k.row_data ->> 'user_id')::uuid and x.show_id = (k.row_data ->> 'show_id')::uuid;
  -- Entries point at their selection, so the selection is created for the kept account before they are.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_attendance_selections', 'moved', jsonb_build_object('show_id', x.show_id) from public.show_attendance_selections x where x.user_id = p_secondary;
  insert into public.show_attendance_selections (user_id, show_id, reviewed_revision, updated_at)
  select p_canonical, x.show_id, x.reviewed_revision, x.updated_at from public.show_attendance_selections x where x.user_id = p_secondary;
  insert into public.show_attendance_entries (user_id, show_id, entry_id)
  select p_canonical, e.show_id, e.entry_id from public.show_attendance_entries e where e.user_id = p_secondary;
  delete from public.show_attendance_selections where user_id = p_secondary;

  -- Answers. The loser of a show both answered is archived; a historical one stays as history under its name, a native one goes.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvps', 'superseded', to_jsonb(x) from public.rsvps x
   where x.user_id in (p_canonical, p_secondary)
     and x.user_id = case when x.show_id = any (v_b_wins) then p_canonical else p_secondary end
     and exists (select 1 from public.rsvps o where o.show_id = x.show_id and o.user_id = case when x.user_id = p_canonical then p_secondary else p_canonical end);
  update public.rsvps r set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'rsvps' and k.reason = 'superseded' and r.id = (k.row_data ->> 'id')::uuid and r.name is not null;
  delete from public.rsvps r using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'rsvps' and k.reason = 'superseded' and r.id = (k.row_data ->> 'id')::uuid and r.name is null;
  with moved as (update public.rsvps set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'rsvps', 'moved', jsonb_build_object('id', m.id) from moved m;
  -- The chosen guest counts go back on the kept account's one answer for each show (a Going one, by the choice above).
  insert into public.rsvp_guests (show_id, user_id, guests, updated_at)
  select c.show_id, p_canonical, c.guests, c.updated_at
    from jsonb_to_recordset(v_guests) as c(show_id uuid, guests smallint, updated_at timestamptz);

  -- Not going and a ticket status cannot both stand (the same rule as answering Not going in the app).
  with gone as (
    delete from public.show_ticket_status t using public.rsvps r
     where t.user_id = p_canonical and t.show_id = any (v_touched) and r.user_id = p_canonical and r.show_id = t.show_id and r.status = 'not_going'
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_ticket_status', 'superseded', to_jsonb(g) from gone g;
  update public.show_ticket_private t set question_state = 'reopened', updated_at = now() from public.rsvps r
   where t.user_id = p_canonical and t.show_id = any (v_touched) and t.question_state <> 'reopened'
     and r.user_id = p_canonical and r.show_id = t.show_id and r.status = 'not_going';

  -- Expenses and merchandise are all kept. Likely double entries are noted for the member, never removed.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_costs', 'possible_duplicate', jsonb_build_object('moved_id', x.id, 'kept_id', y.id)
    from public.show_costs x join public.show_costs y on y.user_id = p_canonical and y.show_id = x.show_id and y.category = x.category
      and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')
   where x.user_id = p_secondary;
  with moved as (update public.show_costs set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'show_costs', 'moved', jsonb_build_object('id', m.id) from moved m;
  -- Festival-wide expenses (MIG-089, FT-0097) follow the same rule: all kept, likely double entries noted and never removed.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'festival_costs', 'possible_duplicate', jsonb_build_object('moved_id', x.id, 'kept_id', y.id)
    from public.festival_costs x join public.festival_costs y on y.user_id = p_canonical and y.series_id = x.series_id and y.category = x.category
      and y.amount_minor = x.amount_minor and y.currency = x.currency and coalesce(btrim(y.note), '') = coalesce(btrim(x.note), '')
   where x.user_id = p_secondary;
  with moved as (update public.festival_costs set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'festival_costs', 'moved', jsonb_build_object('id', m.id) from moved m;
  with moved as (update public.merch_items set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'merch_items', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Followed artists: the earlier follow stands.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_artists', 'superseded', to_jsonb(case when coalesce(x.added_at, 'infinity') < coalesce(y.added_at, 'infinity') then y else x end)
    from public.user_artists x join public.user_artists y on y.user_id = p_canonical and y.artist_id = x.artist_id
   where x.user_id = p_secondary;
  update public.user_artists t set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_artists' and k.reason = 'superseded' and t.id = (k.row_data ->> 'id')::uuid and t.legacy_user_name is not null;
  delete from public.user_artists t using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_artists' and k.reason = 'superseded' and t.id = (k.row_data ->> 'id')::uuid and t.legacy_user_name is null;
  with moved as (update public.user_artists set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_artists', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Awards: the earlier one stands; one the account earned once is never taken away here. Counting awards that rested on the
  -- duplicate are judged by the existing reconciliation, which runs again because its markers are cleared below.
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_badges', 'superseded', to_jsonb(case when x.unlocked_at < y.unlocked_at then y else x end)
    from public.user_badges x join public.user_badges y on y.user_id = p_canonical and y.badge_key = x.badge_key
      and coalesce(y.scope_year, 0) = coalesce(x.scope_year, 0)
   where x.user_id = p_secondary;
  update public.user_badges t set user_id = null from private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_badges' and k.reason = 'superseded' and t.legacy_user_name is not null
     and t.user_id = (k.row_data ->> 'user_id')::uuid and t.badge_key = k.row_data ->> 'badge_key'
     and coalesce(t.scope_year, 0) = coalesce((k.row_data ->> 'scope_year')::int, 0);
  delete from public.user_badges t using private.consolidation_archive k
   where k.consolidation_id = v_id and k.source = 'user_badges' and k.reason = 'superseded' and t.legacy_user_name is null
     and t.user_id = (k.row_data ->> 'user_id')::uuid and t.badge_key = k.row_data ->> 'badge_key'
     and coalesce(t.scope_year, 0) = coalesce((k.row_data ->> 'scope_year')::int, 0);
  with moved as (update public.user_badges set user_id = p_canonical where user_id = p_secondary returning badge_key, scope_year)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'user_badges', 'moved', jsonb_build_object('badge_key', m.badge_key, 'scope_year', m.scope_year) from moved m;

  with moved as (update public.legacy_identities set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'legacy_identities', 'moved', jsonb_build_object('id', m.id) from moved m;
  delete from private.legacy_reconciliations where user_id in (p_canonical, p_secondary);
  insert into private.history_releases (user_id, legacy_identity_id, released_by, released_at)
  select p_canonical, r.legacy_identity_id, r.released_by, r.released_at from private.history_releases r
   where r.user_id = p_secondary
     and not exists (select 1 from public.legacy_identities li where li.id = r.legacy_identity_id and li.user_id = p_canonical)
  on conflict (user_id, legacy_identity_id) do nothing;
  delete from private.history_releases where user_id = p_secondary;

  -- Event Companion (MIG-067, DR-404). Planned sets and checklists are all kept. A set both accounts planned stays once. A
  -- built-in checklist item both hold, or an own reminder with the same words (ignoring case) for the same show, stays once
  -- as the kept account's row (its earliest, on a tie the lowest id), ticked if either was ticked. Every other row moves,
  -- even past the 20-reminder limit, which applies to adding reminders, not to moving them. Planned sets are never
  -- attendance (DEC-117), so nothing here touches statistics.
  with gone as (
    delete from public.companion_set_picks x using public.companion_set_picks y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.item_id = x.item_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_set_picks', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_set_picks set user_id = p_canonical where user_id = p_secondary returning item_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_set_picks', 'moved', jsonb_build_object('item_id', m.item_id) from moved m;

  with clash as (
    select distinct on (x.id) x.id as b_id, x.done as b_done, y.id as a_id
      from public.companion_checklist_items x
      join public.companion_checklist_items y on y.user_id = p_canonical and y.show_id = x.show_id
       and (case when x.builtin is not null then y.builtin = x.builtin
                 else y.builtin is null and lower(y.label) = lower(x.label) end)
     where x.user_id = p_secondary
     order by x.id, y.created_at, y.id
  ), ticked as (
    update public.companion_checklist_items t set done = true
     where not t.done and t.id in (select c.a_id from clash c where c.b_done)
    returning t.id
  ), gone as (
    delete from public.companion_checklist_items t using clash c where t.id = c.b_id
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_checklist_items', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_checklist_items set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_checklist_items', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Post-show review (FT-0074, MIG-076). A review answer only stops a prompt: it is not attendance and changes none (DEC-117), so
  -- nothing here touches the answers, the selections or statistics. Both accounts are one person, so what either answered stands:
  -- a show reviewed on one side only is moved to the kept account, and where both answered the stronger answer stays (confirmed
  -- over dismissed; the kept account's on a tie). The kept account is therefore never asked again about a show either account
  -- already answered, and never twice about one show. A not yet visible review notification of the duplicate is withdrawn below
  -- with its other waiting notifications; the notification job withdraws the kept account's own once a review row exists.
  with clash as (
    select x.show_id, (x.status = 'confirmed' and y.status = 'dismissed') as b_wins
      from public.attendance_reviews x join public.attendance_reviews y on y.show_id = x.show_id and y.user_id = p_canonical
     where x.user_id = p_secondary
  ), gone as (
    delete from public.attendance_reviews t using clash c
     where t.show_id = c.show_id and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'attendance_reviews', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.attendance_reviews set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'attendance_reviews', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- V2.2 member data (WS-Q, MIG-099, Q-03, Q-11, Q-15). Nothing is dropped without a record: every row either moves to the kept account or is
  -- archived here as superseded, and the reconciliation below counts both.
  -- Goals (FT-0201): the kept account's goal stands where both hold the same kind, artist and period (the unique index allows one);
  -- one the duplicate has with the same target is identical and its celebration, if the kept account's was not yet shown, carries
  -- over so the member is not congratulated twice. Every other goal moves, oldest first, up to the 12-goal limit; any beyond it is
  -- archived (reason over_limit) and named in the preview. Progress is derived, so nothing is stored for it.
  with same as (
    select x.id as b_id, y.id as a_id, (y.target = x.target) as identical, x.celebrated_at as b_celebrated
      from public.member_goals x join public.member_goals y on y.user_id = p_canonical and y.kind = x.kind
       and y.artist_id is not distinct from x.artist_id and y.period_kind = x.period_kind
       and y.period_start is not distinct from x.period_start and y.period_end is not distinct from x.period_end
     where x.user_id = p_secondary
  ), carried as (
    update public.member_goals t set celebrated_at = s.b_celebrated from same s
     where t.id = s.a_id and s.identical and t.celebrated_at is null and s.b_celebrated is not null
    returning t.id
  ), gone as (
    delete from public.member_goals t using same s where t.id = s.b_id
    returning t.*, s.identical as identical_to_kept
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'superseded', to_jsonb(g) || jsonb_build_object('detail', case when g.identical_to_kept then 'identical' else 'same_period_other_target' end) from gone g;
  with ranked as (
    select g.id, row_number() over (order by g.created_at, g.id) as rn from public.member_goals g where g.user_id = p_secondary
  ), gone as (
    delete from public.member_goals t using ranked r
     where t.id = r.id and r.rn > greatest(12 - (select count(*) from public.member_goals k where k.user_id = p_canonical), 0)
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'superseded', to_jsonb(g) || jsonb_build_object('detail', 'over_limit') from gone g;
  with moved as (update public.member_goals set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'member_goals', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Bucket list (FT-0140): private. Where both accounts list an artist, the kept account's entry stands as it is (its listing date and
  -- its alert choice), so the member's existing intention is not changed; the duplicate's entry is archived. Every other entry moves with its date.
  with gone as (
    delete from public.artist_bucket_list x using public.artist_bucket_list y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.artist_id = x.artist_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_list', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.artist_bucket_list set user_id = p_canonical where user_id = p_secondary returning artist_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_list', 'moved', jsonb_build_object('artist_id', m.artist_id) from moved m;
  -- Earlier listings (MIG-107): every one moves with its dates. Both accounts may have listed the same artist at the same time; the
  -- reader lets a night complete one listing only, so nothing is counted twice.
  with moved as (update public.artist_bucket_history set user_id = p_canonical where user_id = p_secondary returning id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'artist_bucket_history', 'moved', jsonb_build_object('id', m.id) from moved m;

  -- Explore progress (FT-0329): a guide opened on either account stays opened, at the higher revision. The Expert achievement is an
  -- ordinary award and is handled with the other awards above (never taken away; the next guide visit awards it if the union completes it).
  -- A row's account cannot be changed by an update (its guard keeps the owner), so rows move by being written to the kept account and
  -- removed from the duplicate. Where both hold a guide, the higher revision's row stands (the kept account's on a tie) and the other is archived.
  with clash as (
    select x.guide_key, (x.revision > y.revision) as b_wins
      from public.explore_progress x join public.explore_progress y on y.user_id = p_canonical and y.guide_key = x.guide_key
     where x.user_id = p_secondary
  ), gone as (
    delete from public.explore_progress t using clash c
     where t.guide_key = c.guide_key and t.user_id = case when c.b_wins then p_canonical else p_secondary end
    returning t.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_progress', 'superseded', to_jsonb(g) from gone g;
  with taken as (delete from public.explore_progress t where t.user_id = p_secondary returning t.*),
  moved as (
    insert into public.explore_progress (user_id, guide_key, revision, explored_at)
    select p_canonical, k.guide_key, k.revision, k.explored_at from taken k returning guide_key
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_progress', 'moved', jsonb_build_object('guide_key', m.guide_key) from moved m;

  -- The closed Home Explore entry stays closed if either account closed it.
  with gone as (
    delete from public.explore_home_dismissal x using public.explore_home_dismissal y where x.user_id = p_secondary and y.user_id = p_canonical
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_home_dismissal', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.explore_home_dismissal set user_id = p_canonical where user_id = p_secondary returning user_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'explore_home_dismissal', 'moved', jsonb_build_object('user_id', m.user_id) from moved m;

  -- "I'm Here" check-ins (FT-0320): a show both accounts checked in to keeps the kept account's; the others move. Not attendance (DEC-117).
  with gone as (
    delete from public.companion_arrivals x using public.companion_arrivals y
     where x.user_id = p_secondary and y.user_id = p_canonical and y.show_id = x.show_id
    returning x.*
  )
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_arrivals', 'superseded', to_jsonb(g) from gone g;
  with moved as (update public.companion_arrivals set user_id = p_canonical where user_id = p_secondary returning show_id)
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data)
  select v_id, 'companion_arrivals', 'moved', jsonb_build_object('show_id', m.show_id) from moved m;

  -- Preferences are the kept account's, with three exceptions: the marks that stop old news being shown again carry over
  -- (the introduction, and the account checklist a member hid, FT-0018), and a name-sharing opt-out on either account stays (FT-0305).
  insert into public.member_preferences (user_id) values (p_canonical) on conflict (user_id) do nothing;
  update public.member_preferences t set badges_acknowledged_through = greatest(t.badges_acknowledged_through, o.badges_acknowledged_through),
         introduction_claimed_at = coalesce(t.introduction_claimed_at, o.introduction_claimed_at),
         account_checklist_dismissed_at = coalesce(t.account_checklist_dismissed_at, o.account_checklist_dismissed_at),
         share_attendance_names = t.share_attendance_names and o.share_attendance_names
    from public.member_preferences o where t.user_id = p_canonical and o.user_id = p_secondary;
  insert into public.member_attendance_state as s (user_id, version) values (p_canonical, 1)
  on conflict (user_id) do update set version = s.version + 1;

  -- Profile: the kept account's. The duplicate's username is retired for good.
  select * into b from public.profiles where id = p_secondary;
  insert into private.consolidation_archive (consolidation_id, source, reason, row_data) values (v_id, 'profiles', 'superseded', to_jsonb(b));
  if p_adopt_photo then
    update public.profiles set avatar_url = b.avatar_url where id = p_canonical;
    -- Removing the duplicate later deletes its stored photo: it must no longer name the one now in use.
    update public.profiles set avatar_url = null where id = p_secondary;
  end if;
  if p_adopt_bio then
    update public.profiles set bio = b.bio where id = p_canonical;
  end if;
  -- Pronouns (V2.1 Task 8): the kept account's own are never replaced and two values are never combined; a value only the duplicate
  -- has moves across, whole, with no choice to make (the duplicate's profile row is archived above either way).
  update public.profiles set pronouns = b.pronouns where id = p_canonical and pronouns is null and b.pronouns is not null;
  update public.profiles set username = null where id = p_secondary and username is not null;
  update public.member_usernames set user_id = null, retired_at = now() where user_id = p_secondary;

  -- Calendar feed (FT-0053): the retired duplicate's subscription link is revoked for good. The duplicate is frozen, which already
  -- ends its feed, but a link must not come back to life if the account is ever thawed. Only a digest is stored: nothing to archive.
  delete from private.calendar_feed_credentials where user_id = p_secondary;

  -- Notifications (FT-0226, FT-0227): the retired duplicate's devices and choices go, and anything still waiting for it is
  -- withdrawn. Devices and pending notifications are never moved to the kept account: a device registered by the duplicate may
  -- be someone else's, and what was waiting was written for that account. The kept account's choices stand. The duplicate's
  -- history of notifications it already received stays with it, unread by anyone, and is not merged.
  delete from public.push_subscriptions where user_id = p_secondary;
  delete from public.notification_preferences where user_id = p_secondary;
  delete from public.notification_settings where user_id = p_secondary;
  update public.notifications set cancelled_at = now()
   where user_id = p_secondary and cancelled_at is null and visible_at > now();
  update public.notification_deliveries set status = 'cancelled', leased_until = null
   where user_id = p_secondary and status in ('pending', 'sending');

  -- Reconciliation. Anything that does not add up undoes the whole consolidation.
  select coalesce(jsonb_object_agg(source, n), '{}') into v_dropped from (
    select source, count(*) as n from private.consolidation_archive k
     where k.consolidation_id = v_id and k.reason = 'superseded' and k.source <> 'profiles' group by source) d;
  select jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id = p_canonical),
      'rsvp_guests', (select count(*) from public.rsvp_guests where user_id = p_canonical),
      'show_ticket_status', (select count(*) from public.show_ticket_status where user_id = p_canonical),
      'show_ticket_private', (select count(*) from public.show_ticket_private where user_id = p_canonical),
      'show_attendance_selections', (select count(*) from public.show_attendance_selections where user_id = p_canonical),
      'show_costs', (select count(*) from public.show_costs where user_id = p_canonical),
      'festival_costs', (select count(*) from public.festival_costs where user_id = p_canonical),
      'merch_items', (select count(*) from public.merch_items where user_id = p_canonical),
      'user_artists', (select count(*) from public.user_artists where user_id = p_canonical),
      'user_badges', (select count(*) from public.user_badges where user_id = p_canonical),
      'legacy_identities', (select count(*) from public.legacy_identities where user_id = p_canonical),
      'companion_set_picks', (select count(*) from public.companion_set_picks where user_id = p_canonical),
      'companion_checklist_items', (select count(*) from public.companion_checklist_items where user_id = p_canonical),
      'attendance_reviews', (select count(*) from public.attendance_reviews where user_id = p_canonical),
      'member_goals', (select count(*) from public.member_goals where user_id = p_canonical),
      'artist_bucket_list', (select count(*) from public.artist_bucket_list where user_id = p_canonical),
      'artist_bucket_history', (select count(*) from public.artist_bucket_history where user_id = p_canonical),
      'explore_progress', (select count(*) from public.explore_progress where user_id = p_canonical),
      'explore_home_dismissal', (select count(*) from public.explore_home_dismissal where user_id = p_canonical),
      'companion_arrivals', (select count(*) from public.companion_arrivals where user_id = p_canonical))
    into v_after;
  if exists (select 1 from jsonb_each_text(v_before) t
              where t.value::bigint <> (v_after ->> t.key)::bigint + coalesce((v_dropped ->> t.key)::bigint, 0))
     or exists (select 1 from public.rsvps where user_id = p_secondary)
     or exists (select 1 from public.rsvp_guests where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_status where user_id = p_secondary)
     or exists (select 1 from public.show_ticket_private where user_id = p_secondary)
     or exists (select 1 from public.show_attendance_selections where user_id = p_secondary)
     or exists (select 1 from public.show_costs where user_id = p_secondary)
     or exists (select 1 from public.festival_costs where user_id = p_secondary)
     or exists (select 1 from public.merch_items where user_id = p_secondary)
     or exists (select 1 from public.user_artists where user_id = p_secondary)
     or exists (select 1 from public.user_badges where user_id = p_secondary)
     or exists (select 1 from public.legacy_identities where user_id = p_secondary)
     or exists (select 1 from public.companion_set_picks where user_id = p_secondary)
     or exists (select 1 from public.companion_checklist_items where user_id = p_secondary)
     or exists (select 1 from public.attendance_reviews where user_id = p_secondary)
     or exists (select 1 from public.member_goals where user_id = p_secondary)
     or exists (select 1 from public.artist_bucket_list where user_id = p_secondary)
     or exists (select 1 from public.artist_bucket_history where user_id = p_secondary)
     or exists (select 1 from public.explore_progress where user_id = p_secondary)
     or exists (select 1 from public.explore_home_dismissal where user_id = p_secondary)
     or exists (select 1 from public.companion_arrivals where user_id = p_secondary)
     or exists (select 1 from public.member_usernames where user_id = p_secondary) then
    raise exception using errcode = 'PT409', hint = 'reconciliation',
      message = 'The rows do not add up after consolidating. Nothing was changed.';
  end if;

  -- A distinct event. Earlier events and their actors are left exactly as they were.
  insert into private.audit_events (actor_kind, actor_id, actor_name, actor_username, actor_is_admin)
  select 'member', p.id, p.display_name, p.username, true from public.profiles p where p.id = p_administrator
  returning id into v_event;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  values (v_event, 'account_consolidation', v_id, 'Duplicate account', null, 'updated', jsonb_build_object(
    'basis', jsonb_build_object('to', p_ownership_basis),
    'accounts', jsonb_build_object('from', encode(sha256(convert_to(p_secondary::text, 'UTF8')), 'hex'),
                                   'to', encode(sha256(convert_to(p_canonical::text, 'UTF8')), 'hex'))));

  perform set_config('show_tracker.recycled_writes', '', true);
  return jsonb_build_object('status', 'consolidated', 'consolidation_id', v_id, 'counts', v_counts,
    'superseded_rows', v_dropped);
end;
$$;

create or replace function public.delete_unused_artist(p_artist_id uuid)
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
  if v_spotify is not null and exists (select 1 from public.secret_badge_definitions s where s.spotify_id = v_spotify) then
    raise exception using errcode = '23503', message = 'A badge definition references this artist.';
  end if;
  -- Private member lists (WS-Q, MIG-099, Q-04): the rows cascade with the artist, so a delete would silently remove them. The message is
  -- the same for both and says nothing about whose entry it is.
  if exists (select 1 from public.artist_bucket_list b where b.artist_id = p_artist_id)
     or exists (select 1 from public.artist_bucket_history h where h.artist_id = p_artist_id)
     or exists (select 1 from public.member_goals g where g.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Members keep this artist in private lists. Merge it into another artist instead.';
  end if;
  delete from public.artists a where a.id = p_artist_id;
end;
$$;

create or replace function private.member_removal_plan(p_user uuid)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  v_name text;
  v_username text;
  v_avatar text;
  v_has_profile boolean := false;
begin
  if p_user is null or not exists (select 1 from auth.users u where u.id = p_user and not u.is_anonymous) then
    return jsonb_build_object('status', 'not_found');
  end if;
  select true, p.display_name, p.username, p.avatar_url into v_has_profile, v_name, v_username, v_avatar
    from public.profiles p where p.id = p_user;
  if not coalesce(v_has_profile, false) then
    return jsonb_build_object('status', 'not_a_member');
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'is_admin', exists (select 1 from public.app_admins a where a.user_id = p_user),
    'confirm_with', lower(coalesce(v_username, btrim(v_name))),
    'has_username', v_username is not null,
    'delete', jsonb_build_object(
      'show_costs',     (select count(*) from public.show_costs   where user_id = p_user),
      'show_costs_claimed', (select count(*) from public.show_costs where user_id = p_user and legacy_user_name is not null),
      'festival_costs', (select count(*) from public.festival_costs where user_id = p_user),
      'merch_items',    (select count(*) from public.merch_items  where user_id = p_user),
      'merch_claimed',  (select count(*) from public.merch_items  where user_id = p_user and legacy_user_name is not null),
      'merch_images',   (select count(*) from public.merch_item_images i join public.merch_items m on m.id = i.merch_item_id where m.user_id = p_user),
      'user_badges',    (select count(*) from public.user_badges  where user_id = p_user),
      'user_artists',   (select count(*) from public.user_artists where user_id = p_user),
      'rsvps',          (select count(*) from public.rsvps        where user_id = p_user and name is null),
      'ticket_status',  (select count(*) from public.show_ticket_status  where user_id = p_user),
      'ticket_private', (select count(*) from public.show_ticket_private where user_id = p_user),
      'attendance_selections', (select count(*) from public.show_attendance_selections where user_id = p_user),
      'profile_photo',  case when v_avatar is null then 0 else 1 end),
    'detach', jsonb_build_object(
      'rsvps', (select count(*) from public.rsvps where user_id = p_user and name is not null)),
    'shared_shows', (
      select count(distinct r.show_id) from public.rsvps r
       where r.user_id = p_user and r.name is null and r.status = 'going'
         and exists (select 1 from public.rsvps o where o.show_id = r.show_id and o.status = 'going' and o.id <> r.id)),
    'release_legacy_identities', (select count(*) from public.legacy_identities where user_id = p_user),
    'retire_usernames', (select count(*) from public.member_usernames where user_id = p_user),
    'anonymise_invitations', (select count(*) from public.invitations where used_by = p_user),
    'anonymise_audit_events', (select count(*) from private.audit_events where actor_id = p_user)
                            + (select count(*) from private.registration_policy_audit where changed_by = p_user),
    -- Counts only (WS-Q). These rows go with the account through the foreign keys that cascade from it; the removal does not delete them
    -- itself, so the plan states them for the administrator and the removal does not compare them.
    'also_removed', jsonb_build_object(
      'goals',               (select count(*) from public.member_goals where user_id = p_user),
      'bucket_list',         (select count(*) from public.artist_bucket_list where user_id = p_user)
                           + (select count(*) from public.artist_bucket_history where user_id = p_user),
      'explore_progress',    (select count(*) from public.explore_progress where user_id = p_user),
      'companion_items',     (select count(*) from public.companion_checklist_items where user_id = p_user)
                           + (select count(*) from public.companion_set_picks where user_id = p_user)
                           + (select count(*) from public.companion_arrivals where user_id = p_user),
      'festival_costs',      (select count(*) from public.festival_costs where user_id = p_user),
      'attendance_reviews',  (select count(*) from public.attendance_reviews where user_id = p_user),
      'notifications',       (select count(*) from public.notifications where user_id = p_user),
      'push_devices',        (select count(*) from public.push_subscriptions where user_id = p_user),
      'calendar_feed',       (select count(*) from private.calendar_feed_credentials where user_id = p_user))
  );
end;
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
