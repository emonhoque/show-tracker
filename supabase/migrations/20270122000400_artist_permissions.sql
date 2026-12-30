-- MIG-160 (V2.3.6, phase 4a): artists are managed with a permission (FT-0408, DEC-1019).
--
--   artists.manage   Apple Music and SoundCloud profiles, "not on this service", removing a Spotify link, the open questions about artists of one name
--   artists.merge    merging two artists, and deleting one that nothing uses
-- Stays with full administrators: link_artist_spotify (the shortcut while adding an artist) and everything about popularity figures. Members keep what
-- they could always do (link or replace a Spotify profile, name and note, tracking).
--
-- Removing a Spotify link was the one write here that used the server's full-access key. unlink_artist_spotify does it on the person's own session.
--
-- What somebody with a permission is not told, because it is not theirs to know: titles of shows in the recycling bin, that a secret badge is what holds
-- a Spotify profile in place, and who said that two artists of one name differ. Counts stay.
--
-- Compatibility: additive; for a full administrator every function answers as before, so the previous application keeps working.
-- Rollback: create the ten functions from the baseline and MIG-159 again, drop public.unlink_artist_spotify and
-- private.artist_merge_view, and let private.grantable_permissions answer the two badge permissions.
begin;
set local lock_timeout = '5s';

create or replace function private.grantable_permissions()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['badges.manage', 'badges.revoke', 'artists.manage', 'artists.merge'] $$;

