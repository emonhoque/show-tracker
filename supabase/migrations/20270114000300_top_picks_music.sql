-- MIG-165 (V2.3.3, FT-0389, FT-0158): Top Picks: the Hall of Fame gains favorite artists, songs and albums.
--
-- member_preferences.hall_of_fame (MIG-150) takes three more lists, each optional, at most three, in the member's order:
--   "artists": [{"artist": id} | {"music": id}], "songs": [{"music": id}], "albums": [{"release": id} | {"music": id}]
-- "artist" and "release" name a row the application already has. "music" names a row of public.music_references: what Spotify said about an
-- artist, song or album a member pasted a link to, when the application has no row of its own for it.
--
-- A music pick is a taste and nothing else. music_references has no relation to artists or releases, and no job, follow, notification, bucket list,
-- announcement or figure reads it. One row serves every member who picks the same thing. Only the trusted server writes it, with what Spotify
-- answered (public.keep_music_references); a row nobody picks any more goes with a later save, and there are at most 5000.
--
-- A list that a save does not name stays as it is. A page opened before this release sends three lists, so it can neither overwrite nor delete
-- the new ones; and the stored value it was opened with is compared as before, so it cannot write over a newer save.
--
-- When two artists are joined (admin_merge_artists), a pick of the removed artist becomes the kept one. That function is otherwise unchanged.
-- Joining two accounts needs no change: private.join_favorites (MIG-150) treats every list of the value alike.
--
-- Compatibility: additive. The previous application ignores the new lists and leaves them alone. Rollback is the previous application.
begin;
set local lock_timeout = '5s';

create table public.music_references (
  id         uuid default gen_random_uuid() not null,
  kind       text not null,
  spotify_id text not null,
  name       text not null,
  artists    text,
  image_url  text,
  created_at timestamp with time zone default now() not null,
  kept_at    timestamp with time zone default now() not null,
  constraint music_references_pkey primary key (id),
  constraint music_references_spotify_key unique (kind, spotify_id),
  constraint music_references_kind_check check (kind in ('artist', 'track', 'album')),
  constraint music_references_spotify_id_format check (spotify_id ~ '^[A-Za-z0-9]{22}$'),
  constraint music_references_name_length check (char_length(btrim(name)) between 1 and 300),
  constraint music_references_artists_length check ((kind = 'artist') = (artists is null) and char_length(btrim(coalesce(artists, 'x'))) between 1 and 500),
  constraint music_references_image_trusted check (image_url is null or image_url ~ '^https://i\.scdn\.co/image/[A-Za-z0-9]{1,200}$')
);
alter table public.music_references enable row level security;
revoke all on table public.music_references from public, anon, authenticated, service_role;
grant select on table public.music_references to authenticated;
create policy music_references_select_members on public.music_references for select to authenticated using ((select private.is_member()));
comment on table public.music_references is
  'FT-0389: what Spotify says about an artist, song or album in someone''s Top Picks that the application has no row of its own for. Shared by every member who picks it; never tracked, followed, announced or counted. Written only by keep_music_references.';
comment on column public.music_references.artists is 'Who a song or album is by, as Spotify lists them; null for an artist.';
comment on column public.music_references.kept_at is 'When a save last named it. A row no Top Picks list names goes a day after that.';

create function public.keep_music_references(p_items jsonb)
returns table (kind text, spotify_id text, id uuid)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 9 then
    raise exception using errcode = '22023', message = 'Invalid music references.';
  end if;
  -- What nobody picks any more goes first. A row named by a save in progress is younger than a day (kept_at below).
  delete from public.music_references r
   where r.kept_at < now() - interval '1 day'
     and not exists (select 1 from public.member_preferences m
                       cross join lateral jsonb_each(m.hall_of_fame) t
                       cross join lateral jsonb_array_elements(t.value) e
                      where t.key in ('artists', 'songs', 'albums') and e ->> 'music' = r.id::text);
  if (select count(*) from public.music_references) > 5000 - jsonb_array_length(p_items) then
    raise exception using errcode = '54000', message = 'There is no room for more music references.';
  end if;
  return query
  insert into public.music_references as r (kind, spotify_id, name, artists, image_url)
  select distinct on (i.kind, i.spotify_id) i.kind, i.spotify_id, i.name, i.artists, i.image_url
    from jsonb_to_recordset(p_items) as i(kind text, spotify_id text, name text, artists text, image_url text)
   order by i.kind, i.spotify_id
  on conflict (kind, spotify_id) do update set name = excluded.name, artists = excluded.artists, image_url = excluded.image_url, kept_at = now()
  returning r.kind, r.spotify_id, r.id;
end;
$$;
comment on function public.keep_music_references(jsonb) is
  'FT-0389: keeps what Spotify answered about at most nine artists, songs or albums and returns their ids; the same one is the same row. Also removes references no Top Picks list names for a day. Service role only.';
