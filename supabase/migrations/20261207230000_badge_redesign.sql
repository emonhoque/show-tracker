-- MAINT-12 (MIG-040): badge redesign. Registry, award writer, secret lifecycle, notification claim and audit coverage.
--
--   private.badge_registry()            every built-in key the application knows: active, superseded or retired, with its
--                                       lineage (one achievement across versions) and scope. Mirrors
--                                       lib/achievements/catalogue.ts; tests/achievements.test.mjs asserts that they agree.
--   public.award_badges(...)            same signature, same epoch check. Writes only active built-in keys and keys of
--                                       existing, non-archived secret definitions (and their merch twins); everything
--                                       else is dropped silently, so an older application can keep calling it. A wrong
--                                       scope is refused. An edition already held under any key of its lineage, including
--                                       a superseded key, is never written again; within one call the first wins. Every
--                                       row of a call gets one recorded time.
--   public.member_badges(uuid)          same signature and columns. The allowlist is the registry's active and superseded
--                                       keys, so retired and financial keys can never be projected.
--   public.save_attendance_selection    same signature and body; the artist-dependent set moves to
--                                       private.artist_dependent_badge(text) and gains then_and_now and moved_up. Secret
--                                       attendance awards stay revocable whether or not their definition is archived.
--   secret_badge_definitions            archived_at (no new awards while set; earned awards stay visible) and
--                                       first_awarded_at (set once, never cleared: the artist and scope stay locked even if
--                                       every award is later revoked). A lifecycle trigger refuses twin-namespace keys,
--                                       collisions, reuse of a key that has awards, key changes, artist or scope changes
--                                       and deletion once awarded.
--   badge epoch                         show_series (group type) and venues (identity, city) become eligibility inputs.
--   member_preferences                  badges_acknowledged_through: the notification watermark. Members read it; only
--                                       public.claim_badge_notifications() writes it.
--   audit (MIG-039)                     entity types secret_badge and badge_backfill; rules for every definition column;
--                                       row triggers on secret_badge_definitions; public.record_badge_backfill(jsonb).
--
-- No user_badges row, key, scope year, recorded time, metadata or owner changes. The only data written is
-- first_awarded_at, derived from the awards that already exist.
--
-- Apply before deploying the MAINT-12 application: it reads archived_at, venues and show_series with the secret key and
-- calls the two new functions. The application deployed before this migration keeps working against it.
-- Recovery (forward): restore the MIG-035 award_badges and save_attendance_selection bodies, the MIG-031 member_badges
-- body and the MIG-039 audit_row and audit_rules bodies; drop the new triggers, functions and columns.

begin;

