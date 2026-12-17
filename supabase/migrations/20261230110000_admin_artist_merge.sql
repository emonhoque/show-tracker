-- Show Tracker V2 · V2.1 Task 7 · FT-0138 · Manual artist consolidation (DEC-568, DEC-572)
--
-- Before: two artist records of one act could not be combined. Duplicates (an artist created by hand and the same act linked to
-- Spotify; a spelling variant) stayed separate for ever, splitting the act's lineups, followers, releases and statistics. An
-- administrator could only delete an artist that no lineup used (public.delete_unused_artist).
-- After: an administrator merges one artist (the source) into another (the target, which stays), by hand, after a dependency
-- preview. NOTHING IS MERGED AUTOMATICALLY OR BY SIMILARITY: the two artists are always chosen by a person, and the database
-- never suggests, schedules or runs a merge.
--
-- What the merge does, in one transaction (all or nothing; a failure anywhere changes nothing):
--   lineups            every lineup entry of the source (live and recycled shows alike) becomes an entry of the target. Each entry
--                      keeps its id, slot, billed name and billing, so attendance selections and entries, which point at entry ids,
--                      are preserved untouched. The saved lineup copy on each affected show follows, and its lineup revision rises
--                      by one, so an open editor is told to reload.
--   releases           every stored release of the source is credited to the target.
--   followers          each member's follow ("my artists") moves to the target; a member who followed both keeps one, with the
--                      earlier follow date.
--   Discord follows    a channel that follows the source moves to the target; a channel that followed both keeps the target's row,
--                      the later posted-release marker (so nothing is announced twice) and the union of the release types.
--   merchandise        each item's artist link moves to the target; the artist name written on an item is unchanged.
--   identities         the target keeps its own Spotify, Apple Music and SoundCloud profiles; one the target lacks is taken from the
--                      source. When both have a different profile the administrator must choose which to keep, explicitly; the
--                      other is never lost silently, it is written to the audit record.
--   old links          every address the source ever had opens the target.
--   tracking           release tracking stays on if either artist had it on.
--   artwork            the target keeps its own image; it takes the source's only when it has none.
--   the audit          one event: the target's note (what moved, what was dropped), each moved lineup entry, the removed artist.
-- What it refuses (the preview names each; nothing is changed):
--   * the same show lists both artists (a merge would bill one act twice): edit that lineup first;
--   * a secret achievement is tied to a Spotify profile the merge would drop;
--   * the two artists have different profiles and the administrator has not chosen which to keep;
--   * the preview is stale: anything it counted has changed since it was shown.
-- What it cannot carry: identity decisions about the source (Spotify "separate"/"link" decisions) are immutable records; their link
-- to the removed artist record is cleared by the existing foreign key (set null) and their Spotify ID stays. Earned achievements
-- are permanent and are not revoked or recalculated (DR-203): afterwards, achievements count the act once, so a future evaluation
-- may count fewer distinct artists for a member who saw both records, but no earned award is removed.
--
-- Dependency contract: tests/db/features/artist-merge-database.mjs fails when a table gains an artist_id column, or a function
-- refers to artists in a way this merge does not handle, that the test does not classify. A new artist dependency added by another
-- change must be added to private.merge_artists_apply and to that test.
--
-- Why SECURITY DEFINER: the merge writes rows no API role may write (releases, Discord follows, slug history, other members'
-- follows). Both public functions check private.is_admin() first, have a fixed empty search_path and are executable by
-- authenticated only. The private helpers have no grant.
--
-- Roll forward only. Nothing is migrated: no artist is changed until an administrator merges two of them.

begin;