revoke all on function public.keep_music_references(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.keep_music_references(jsonb) to service_role;

-- MIG-150's functions with the three music lists.
create or replace function private.hall_of_fame_kept(p_user uuid, p_value jsonb)
returns jsonb
language sql
stable
set search_path = ''
as $$
  with attended as (
    select s.id, s.series_id
      from public.shows s
      join public.rsvps r on r.show_id = s.id and r.user_id = p_user and r.status = 'going'
     where s.date_time < now() and s.recycled_at is null
  )
  select jsonb_build_object(
    'concerts', (select coalesce(jsonb_agg(jsonb_build_object('show', a.id) order by c.n), '[]'::jsonb)
                   from jsonb_array_elements(p_value -> 'concerts') with ordinality c(e, n)
                   join attended a on a.id::text = c.e ->> 'show'),
    'sets', (select coalesce(jsonb_agg(jsonb_build_object('show', c.e -> 'show', 'entries', to_jsonb(p.entry_ids), 'label', p.label) order by c.n), '[]'::jsonb)
               from jsonb_array_elements(p_value -> 'sets') with ordinality c(e, n)
               cross join lateral private.show_performances((c.e ->> 'show')::uuid) p
              where to_jsonb(p.entry_ids) = c.e -> 'entries'
                and private.set_of_the_night_state(p_user, (c.e ->> 'show')::uuid, p.entry_ids) = 'current'),
    'festivals', (select coalesce(jsonb_agg(jsonb_build_object('series', g.id, 'show', a.id) order by c.n), '[]'::jsonb)
                    from jsonb_array_elements(p_value -> 'festivals') with ordinality c(e, n)
                    join attended a on a.id::text = c.e ->> 'show'
                    join public.show_series g on g.id = a.series_id and g.id::text = c.e ->> 'series' and g.type = 'festival'),
    -- A taste, not a memory: it holds while what it names is there.
    'artists', (select coalesce(jsonb_agg(c.e order by c.n), '[]'::jsonb)
                  from jsonb_array_elements(p_value -> 'artists') with ordinality c(e, n)
                 where exists (select 1 from public.artists a where a.id = (c.e ->> 'artist')::uuid)
                    or exists (select 1 from public.music_references r where r.id = (c.e ->> 'music')::uuid and r.kind = 'artist')),
    'songs', (select coalesce(jsonb_agg(c.e order by c.n), '[]'::jsonb)
                from jsonb_array_elements(p_value -> 'songs') with ordinality c(e, n)
               where exists (select 1 from public.music_references r where r.id = (c.e ->> 'music')::uuid and r.kind = 'track')),
    'albums', (select coalesce(jsonb_agg(c.e order by c.n), '[]'::jsonb)
                 from jsonb_array_elements(p_value -> 'albums') with ordinality c(e, n)
                where exists (select 1 from public.releases l where l.id = (c.e ->> 'release')::uuid)
                   or exists (select 1 from public.music_references r where r.id = (c.e ->> 'music')::uuid and r.kind = 'album')))
$$;
comment on function private.hall_of_fame_kept(uuid, jsonb) is
  'FT-0389: the choices of a member''s Top Picks that hold (a show attended and not recycled, a set on the lineup as chosen and seen, still a festival of that group; an artist, release or music reference that is there), in their stored order.';

create or replace function public.set_my_hall_of_fame(p_value jsonb, p_expected jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_id constant text := '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  v_all constant text[] := array['concerts', 'sets', 'festivals', 'artists', 'songs', 'albums'];
  v_category text;
  v_new jsonb := '{}'::jsonb;
  v_list jsonb;
  v_shows uuid[];
  v_kept jsonb;
  v_stored jsonb;
  v_next jsonb := '{}'::jsonb;
  v_unknown boolean := false;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have a Hall of Fame.';
  end if;
  -- The shape: optional lists of at most three choices, each choice exactly the ids its kind needs, no repeats. A list that is not named stays.
  if p_value is null or jsonb_typeof(p_value) <> 'object' or (p_value - v_all) <> '{}'::jsonb then
    raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
  end if;
  foreach v_category in array v_all loop
    continue when not p_value ? v_category;
    v_list := p_value -> v_category;
    if jsonb_typeof(v_list) <> 'array' or jsonb_array_length(v_list) > 3 or exists (
        select 1 from jsonb_array_elements(v_list) e
         where jsonb_typeof(e) <> 'object') then
      raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
    end if;
    if exists (
        select 1 from jsonb_array_elements(v_list) e
         cross join lateral (select case v_category when 'concerts' then array['show'] when 'sets' then array['show', 'entries'] when 'festivals' then array['series', 'show']
                                      when 'artists' then array[case when e ? 'artist' then 'artist' else 'music' end]
                                      when 'albums' then array[case when e ? 'release' then 'release' else 'music' end] else array['music'] end as keys) w
         where (e - w.keys) <> '{}'::jsonb
            or exists (select 1 from unnest(w.keys) k where k <> 'entries' and (jsonb_typeof(e -> k) is distinct from 'string' or (e ->> k) !~ v_id))) then
      raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
    end if;
    if v_category = 'sets' then
      if exists (select 1 from jsonb_array_elements(v_list) e where jsonb_typeof(e -> 'entries') is distinct from 'array') or exists (
          select 1 from jsonb_array_elements(v_list) e
           where jsonb_array_length(e -> 'entries') not between 1 and 200
              or exists (select 1 from jsonb_array_elements(e -> 'entries') i where jsonb_typeof(i) <> 'string' or (i #>> '{}') !~ v_id)) then
        raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
      end if;
      select coalesce(jsonb_agg(jsonb_build_object('show', c.e -> 'show', 'entries',
               (select jsonb_agg(distinct i::uuid order by i::uuid) from jsonb_array_elements_text(c.e -> 'entries') i)) order by c.n), '[]'::jsonb)
        into v_list from jsonb_array_elements(v_list) with ordinality c(e, n);
    end if;
    if (select count(distinct e) <> count(*) from jsonb_array_elements(v_list) e) then
      raise exception using errcode = '22023', message = 'This is not a Hall of Fame.';
    end if;
    v_new := v_new || jsonb_build_object(v_category, v_list);
  end loop;

  -- Artists before shows, the order in which two artists are joined: one that is being joined to another is waited for.
  perform 1 from public.artists a where a.id in (select (e ->> 'artist')::uuid from jsonb_array_elements(v_new -> 'artists') e) order by a.id for key share;
  -- The shows, then the member's answers, attendance version and own row: a lineup save, an answer or an attendance save in progress is
  -- waited for, and what is checked below is what they left.
  select coalesce(array_agg(distinct (e ->> 'show')::uuid), '{}') into v_shows from jsonb_each(v_new) t cross join lateral jsonb_array_elements(t.value) e
   where t.key in ('concerts', 'sets', 'festivals');
  perform 1 from public.shows s where s.id = any (v_shows) order by s.id for share;
  perform 1 from public.rsvps r where r.user_id = v_user and r.show_id = any (v_shows) order by r.show_id for share;
  perform 1 from public.member_attendance_state m where m.user_id = v_user for share;
  insert into public.member_preferences (user_id) values (v_user) on conflict (user_id) do nothing;
  select m.hall_of_fame into v_stored from public.member_preferences m where m.user_id = v_user for update;

  -- Every choice is one that holds, or one the member already had: a choice that is hidden now is the member's to keep or to remove.
  v_kept := private.hall_of_fame_kept(v_user, v_new);
  foreach v_category in array v_all loop
    continue when not v_new ? v_category;
    select coalesce(jsonb_agg(f.e order by c.n), '[]'::jsonb), v_unknown or count(*) > count(f.e) into v_list, v_unknown
      from jsonb_array_elements(v_new -> v_category) with ordinality c(e, n)
      left join lateral (
        select x.e from (select k as e, 1 as o from jsonb_array_elements(v_kept -> v_category) k
                         union all select s, 2 from jsonb_array_elements(v_stored -> v_category) s) x
         where x.e - 'label' = c.e order by x.o limit 1) f on true;
    v_next := v_next || jsonb_build_object(v_category, v_list);
  end loop;
  v_next := v_stored || v_next;
  -- The same save again (its answer was lost on the way) is done already.
  if not v_unknown and v_next = v_stored then return v_stored; end if;
  if v_stored is distinct from p_expected then
    raise exception using errcode = 'PT409', hint = 'changed', message = 'Your Hall of Fame was changed since it was opened.';
  end if;
  if v_unknown then
    raise exception using errcode = 'P0002', message = 'A choice is not in your history, or is not there any more.';
  end if;
  update public.member_preferences m set hall_of_fame = v_next where m.user_id = v_user;
  return v_next;
end;
$$;
comment on function public.set_my_hall_of_fame(jsonb, jsonb) is
  'FT-0389: replaces the lists that p_value names in the caller''s Top Picks (concerts, sets, festivals, artists, songs, albums) and returns what is stored; a list it does not name stays. p_expected is the stored value the caller started from: PT409 when it changed since. P0002 for a choice that does not hold and was not there before; 22023, 42501. Acts only for auth.uid().';

create function private.move_artist_picks(p_from uuid, p_to uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_named constant jsonb := jsonb_build_object('artists', jsonb_build_array(jsonb_build_object('artist', p_from)));
begin
  perform 1 from public.member_preferences m where m.hall_of_fame @> v_named order by m.user_id for update;
  update public.member_preferences m
     set hall_of_fame = jsonb_set(m.hall_of_fame, '{artists}', (
           select jsonb_agg(u.e order by u.n) from (
             select x.e, min(x.n) as n from (
               select case when c.e ->> 'artist' = p_from::text then jsonb_build_object('artist', p_to) else c.e end as e, c.n
                 from jsonb_array_elements(m.hall_of_fame -> 'artists') with ordinality c(e, n)) x
              group by x.e) u))
   where m.hall_of_fame @> v_named;
end;
$$;
comment on function private.move_artist_picks(uuid, uuid) is
  'FT-0389: in every member''s Top Picks, a pick of the first artist becomes the second, in its place and only once. For admin_merge_artists.';
revoke all on function private.move_artist_picks(uuid, uuid) from public, anon, authenticated, service_role;

-- The baseline's function with step 3d added.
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