-- Registry ---------------------------------------------------------------------------------------------------------
create function private.badge_registry() returns table (key text, status text, lineage text, scope text)
language sql immutable parallel safe set search_path = ''
as $$
  values
    ('first_show', 'active', 'first_show', 'lifetime'),
    ('shows_5', 'active', 'shows_5', 'lifetime'),
    ('shows_10', 'active', 'shows_10', 'lifetime'),
    ('shows_25', 'active', 'shows_25', 'lifetime'),
    ('shows_50', 'active', 'shows_50', 'lifetime'),
    ('shows_100', 'active', 'shows_100', 'lifetime'),
    ('shows_250', 'active', 'shows_250', 'lifetime'),
    ('diverse_taste_5', 'active', 'diverse_taste_5', 'lifetime'),
    ('diverse_taste', 'active', 'diverse_taste', 'lifetime'),
    ('diverse_taste_50', 'active', 'diverse_taste_50', 'lifetime'),
    ('diverse_taste_100', 'active', 'diverse_taste_100', 'lifetime'),
    ('diverse_taste_250', 'active', 'diverse_taste_250', 'lifetime'),
    ('diverse_taste_500', 'active', 'diverse_taste_500', 'lifetime'),
    ('diverse_taste_1000', 'active', 'diverse_taste_1000', 'lifetime'),
    ('venue_explorer', 'active', 'venue_explorer', 'lifetime'),
    ('venue_collector', 'active', 'venue_collector', 'lifetime'),
    ('venue_master', 'active', 'venue_master', 'lifetime'),
    ('venues_100', 'active', 'venues_100', 'lifetime'),
    ('yearly_warrior', 'active', 'yearly_warrior', 'year'),
    ('artist_devotee', 'active', 'artist_devotee', 'lifetime'),
    ('artist_fan', 'active', 'artist_fan', 'year'),
    ('headliner_collector', 'active', 'headliner_collector', 'year'),
    ('local_champion', 'active', 'local_champion', 'year'),
    ('then_and_now', 'active', 'then_and_now', 'lifetime'),
    ('moved_up', 'active', 'moved_up', 'lifetime'),
    ('venue_regular', 'active', 'venue_regular', 'year'),
    ('city_hopper', 'active', 'city_hopper', 'year'),
    ('home_turf', 'active', 'home_turf', 'year'),
    ('cities_5', 'active', 'cities_5', 'lifetime'),
    ('cities_10', 'active', 'cities_10', 'lifetime'),
    ('festival_debut', 'active', 'festival_debut', 'lifetime'),
    ('festival_finisher', 'active', 'festival_finisher', 'year'),
    ('on_the_road', 'active', 'on_the_road', 'year'),
    ('back_to_back_v2', 'active', 'back_to_back', 'year'),
    ('three_in_a_week_v2', 'active', 'three_in_a_week', 'year'),
    ('weekend_warrior', 'active', 'weekend_warrior', 'year'),
    ('monthly_streak_3', 'active', 'monthly_streak_3', 'year'),
    ('night_owl', 'active', 'night_owl', 'year'),
    ('early_bird_v2', 'active', 'early_bird', 'year'),
    ('doubleheader', 'active', 'doubleheader', 'year'),
    ('marathon', 'active', 'marathon', 'year'),
    ('twelve_months', 'active', 'twelve_months', 'year'),
    ('new_years_eve', 'active', 'new_years_eve', 'year'),
    ('dynamic_duo', 'active', 'dynamic_duo', 'lifetime'),
    ('inseparable', 'active', 'inseparable', 'lifetime'),
    ('the_crew', 'active', 'the_crew', 'lifetime'),
    ('solo_adventurer', 'active', 'solo_adventurer', 'year'),
    ('squad_goals', 'active', 'squad_goals', 'year'),
    ('social_butterfly', 'active', 'social_butterfly', 'year'),
    ('first_merch', 'active', 'first_merch', 'lifetime'),
    ('merch_10', 'active', 'merch_10', 'lifetime'),
    ('merch_25', 'active', 'merch_25', 'lifetime'),
    ('merch_50', 'active', 'merch_50', 'lifetime'),
    ('merch_signed', 'active', 'merch_signed', 'lifetime'),
    ('merch_signed_5', 'active', 'merch_signed_5', 'lifetime'),
    ('merch_artist_variety', 'active', 'merch_artist_variety', 'lifetime'),
    ('merch_artist_variety_10', 'active', 'merch_artist_variety_10', 'lifetime'),
    ('merch_limited', 'active', 'merch_limited', 'lifetime'),
    ('merch_custom', 'active', 'merch_custom', 'lifetime'),
    ('back_to_back', 'superseded', 'back_to_back', 'year'),
    ('three_in_a_week', 'superseded', 'three_in_a_week', 'year'),
    ('early_bird', 'superseded', 'early_bird', 'year'),
    ('merch_category_variety', 'retired', 'merch_category_variety', null),
    ('merch_big_spender', 'retired', 'merch_big_spender', null),
    ('merch_whale', 'retired', 'merch_whale', null),
    ('merch_yearly_5', 'retired', 'merch_yearly_5', null),
    ('merch_show_linked', 'retired', 'merch_show_linked', null),
    ('big_spender', 'retired', 'big_spender', null),
    ('cost_tracker', 'retired', 'cost_tracker', null)
$$;
comment on function private.badge_registry() is
  'Built-in badge keys (MIG-040): active, superseded or retired, with lineage and scope. Mirrors lib/achievements/catalogue.ts.';

-- Awards an Artists Seen correction can remove, besides secret attendance awards (MAINT-09, extended by MAINT-12).
create function private.artist_dependent_badge(p_key text) returns boolean
language sql immutable parallel safe set search_path = ''
as $$
  select coalesce(p_key ~ '^(diverse_taste(_[0-9]+)?|artist_devotee|artist_fan|headliner_collector|local_champion|then_and_now|moved_up)$', false)
$$;