-- ====================================================================================================================
-- The audit note on the artist that stays
-- ====================================================================================================================
create function private.audit_artist_note(p_artist_id uuid, p_changes jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_changes is null or p_changes = '{}'::jsonb then return; end if;
  insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
  select private.audit_event(), 'artist', a.id, a.artist_name, null, 'updated', p_changes
    from public.artists a where a.id = p_artist_id
  on conflict (event_id, entity_type, entity_id) do update set changes = private.audit_merge(c.changes, excluded.changes);
end;
$$;

-- ====================================================================================================================
-- What an artist holds (counts only; no member is named)
-- ====================================================================================================================
create function private.artist_dependency_counts(p_artist uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'lineup_entries', (select count(*) from public.show_lineup l where l.artist_id = p_artist),
    'shows', (select count(distinct l.show_id) from public.show_lineup l where l.artist_id = p_artist),
    'recycled_shows', (select count(distinct l.show_id) from public.show_lineup l join public.shows s on s.id = l.show_id
                        where l.artist_id = p_artist and s.recycled_at is not null),
    'attendance_entries', (select count(*) from public.show_attendance_entries a join public.show_lineup l on l.id = a.entry_id
                            where l.artist_id = p_artist),
    'releases', (select count(*) from public.releases r where r.artist_id = p_artist),
    'followers', (select count(*) from public.user_artists u where u.artist_id = p_artist),
    'discord_follows', (select count(*) from public.discord_artist_follows f where f.artist_id = p_artist),
    'merchandise', (select count(*) from public.merch_items m where m.artist_id = p_artist),
    'identity_decisions', (select count(*) from public.artist_identity_decisions d where d.artist_id = p_artist),
    'secret_achievements', (select count(*) from public.secret_badge_definitions d
                             where d.spotify_id is not null and d.spotify_id = (select a.spotify_id from public.artists a where a.id = p_artist)),
    'old_addresses', (select count(*) from public.entity_slugs es where es.entity_type = 'artist' and es.entity_id = p_artist))
$$;

create function private.artist_summary(p_artist uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', a.id, 'slug', a.slug, 'name', a.artist_name, 'disambiguation', a.disambiguation,
           'spotify_id', a.spotify_id, 'apple_music_artist_id', a.apple_music_artist_id, 'soundcloud_url', a.soundcloud_url,
           'image_url', a.image_url, 'tracking', coalesce(a.is_active, false), 'counts', private.artist_dependency_counts(a.id))
    from public.artists a where a.id = p_artist
$$;

-- ====================================================================================================================
-- The plan: what a merge of source into target would do, and what stops it. Used by the preview and re-run by the merge.
-- ====================================================================================================================
create function private.artist_merge_plan(p_source uuid, p_target uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s public.artists;
  v_t public.artists;
  v_shared jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_source jsonb;
  v_target jsonb;
begin
  if p_source is null or p_target is null or p_source = p_target then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into v_s from public.artists a where a.id = p_source;
  select * into v_t from public.artists a where a.id = p_target;
  if v_s.id is null or v_t.id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  v_source := private.artist_summary(p_source);
  v_target := private.artist_summary(p_target);

  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'slug', x.slug, 'title', x.title, 'date_time', x.date_time,
           'recycled', x.recycled_at is not null) order by x.date_time desc, x.id), '[]'::jsonb)
    into v_shared
    from (select s.id, s.slug, s.title, s.date_time, s.recycled_at from public.shows s
           where exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id = p_source)
             and exists (select 1 from public.show_lineup l where l.show_id = s.id and l.artist_id = p_target)
           order by s.date_time desc, s.id limit 20) x;

  -- Profiles both artists hold, different: the administrator chooses which the kept artist holds.
  if v_s.spotify_id is not null and v_t.spotify_id is not null and v_s.spotify_id <> v_t.spotify_id then
    v_conflicts := v_conflicts || jsonb_build_object('field', 'spotify', 'source', v_s.spotify_id, 'target', v_t.spotify_id);
  end if;
  if v_s.apple_music_artist_id is not null and v_t.apple_music_artist_id is not null and v_s.apple_music_artist_id <> v_t.apple_music_artist_id then
    v_conflicts := v_conflicts || jsonb_build_object('field', 'apple_music', 'source', v_s.apple_music_artist_id, 'target', v_t.apple_music_artist_id);
  end if;
  if v_s.soundcloud_url is not null and v_t.soundcloud_url is not null and v_s.soundcloud_url <> v_t.soundcloud_url then
    v_conflicts := v_conflicts || jsonb_build_object('field', 'soundcloud', 'source', v_s.soundcloud_url, 'target', v_t.soundcloud_url);
  end if;

  return jsonb_build_object(
    'status', 'ready',
    'source', v_source,
    'target', v_target,
    'shared_shows', v_shared,
    'profile_conflicts', v_conflicts,
    -- Counted for the overlap the merge reconciles (no member is named).
    'overlap', jsonb_build_object(
      'followers', (select count(*) from public.user_artists a join public.user_artists b
                      on b.artist_id = p_target and ((a.user_id is not null and a.user_id = b.user_id)
                                                     or (a.legacy_user_name is not null and a.legacy_user_name = b.legacy_user_name))
                     where a.artist_id = p_source),
      'discord_follows', (select count(*) from public.discord_artist_follows a join public.discord_artist_follows b
                            on b.artist_id = p_target and b.guild_id is not distinct from a.guild_id and b.channel_id is not distinct from a.channel_id
                           where a.artist_id = p_source)),
    -- What the target will not keep of the source (always written to the audit record).
    'dropped', jsonb_strip_nulls(jsonb_build_object(
      'name', case when v_s.artist_name is distinct from v_t.artist_name then v_s.artist_name end,
      'disambiguation', case when v_s.disambiguation is not null and v_s.disambiguation is distinct from v_t.disambiguation then v_s.disambiguation end,
      'image_url', case when v_s.image_url is not null and v_t.image_url is not null and v_s.image_url <> v_t.image_url then 'a different image' end)),
    -- Anything that changes in the counts changes this; the merge refuses a preview that no longer matches.
    'digest', md5(jsonb_build_object('s', v_source, 't', v_target, 'shared', v_shared, 'conflicts', v_conflicts)::text));
end;
$$;

create function public.admin_artist_merge_preview(p_source uuid, p_target uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can merge artists.';
  end if;
  return private.artist_merge_plan(p_source, p_target);
end;
$$;

-- ====================================================================================================================
-- The merge
-- ====================================================================================================================
-- p_expected: the digest of the preview the administrator confirmed. p_resolution: for each differing profile, which artist's
-- profile the kept artist holds: {"spotify": "target"|"source", "apple_music": ..., "soundcloud": ...}.
create function public.admin_merge_artists(p_source uuid, p_target uuid, p_expected text, p_resolution jsonb default '{}'::jsonb)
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

-- ====================================================================================================================
-- Privileges
-- ====================================================================================================================
revoke all on function private.audit_artist_note(uuid, jsonb), private.artist_dependency_counts(uuid), private.artist_summary(uuid),
  private.artist_merge_plan(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_artist_merge_preview(uuid, uuid), public.admin_merge_artists(uuid, uuid, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_artist_merge_preview(uuid, uuid), public.admin_merge_artists(uuid, uuid, text, jsonb) to authenticated;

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