-- A merge plan as the caller may see it.
create function private.artist_merge_view(p_plan jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_plan ->> 'status' <> 'ready' or private.is_admin() then p_plan
    else p_plan || jsonb_build_object(
      'shared_shows', (select coalesce(jsonb_agg(case when (e.value ->> 'recycled')::boolean and not private.may('shows.recycle')
                                then e.value || jsonb_build_object('title', 'A show in the recycling bin', 'slug', null) else e.value end order by e.ord), '[]'::jsonb)
                         from jsonb_array_elements(p_plan -> 'shared_shows') with ordinality e(value, ord)),
      'source', case when private.may('badges.manage') then p_plan -> 'source' else p_plan -> 'source' #- '{counts,secret_achievements}' end,
      'target', case when private.may('badges.manage') then p_plan -> 'target' else p_plan -> 'target' #- '{counts,secret_achievements}' end) end
$$;
revoke all on function private.artist_merge_view(jsonb) from public, anon, authenticated, service_role;

create function public.unlink_artist_spotify(p_artist_id uuid, p_expected text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_artist public.artists;
begin
  perform private.require_permission('artists.manage');
  if p_artist_id is null or p_expected is null or p_expected !~ '^[A-Za-z0-9]{22}$' then
    raise exception using errcode = '22023', message = 'Choose an artist and the Spotify profile it has.';
  end if;
  select * into v_artist from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_artist.spotify_id is null then
    return jsonb_build_object('status', 'not_linked');
  end if;
  if v_artist.spotify_id <> p_expected then
    return jsonb_build_object('status', 'stale');
  end if;
  -- A secret badge is defined by a Spotify profile: without the link it would match no artist.
  if exists (select 1 from public.secret_badge_definitions d where d.spotify_id = p_expected) then
    return jsonb_build_object('status', case when private.may('badges.manage') then 'secret_badge' else 'needed' end);
  end if;
  -- Release tracking cannot exist without a Spotify profile. Everything else about the artist stays.
  update public.artists a set spotify_id = null, spotify_url = null, is_active = false where a.id = p_artist_id;
  return jsonb_build_object('status', 'unlinked', 'tracking_stopped', coalesce(v_artist.is_active, false));
end;
$$;
comment on function public.unlink_artist_spotify(uuid, text) is
  'artists.manage: removes the Spotify link the caller saw, and with it release tracking. Shows, lineups, follows, releases and artwork stay.';
revoke all on function public.unlink_artist_spotify(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.unlink_artist_spotify(uuid, text) to authenticated;

create or replace function public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_result jsonb;
begin
  perform private.require_permission('artists.manage');
  if p_artist_id is null then
    raise exception using errcode = '22023', message = 'Choose an artist.';
  end if;
  v_result := private.apply_artist_apple_music(p_artist_id, p_apple_music_id, p_apple_music_url, p_expected_id);
  return v_result || coalesce((select jsonb_build_object('apple_music_artist_id', a.apple_music_artist_id, 'apple_music_url', a.apple_music_url)
                                 from public.artists a where a.id = p_artist_id), '{}'::jsonb);
end;
$function$;

create or replace function public.link_artists_apple_music(p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_item jsonb;
  v_artist uuid;
  v_result jsonb;
  v_results jsonb := '[]'::jsonb;
begin
  perform private.require_permission('artists.manage');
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
$function$;

create or replace function public.set_artist_soundcloud(p_artist_id uuid, p_url text, p_expected_url text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_current text;
  v_holder_id uuid;
  v_holder_name text;
begin
  perform private.require_permission('artists.manage');
  if p_artist_id is null then
    raise exception using errcode = '22023', message = 'Choose an artist.';
  end if;

  select a.soundcloud_url into v_current from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_current is distinct from p_expected_url then
    return jsonb_build_object('status', 'stale', 'soundcloud_url', v_current);
  end if;

  if p_url is null then
    if v_current is null then
      return jsonb_build_object('status', 'unchanged', 'soundcloud_url', null);
    end if;
    update public.artists set soundcloud_url = null where id = p_artist_id;
    return jsonb_build_object('status', 'unlinked', 'soundcloud_url', null);
  end if;

  if p_url !~ '^https://soundcloud\.com/[a-z0-9_-]{3,25}$' then
    return jsonb_build_object('status', 'invalid', 'soundcloud_url', v_current);
  end if;
  if p_url = v_current then
    return jsonb_build_object('status', 'unchanged', 'soundcloud_url', v_current);
  end if;

  select a.id, a.artist_name into v_holder_id, v_holder_name from public.artists a where a.soundcloud_url = p_url and a.id <> p_artist_id;
  if found then
    return jsonb_build_object('status', 'conflict', 'soundcloud_url', v_current, 'holder', jsonb_build_object('id', v_holder_id, 'artist_name', v_holder_name));
  end if;

  update public.artists set soundcloud_url = p_url where id = p_artist_id;
  return jsonb_build_object('status', 'linked', 'soundcloud_url', p_url);
exception
  when unique_violation then
    -- Another administrator linked the same profile between the check and the write.
    return jsonb_build_object('status', 'conflict', 'soundcloud_url', v_current);
  when check_violation then
    return jsonb_build_object('status', 'invalid', 'soundcloud_url', v_current);
end;
$function$;

create or replace function public.set_artist_platform_absent(p_artist_id uuid, p_platform text, p_absent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_spotify text;
  v_apple text;
  v_soundcloud text;
begin
  perform private.require_permission('artists.manage');
  if p_artist_id is null or p_absent is null or p_platform is null or p_platform not in ('spotify', 'apple', 'soundcloud') then
    raise exception using errcode = '22023', message = 'Choose an artist and a service.';
  end if;
  select a.spotify_id, a.apple_music_artist_id, a.soundcloud_url into v_spotify, v_apple, v_soundcloud from public.artists a where a.id = p_artist_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if p_absent and (case p_platform when 'spotify' then v_spotify when 'apple' then v_apple else v_soundcloud end) is not null then
    return jsonb_build_object('status', 'linked');
  end if;
  if p_platform = 'spotify' then
    update public.artists set spotify_absent = p_absent where id = p_artist_id;
  elsif p_platform = 'apple' then
    update public.artists set apple_music_absent = p_absent where id = p_artist_id;
  else
    update public.artists set soundcloud_absent = p_absent where id = p_artist_id;
  end if;
  return jsonb_build_object('status', 'saved');
end;
$function$;

create or replace function public.list_artist_identity_decisions(p_status text DEFAULT 'open'::text, p_limit integer DEFAULT 100)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_permission('artists.manage');
  if p_status is not null and p_status not in ('open', 'confirmed_separate', 'linked', 'consolidated', 'dismissed') then
    raise exception using errcode = '22023', message = 'Unknown decision status.';
  end if;
  return coalesce((
    select jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc)
    from (
      select d.id, d.created_at, d.decision, d.decided_role, d.status, d.spotify_id, d.candidates, d.review_note, d.reviewed_at,
             d.artist_id, a.artist_name, a.slug as artist_slug, a.disambiguation as artist_disambiguation,
             case when (select private.is_admin()) then p.display_name end as decided_by_name,
             case when (select private.is_admin()) then rp.display_name end as reviewed_by_name
      from public.artist_identity_decisions d
      left join public.artists a on a.id = d.artist_id
      left join public.profiles p on p.id = d.decided_by
      left join public.profiles rp on rp.id = d.reviewed_by
      where p_status is null or d.status = p_status
      order by d.created_at desc
      limit least(greatest(coalesce(p_limit, 100), 1), 200)
    ) t
  ), '[]'::jsonb);
end;
$function$;

create or replace function public.review_artist_identity_decision(p_id uuid, p_action text, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_status text;
  v_new text;
begin
  perform private.require_permission('artists.manage');
  if p_action not in ('keep_separate', 'dismiss') then
    raise exception using errcode = '22023', message = 'Choose keep separate or dismiss.';
  end if;
  if p_note is not null and char_length(p_note) > 500 then
    raise exception using errcode = '22023', message = 'A note is at most 500 characters.';
  end if;
  select d.status into v_status from public.artist_identity_decisions d where d.id = p_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_status <> 'open' then
    return jsonb_build_object('status', 'stale', 'current', v_status);
  end if;
  v_new := case p_action when 'keep_separate' then 'confirmed_separate' else 'dismissed' end;
  update public.artist_identity_decisions
     set status = v_new, reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '')
   where id = p_id;
  return jsonb_build_object('status', v_new);
end;
$function$;

create or replace function public.admin_artist_merge_preview(p_source uuid, p_target uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_permission('artists.merge');
  return private.artist_merge_view(private.artist_merge_plan(p_source, p_target));
end;
$function$;

create or replace function public.admin_merge_artists(p_source uuid, p_target uuid, p_expected text, p_resolution jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  perform private.require_permission('artists.merge');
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
    return jsonb_build_object('status', 'stale', 'plan', private.artist_merge_view(v_plan));
  end if;
  if jsonb_array_length(v_plan -> 'shared_shows') > 0 then
    return jsonb_build_object('status', 'blocked', 'reason', 'shared_shows', 'plan', private.artist_merge_view(v_plan));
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
      return jsonb_build_object('status', 'unresolved', 'field', v_conflict ->> 'field', 'plan', private.artist_merge_view(v_plan));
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
    return jsonb_build_object('status', 'blocked', 'reason', case when private.may('badges.manage') then 'secret_achievement' else 'profile_needed' end, 'plan', private.artist_merge_view(v_plan));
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

  -- 3d. Top Picks (FT-0158, MIG-165): a member's pick of the removed artist becomes the kept artist, once.
  perform private.move_artist_picks(p_source, p_target);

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

  -- 4b. What members reported about either artist (MIG-159).
  perform private.move_corrections('artist', p_source, p_target);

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
$function$;

create or replace function public.delete_unused_artist(p_artist_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_spotify text;
  v_active boolean;
begin
  perform private.require_permission('artists.merge');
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
    raise exception using errcode = '23503', message = case when private.may('badges.manage') then 'A badge definition references this artist.' else 'Something only a full administrator can change needs this artist.' end;
  end if;
  -- Private member lists (WS-Q, MIG-099, Q-04): the rows cascade with the artist, so a delete would silently remove them. The message is
  -- the same for both and says nothing about whose entry it is.
  if exists (select 1 from public.artist_bucket_list b where b.artist_id = p_artist_id)
     or exists (select 1 from public.artist_bucket_history h where h.artist_id = p_artist_id)
     or exists (select 1 from public.member_goals g where g.artist_id = p_artist_id) then
    raise exception using errcode = '23503', message = 'Members keep this artist in private lists. Merge it into another artist instead.';
  end if;
  -- Top Picks name the artist without a reference, so nothing would hold the delete back.
  if exists (select 1 from public.member_preferences m cross join lateral jsonb_array_elements(coalesce(m.hall_of_fame -> 'artists', '[]'::jsonb)) e
              where e ->> 'artist' = p_artist_id::text) then
    raise exception using errcode = '23503', message = 'Members have this artist in their Top Picks. Merge it into another artist instead.';
  end if;
  delete from public.artists a where a.id = p_artist_id;
end;
$function$;

create or replace function public.claim_apple_music_request(p_kind text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform private.require_permission('artists.manage');
  if p_kind is null or p_kind not in ('interactive', 'bulk', 'penalty') then
    raise exception using errcode = '22023', message = 'Unknown request kind.';
  end if;
  return private.claim_apple_music_slot(p_kind);
end;
$function$;

-- Carriage-return guard (DR-144). Every incremental migration ends with this block, unchanged, just before its `commit;`.
-- It refuses the whole migration if a function this transaction created or replaced holds a carriage return: from a file
-- saved with CRLF endings, or from a paste into the SQL editor (how MIG-061 reached V2 Prod, DR-336). Functions written
-- by earlier transactions are not looked at.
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