-- The merchandise companion of secret definition secret_<name> is secret_merch_<name>.
create function private.secret_twin_key(p_key text) returns text
language sql immutable parallel safe set search_path = ''
as $$
  select 'secret_merch_' || substr(p_key, 8)
$$;

-- Secret definitions -------------------------------------------------------------------------------------------------
alter table public.secret_badge_definitions
  add column archived_at timestamptz,
  add column first_awarded_at timestamptz;
comment on column public.secret_badge_definitions.archived_at is
  'Set while archived: no new awards for the key or its merch twin; earned awards stay visible (MIG-040).';
comment on column public.secret_badge_definitions.first_awarded_at is
  'When the key or its merch twin was first awarded. Never cleared: artist and scope stay locked (MIG-040).';

update public.secret_badge_definitions d
   set first_awarded_at = (select min(b.unlocked_at) from public.user_badges b
                            where b.badge_key in (d.key, private.secret_twin_key(d.key)))
 where exists (select 1 from public.user_badges b where b.badge_key in (d.key, private.secret_twin_key(d.key)));

create function private.secret_badge_lifecycle() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_used boolean;
begin
  if tg_op = 'INSERT' then
    if new.key !~ '^secret_[a-z0-9]+(_[a-z0-9]+)*$' or new.key ~ '^secret_merch_' then
      raise exception using errcode = '22023',
        message = 'A secret achievement key is secret_ and lowercase words, and cannot start with secret_merch_.';
    end if;
    if new.scope is null or new.scope not in ('lifetime', 'year') then
      raise exception using errcode = '22023', message = 'A secret achievement is lifetime or yearly.';
    end if;
    if exists (select 1 from public.secret_badge_definitions d
                where d.key = private.secret_twin_key(new.key) or private.secret_twin_key(d.key) = new.key) then
      raise exception using errcode = '23505', message = 'secret_key_collision';
    end if;
    if exists (select 1 from public.user_badges b where b.badge_key in (new.key, private.secret_twin_key(new.key))) then
      raise exception using errcode = '23505', message = 'secret_key_reserved';
    end if;
    new.first_awarded_at := null;
    return new;
  end if;

  v_used := old.first_awarded_at is not null
    or exists (select 1 from public.user_badges b where b.badge_key in (old.key, private.secret_twin_key(old.key)));
  if tg_op = 'DELETE' then
    if v_used then
      raise exception using errcode = '23514', message = 'secret_badge_awarded';
    end if;
    return old;
  end if;

  if new.id is distinct from old.id or new.key is distinct from old.key then
    raise exception using errcode = '22023', message = 'The key of a secret achievement never changes.';
  end if;
  if new.scope is null or new.scope not in ('lifetime', 'year') then
    raise exception using errcode = '22023', message = 'A secret achievement is lifetime or yearly.';
  end if;
  if v_used and (new.spotify_id is distinct from old.spotify_id or new.scope is distinct from old.scope) then
    raise exception using errcode = '23514', message = 'secret_badge_locked';
  end if;
  if new.first_awarded_at is distinct from old.first_awarded_at
     and (old.first_awarded_at is not null or new.first_awarded_at is null or not v_used) then
    raise exception using errcode = '22023', message = 'The first award date of a secret achievement is permanent.';
  end if;
  return new;
end;
$$;
create trigger secret_badge_lifecycle before insert or update or delete on public.secret_badge_definitions
  for each row execute function private.secret_badge_lifecycle();

-- Any award of the key or its twin, from any writer (including the legacy claim), locks the definition for good.
create function private.stamp_secret_first_award() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.badge_key like 'secret\_%' then
    update public.secret_badge_definitions d set first_awarded_at = new.unlocked_at
     where d.first_awarded_at is null and new.badge_key in (d.key, private.secret_twin_key(d.key));
  end if;
  return null;
end;
$$;
create trigger stamp_secret_first_award after insert or update of badge_key on public.user_badges
  for each row execute function private.stamp_secret_first_award();

-- Eligibility inputs -------------------------------------------------------------------------------------------------
create trigger badge_input_changed before insert or update or delete or truncate on public.show_series
  for each statement execute function private.bump_badge_input_epoch();
create trigger badge_input_changed before insert or update or delete or truncate on public.venues
  for each statement execute function private.bump_badge_input_epoch();

