-- MIG-097 (WS-K, FT-0329): Explore Show Tracker. A member's own progress through the published guides, the dismissal of the Home
-- entry, the one permanent Show Tracker Expert award, and the aggregate counts for administrators. Additive.
-- The catalog itself is a file in the application repository; nothing about it is stored here except which guide a member opened.
begin;

-- Badge evaluation (service_role) reads a venue's place with the same city identity as Goals and the Passport; the baseline gave it id and city only.
grant select (region, country) on table public.venues to service_role;

create table public.explore_progress (
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  guide_key   text not null,
  revision    integer not null,
  explored_at timestamp with time zone not null default now(),
  constraint explore_progress_pkey primary key (user_id, guide_key),
  constraint explore_progress_key check (guide_key ~ '^[a-z0-9][a-z0-9-]{0,59}$'),
  constraint explore_progress_revision check (revision between 1 and 1000)
);
comment on table public.explore_progress is
  'Which Explore guide a member opened, and at which revision of the guide (WS-K, FT-0329). Own rows only: no administrator exception. Written by the member session when a guide page has rendered.';

-- A revision only moves forward; an older or equal one changes nothing. A newer revision restamps the time.
create function private.explore_progress_guard() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.revision <= old.revision then
      new.revision := old.revision;
      new.explored_at := old.explored_at;
    else
      new.explored_at := now();
    end if;
    new.user_id := old.user_id;
    new.guide_key := old.guide_key;
  end if;
  return new;
end;
$$;
revoke all on function private.explore_progress_guard() from public, anon, authenticated, service_role;
create trigger explore_progress_guard before update on public.explore_progress
  for each row execute function private.explore_progress_guard();

alter table public.explore_progress enable row level security;
revoke all on table public.explore_progress from public, anon, authenticated, service_role;
grant select on table public.explore_progress to authenticated;
grant insert (guide_key, revision), update (revision) on table public.explore_progress to authenticated;
create policy explore_progress_select_own on public.explore_progress
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy explore_progress_insert_own on public.explore_progress
  for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy explore_progress_update_own on public.explore_progress
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));

-- The member closed the Home entry for good (like the account checklist, kept on the account, not in the browser).
create table public.explore_home_dismissal (
  user_id      uuid not null default auth.uid() references auth.users (id) on delete cascade,
  dismissed_at timestamp with time zone not null default now(),
  constraint explore_home_dismissal_pkey primary key (user_id)
);
alter table public.explore_home_dismissal enable row level security;
revoke all on table public.explore_home_dismissal from public, anon, authenticated, service_role;
grant select on table public.explore_home_dismissal to authenticated;
grant insert (dismissed_at) on table public.explore_home_dismissal to authenticated;
create policy explore_home_dismissal_select_own on public.explore_home_dismissal
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy explore_home_dismissal_insert_own on public.explore_home_dismissal
  for insert to authenticated with check (user_id = (select auth.uid()) and (select private.is_member()));

-- The registry gains the one permanent achievement (mirrors lib/achievements/catalogue.ts). It is awarded only by the function below.
create or replace function private.badge_registry() returns table (key text, status text, lineage text, scope text)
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
    ('show_tracker_expert', 'active', 'show_tracker_expert', 'lifetime'),
    ('merch_category_variety', 'retired', 'merch_category_variety', null),
    ('merch_big_spender', 'retired', 'merch_big_spender', null),
    ('merch_whale', 'retired', 'merch_whale', null),
    ('merch_yearly_5', 'retired', 'merch_yearly_5', null),
    ('merch_show_linked', 'retired', 'merch_show_linked', null),
    ('big_spender', 'retired', 'big_spender', null),
    ('cost_tracker', 'retired', 'cost_tracker', null)
$$;

-- Show Tracker Expert. Called by the server only (service role), after it computed the member's eligible guides from the catalog.
-- It verifies against the member's own stored progress that every listed guide was opened at (at least) its current revision,
-- refuses an empty list (an empty catalog never awards), and inserts the award once. It never removes or rewrites an award.
create function public.award_show_tracker_expert(p_user uuid, p_guides jsonb) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
  v_done integer;
begin
  if p_user is null or not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception using errcode = '42501', message = 'Achievements are awarded to members only.';
  end if;
  if p_guides is null or jsonb_typeof(p_guides) <> 'array' or jsonb_array_length(p_guides) > 500
     or exists (select 1 from jsonb_array_elements(p_guides) g where jsonb_typeof(g.value) <> 'object') then
    raise exception using errcode = '22023', message = 'The guides must be a list of objects.';
  end if;
  v_count := jsonb_array_length(p_guides);
  if v_count = 0 then
    return 'empty';
  end if;
  if exists (select 1 from public.user_badges b where b.user_id = p_user and b.badge_key = 'show_tracker_expert') then
    return 'already';
  end if;
  select count(*)::integer into v_done
    from jsonb_array_elements(p_guides) g
    join public.explore_progress e on e.user_id = p_user and e.guide_key = g.value ->> 'key'
     and e.revision >= coalesce((g.value ->> 'revision')::integer, 1);
  if v_done <> v_count then
    return 'incomplete';
  end if;
  insert into public.user_badges (user_id, badge_key, scope_year, metadata, unlocked_at)
    values (p_user, 'show_tracker_expert', null,
            jsonb_build_object('v', 1, 'rule', 'show_tracker_expert@1', 'achievedOn', to_char(now() at time zone 'America/New_York', 'YYYY-MM-DD')),
            clock_timestamp())
    on conflict do nothing;
  return 'awarded';
end;
$$;
revoke all on function public.award_show_tracker_expert(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.award_show_tracker_expert(uuid, jsonb) to service_role;

-- Administrators see how many members opened each guide, never who. A count under five is not shown as a number.
create function public.admin_explore_counts() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (select private.is_admin()) then
    raise exception using errcode = '42501', message = 'Only administrators can read Explore counts.';
  end if;
  return jsonb_build_object(
    'members', (select count(*)::integer from public.profiles),
    'guides', coalesce((
      select jsonb_agg(jsonb_build_object('key', c.guide_key, 'revision', c.revision, 'members', case when c.n >= 5 then c.n else null end) order by c.guide_key)
        from (select e.guide_key, e.revision, count(*)::integer as n from public.explore_progress e group by e.guide_key, e.revision) c), '[]'::jsonb));
end;
$$;
revoke all on function public.admin_explore_counts() from public, anon, authenticated, service_role;
grant execute on function public.admin_explore_counts() to authenticated;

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