-- The evaluator reads group type and venue city with the secret key (the MIG-033 lesson: no grant, no input).
grant select (id, type) on public.show_series to service_role;
grant select (id, city) on public.venues to service_role;

-- Award writer -------------------------------------------------------------------------------------------------------
-- The rows of a proposal that may be written, in proposal order, with their lineage and the scope they require.
create function private.allowed_awards(p_awards jsonb)
returns table (ord bigint, badge_key text, scope_year integer, metadata jsonb, lineage text, scope text)
language sql stable set search_path = ''
as $$
  with incoming as (
    select a.ord, a.value ->> 'badge_key' as badge_key, (a.value ->> 'scope_year')::integer as scope_year,
           a.value -> 'metadata' as metadata
      from jsonb_array_elements(p_awards) with ordinality as a(value, ord)
  )
  select i.ord, i.badge_key, i.scope_year, i.metadata, r.lineage, r.scope
    from incoming i join private.badge_registry() r on r.key = i.badge_key and r.status = 'active'
  union all
  select i.ord, i.badge_key, i.scope_year, i.metadata, d.key, d.scope
    from incoming i join public.secret_badge_definitions d on d.key = i.badge_key and d.archived_at is null
  union all
  select i.ord, i.badge_key, i.scope_year, i.metadata, private.secret_twin_key(d.key), 'lifetime'
    from incoming i join public.secret_badge_definitions d
      on private.secret_twin_key(d.key) = i.badge_key and d.archived_at is null
$$;

-- False: an input changed during evaluation. Read again before trying to insert. Existing awards are never rewritten.
create or replace function public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  v_epoch text;
  v_at timestamptz;
begin
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Badges are awarded to members only.';
  end if;
  if p_awards is null or jsonb_typeof(p_awards) <> 'array' then
    raise exception using errcode = '22023', message = 'The awards must be a list.';
  end if;
  if jsonb_array_length(p_awards) > 1000 then
    raise exception using errcode = '22023', message = 'At most 1000 awards can be written at once.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_awards) a where jsonb_typeof(a.value) <> 'object') then
    raise exception using errcode = '22023', message = 'Each award must be an object.';
  end if;
  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  if v_epoch is distinct from p_badge_epoch then
    return false;
  end if;
  if exists (select 1 from private.allowed_awards(p_awards) a
              where (a.scope = 'year') <> (a.scope_year is not null)
                 or a.scope_year not between 1900 and 2999) then
    raise exception using errcode = '22023', message = 'An award has the wrong scope for its achievement.';
  end if;
  v_at := clock_timestamp();
  insert into public.user_badges (user_id, badge_key, scope_year, metadata, unlocked_at)
    select p_user, x.badge_key, x.scope_year, x.metadata, v_at
      from (select distinct on (a.lineage, coalesce(a.scope_year, 0)) a.*
              from private.allowed_awards(p_awards) a
             order by a.lineage, coalesce(a.scope_year, 0), a.ord) x
     where not exists (
       select 1 from public.user_badges b
        where b.user_id = p_user and coalesce(b.scope_year, 0) = coalesce(x.scope_year, 0)
          and (b.badge_key = x.badge_key
               or b.badge_key in (select r.key from private.badge_registry() r where r.lineage = x.lineage)))
    on conflict do nothing;
  return true;
end;
$$;
revoke all on function public.award_badges(uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.award_badges(uuid, text, jsonb) to service_role;

-- Community projection -----------------------------------------------------------------------------------------------
create or replace function public.member_badges(p_member uuid)
returns table (
  badge_key text,
  scope_year integer,
  unlocked_at timestamptz,
  secret_kind text,
  secret_name text,
  secret_description text,
  secret_image_url text
)
language sql
stable
security definer
set search_path = ''
as $$
  with earned as (
    select b.badge_key, b.scope_year, b.unlocked_at, b.metadata
    from public.user_badges b
    where (select private.is_member())
      and b.user_id = p_member
      and exists (select 1 from public.profiles p where p.id = p_member)
  )
  select e.badge_key, e.scope_year, e.unlocked_at, null::text, null::text, null::text, null::text
  from earned e
  where e.badge_key in (select r.key from private.badge_registry() r where r.status in ('active', 'superseded'))
  union all
  select e.badge_key, e.scope_year, e.unlocked_at, 'artist', d.name, d.description, coalesce(d.image_url, e.metadata ->> 'image_url')
  from earned e
  join public.secret_badge_definitions d
    on d.key = e.badge_key and (d.scope = 'year') = (e.scope_year is not null)
  union all
  select e.badge_key, e.scope_year, e.unlocked_at, 'merch', d.name, d.description, coalesce(d.image_url, e.metadata ->> 'image_url')
  from earned e
  join public.secret_badge_definitions d
    on e.badge_key = private.secret_twin_key(d.key) and e.scope_year is null
  order by 3 desc, 1, 2 nulls first;
$$;
comment on function public.member_badges(uuid) is
  'Community badge projection (MIG-026, revised by MIG-031 and MIG-040): one member''s earned active and superseded registry badges and earned secret badges (archived included) with their display fields. Retired and financial keys and locked secret badges are never returned.';
revoke all on function public.member_badges(uuid) from public, anon, authenticated, service_role;
grant execute on function public.member_badges(uuid) to authenticated;

-- Attendance selection: the MIG-035 body with the artist-dependent set moved to one function -------------------------
create or replace function public.save_attendance_selection(
  p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[],
  p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamptz, p_revoke jsonb)
returns bigint
language plpgsql security definer set search_path = ''
as $$
declare
  v_version bigint;
  v_epoch text;
  v_now timestamptz;
  v_revision integer;
  v_starts timestamptz;
  v_stored uuid[];
  v_wanted uuid[];
begin
  if p_user is null or p_show_id is null or p_custom is null then
    raise exception using errcode = '22023', message = 'The attendance selection is incomplete.';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Only members can customize attendance.';
  end if;
  if cardinality(coalesce(p_entry_ids, '{}')) > 200 then
    raise exception using errcode = '22023', message = 'A selection can list at most 200 artists.';
  end if;

  select epoch::text into strict v_epoch from private.badge_input_epoch where singleton for update;
  v_now := clock_timestamp();
  select coalesce((select m.version from public.member_attendance_state m where m.user_id = p_user), 0) into v_version;
  select s.lineup_revision, s.date_time into v_revision, v_starts from public.shows s where s.id = p_show_id;
  if not found then
    raise exception using errcode = 'P0002', message = 'Show not found.';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}') into v_wanted
    from unnest(case when p_custom then coalesce(p_entry_ids, '{}') else '{}' end) as x;
  select coalesce(array_agg(a.entry_id order by a.entry_id), '{}') into v_stored
    from public.show_attendance_entries a where a.user_id = p_user and a.show_id = p_show_id;
  if p_custom = exists (select 1 from public.show_attendance_selections x
                         where x.user_id = p_user and x.show_id = p_show_id)
     and v_wanted = v_stored then
    return v_version;
  end if;

  if v_version is distinct from p_state_version then
    raise exception using errcode = 'PT409', message = 'attendance_changed';
  end if;
  if v_revision is distinct from p_lineup_revision then
    raise exception using errcode = 'PT409', message = 'lineup_changed';
  end if;
  if v_epoch is distinct from p_badge_epoch or p_evaluated_at is null
     or (coalesce(p_revoke, '[]'::jsonb) <> '[]'::jsonb and (
       p_evaluated_at > v_now or exists (
         select 1 from public.rsvps r join public.shows s on s.id = r.show_id
          where r.user_id = p_user and r.status = 'going'
            and s.date_time >= p_evaluated_at and s.date_time < v_now
       )
     )) then
    raise exception using errcode = 'PT409', message = 'badges_changed';
  end if;
  if not (v_starts < v_now and exists (select 1 from public.rsvps r
            where r.show_id = p_show_id and r.user_id = p_user and r.status = 'going')) then
    raise exception using errcode = '22023', message = 'Only a past show you marked Going can be customized.';
  end if;

  if p_custom then
    insert into public.show_attendance_selections (user_id, show_id, reviewed_revision)
      values (p_user, p_show_id, v_revision)
      on conflict (user_id, show_id) do update set reviewed_revision = excluded.reviewed_revision, updated_at = now();
    delete from public.show_attendance_entries e where e.user_id = p_user and e.show_id = p_show_id;
    insert into public.show_attendance_entries (user_id, show_id, entry_id)
      select p_user, p_show_id, x from unnest(v_wanted) as x;
  else
    delete from public.show_attendance_selections x where x.user_id = p_user and x.show_id = p_show_id;
  end if;

  -- Only artist-dependent awards can ever be removed here, archived secret definitions included (R-10).
  delete from public.user_badges b
   using jsonb_to_recordset(coalesce(p_revoke, '[]'::jsonb)) as r(badge_key text, scope_year integer)
   where b.user_id = p_user and b.badge_key = r.badge_key and coalesce(b.scope_year, 0) = coalesce(r.scope_year, 0)
     and (private.artist_dependent_badge(b.badge_key)
          or exists (select 1 from public.secret_badge_definitions d where d.key = b.badge_key));

  insert into public.member_attendance_state as m (user_id, version) values (p_user, 1)
    on conflict (user_id) do update set version = m.version + 1 returning version into v_version;
  return v_version;
end;
$$;
revoke all on function public.save_attendance_selection(uuid, uuid, boolean, uuid[], integer, bigint, text, timestamptz, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.save_attendance_selection(uuid, uuid, boolean, uuid[], integer, bigint, text, timestamptz, jsonb)
  to service_role;

-- Unlock notifications -----------------------------------------------------------------------------------------------
alter table public.member_preferences add column badges_acknowledged_through timestamptz;
comment on column public.member_preferences.badges_acknowledged_through is
  'Newest award recorded time already delivered as an unlock notification (MIG-040). Null: none delivered yet.';

-- Delivers the caller's unseen awards once, across every tab and device, and moves the watermark to the newest of them.
-- Unseen: recorded after the watermark by the version 1 evaluator outside a backfill, for a key that is shown (active,
-- superseded, or an existing secret definition or its twin). History and imports carry no version 1 metadata, so a
-- null watermark never floods. The epoch lock waits for award writers in flight: each holds it until it commits and
-- dates its rows while holding it, so no award can later appear behind the new watermark.
-- SECURITY DEFINER: it takes the private epoch lock and reads the earned secrets' display fields, which members cannot
-- read. It acts only for auth.uid(), and only for members.
create function public.claim_badge_notifications() returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_user uuid := (select auth.uid());
  v_through timestamptz;
  v_items jsonb;
  v_newest timestamptz;
begin
  if v_user is null or not (select private.is_member()) then
    raise exception using errcode = '42501', message = 'Only members have achievements.';
  end if;
  perform 1 from private.badge_input_epoch e where e.singleton for share;
  insert into public.member_preferences (user_id) values (v_user) on conflict (user_id) do nothing;
  select m.badges_acknowledged_through into v_through
    from public.member_preferences m where m.user_id = v_user for update;

  with unseen as (
    select b.badge_key, b.scope_year, b.unlocked_at, b.metadata ->> 'achievedOn' as achieved_on,
           b.metadata ->> 'image_url' as recorded_image
      from public.user_badges b
     where b.user_id = v_user
       and b.unlocked_at > coalesce(v_through, '-infinity'::timestamptz)
       and b.metadata ->> 'v' = '1'
       and coalesce(b.metadata ->> 'origin', '') <> 'backfill'
  ), shown as (
    select u.*, null::text as secret_kind, null::text as secret_name, null::text as secret_image_url
      from unseen u
     where u.badge_key in (select r.key from private.badge_registry() r where r.status in ('active', 'superseded'))
    union all
    select u.*, 'artist', d.name, coalesce(d.image_url, u.recorded_image)
      from unseen u join public.secret_badge_definitions d on d.key = u.badge_key
    union all
    select u.*, 'merch', d.name, coalesce(d.image_url, u.recorded_image)
      from unseen u join public.secret_badge_definitions d on private.secret_twin_key(d.key) = u.badge_key
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'badge_key', s.badge_key, 'scope_year', s.scope_year, 'unlocked_at', s.unlocked_at,
           'achieved_on', s.achieved_on, 'secret_kind', s.secret_kind, 'secret_name', s.secret_name,
           'secret_image_url', s.secret_image_url))
           order by s.unlocked_at, s.badge_key, s.scope_year), '[]'::jsonb),
         max(s.unlocked_at)
    into v_items, v_newest
    from shown s;

  if v_newest is not null then
    update public.member_preferences m set badges_acknowledged_through = v_newest where m.user_id = v_user;
  end if;
  return jsonb_build_object('items', v_items, 'through', coalesce(v_newest, v_through));
end;
$$;
revoke all on function public.claim_badge_notifications() from public, anon, authenticated, service_role;
grant execute on function public.claim_badge_notifications() to authenticated;

-- Audit (MIG-039 extension) ------------------------------------------------------------------------------------------
alter table private.audit_changes drop constraint audit_changes_entity_type;
alter table private.audit_changes add constraint audit_changes_entity_type
  check (entity_type in ('show', 'lineup', 'group', 'artist', 'venue', 'secret_badge', 'badge_backfill'));

create or replace function private.audit_rules() returns table (table_name text, column_name text, rule text)
language sql immutable set search_path = ''
as $$
  values
    ('shows', 'id', 'excluded'), ('shows', 'title', 'value'), ('shows', 'date_time', 'value'), ('shows', 'time_local', 'value'),
    ('shows', 'venue', 'value'), ('shows', 'city', 'value'), ('shows', 'venue_id', 'venue'), ('shows', 'series_id', 'group'),
    ('shows', 'ticket_provider', 'value'), ('shows', 'ticket_url', 'link'), ('shows', 'spotify_url', 'link'),
    ('shows', 'apple_music_url', 'link'), ('shows', 'google_photos_url', 'host'), ('shows', 'poster_url', 'image'),
    ('shows', 'notes', 'presence'), ('shows', 'show_artists', 'excluded'), ('shows', 'lineup_revision', 'excluded'),
    ('shows', 'created_at', 'excluded'),
    ('show_series', 'id', 'excluded'), ('show_series', 'name', 'value'), ('show_series', 'type', 'value'),
    ('show_series', 'description', 'value'), ('show_series', 'artwork_url', 'image'), ('show_series', 'created_at', 'excluded'),
    ('artists', 'id', 'excluded'), ('artists', 'artist_name', 'value'), ('artists', 'disambiguation', 'value'),
    ('artists', 'spotify_id', 'value'), ('artists', 'spotify_url', 'link'), ('artists', 'image_url', 'image'),
    ('artists', 'is_active', 'value'), ('artists', 'genres', 'excluded'), ('artists', 'popularity', 'excluded'),
    ('artists', 'followers_count', 'excluded'), ('artists', 'last_checked', 'excluded'), ('artists', 'created_by', 'excluded'),
    ('artists', 'created_at', 'excluded'),
    ('venues', 'id', 'excluded'), ('venues', 'name', 'value'), ('venues', 'city', 'value'), ('venues', 'address', 'value'),
    ('venues', 'image_url', 'image'), ('venues', 'created_at', 'excluded'),
    ('show_lineup', 'id', 'value'), ('show_lineup', 'billed_name', 'value'), ('show_lineup', 'billing', 'value'),
    ('show_lineup', 'artist_id', 'value'), ('show_lineup', 'show_id', 'excluded'), ('show_lineup', 'slot', 'excluded'),
    ('show_lineup', 'added_revision', 'excluded'),
    ('secret_badge_definitions', 'id', 'excluded'), ('secret_badge_definitions', 'key', 'excluded'),
    ('secret_badge_definitions', 'spotify_id', 'value'), ('secret_badge_definitions', 'name', 'value'),
    ('secret_badge_definitions', 'description', 'presence'), ('secret_badge_definitions', 'image_url', 'image'),
    ('secret_badge_definitions', 'created_at', 'excluded'), ('secret_badge_definitions', 'scope', 'value'),
    ('secret_badge_definitions', 'archived_at', 'value'), ('secret_badge_definitions', 'first_awarded_at', 'excluded')
$$;
revoke all on function private.audit_rules() from public, anon, authenticated, service_role;

-- The MIG-039 body with one more record type.
create or replace function private.audit_row() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_type text := case tg_table_name when 'shows' then 'show' when 'show_series' then 'group'
    when 'artists' then 'artist' when 'secret_badge_definitions' then 'secret_badge' else 'venue' end;
  v_label text := case tg_table_name when 'shows' then 'title' when 'artists' then 'artist_name' else 'name' end;
  v_operation text := case tg_op when 'INSERT' then 'created' when 'UPDATE' then 'updated' else 'deleted' end;
  v_old jsonb := '{}'::jsonb;
  v_new jsonb := '{}'::jsonb;
  v_row jsonb;
  v_changes jsonb := '{}'::jsonb;
  v_rule record;
  v_from jsonb;
  v_to jsonb;
begin
  if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;
  v_row := case when tg_op = 'DELETE' then v_old else v_new end;

  for v_rule in select r.column_name, r.rule from private.audit_rules() r
                 where r.table_name = tg_table_name and r.rule <> 'excluded' loop
    v_from := nullif(nullif(v_old -> v_rule.column_name, 'null'::jsonb), '""'::jsonb);
    v_to := nullif(nullif(v_new -> v_rule.column_name, 'null'::jsonb), '""'::jsonb);
    continue when v_from is not distinct from v_to;
    v_changes := v_changes || jsonb_build_object(v_rule.column_name, private.audit_change(v_rule.rule, v_from, v_to));
  end loop;

  if (tg_op <> 'UPDATE' or v_changes <> '{}'::jsonb) and not private.audit_count_import(tg_table_name, v_operation) then
    insert into private.audit_changes as c (event_id, entity_type, entity_id, entity_label, entity_detail, operation, changes)
    values (private.audit_event(), v_type, (v_row ->> 'id')::uuid, coalesce(nullif(v_row ->> v_label, ''), 'Untitled'),
            case when v_type = 'show' then private.audit_date((v_row ->> 'date_time')::timestamptz) end,
            v_operation, v_changes)
    on conflict (event_id, entity_type, entity_id) do update set
      entity_label = excluded.entity_label,
      entity_detail = excluded.entity_detail,
      operation = case when c.operation = 'created' and excluded.operation <> 'deleted' then 'created' else excluded.operation end,
      changes = private.audit_merge(c.changes, excluded.changes);
  end if;

  -- Deletions are recorded before the row goes, so names are still there for the records its removal changes.
  if tg_op = 'DELETE' then return old; end if;
  return null;
end;
$$;
revoke all on function private.audit_row() from public, anon, authenticated, service_role;

create trigger audit_write after insert or update on public.secret_badge_definitions
  for each row execute function private.audit_row();
create trigger audit_delete before delete on public.secret_badge_definitions
  for each row execute function private.audit_row();

-- One counts-only event per backfill run. The actor is resolved as for every audited write (x-audit-actor or System).
create function public.record_badge_backfill(p_summary jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_members integer;
  v_failures integer;
  v_awards integer;
begin
  if p_summary is null or jsonb_typeof(p_summary) <> 'object'
     or coalesce(jsonb_typeof(p_summary -> 'members'), '') <> 'number'
     or coalesce(jsonb_typeof(p_summary -> 'failures'), '') <> 'number'
     or coalesce(jsonb_typeof(p_summary -> 'awards'), '') <> 'number' then
    raise exception using errcode = '22023', message = 'A backfill summary has members, failures and awards counts.';
  end if;
  v_members := (p_summary ->> 'members')::integer;
  v_failures := (p_summary ->> 'failures')::integer;
  v_awards := (p_summary ->> 'awards')::integer;
  if least(v_members, v_failures, v_awards) < 0 then
    raise exception using errcode = '22023', message = 'Backfill counts cannot be negative.';
  end if;
  insert into private.audit_changes (event_id, entity_type, entity_id, entity_label, operation, changes)
  values (private.audit_event(), 'badge_backfill', gen_random_uuid(), 'Badge backfill', 'created',
          jsonb_build_object('members', jsonb_build_object('to', v_members),
                             'failures', jsonb_build_object('to', v_failures),
                             'awards', jsonb_build_object('to', v_awards)));
end;
$$;

revoke all on function private.badge_registry() from public, anon, authenticated, service_role;
revoke all on function private.artist_dependent_badge(text) from public, anon, authenticated, service_role;
revoke all on function private.secret_twin_key(text) from public, anon, authenticated, service_role;
revoke all on function private.secret_badge_lifecycle() from public, anon, authenticated, service_role;
revoke all on function private.stamp_secret_first_award() from public, anon, authenticated, service_role;
revoke all on function private.allowed_awards(jsonb) from public, anon, authenticated, service_role;
revoke all on function public.record_badge_backfill(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.record_badge_backfill(jsonb) to service_role;

commit;
