-- MIG-103 (V2.2): the badge registry gains the country achievements (Around the World: 2, 3, 4 and 5 different countries).
-- private.badge_registry() is replaced with its complete list from MIG-097 plus countries_2, countries_3, countries_4 and countries_5; it mirrors
-- lib/achievements/catalogue.ts. The signature, ownership, grants and comment are unchanged. No row is written: members earn the tiers, for past shows
-- too, through the ordinary evaluation (public.award_badges), which drops the new keys until this is applied. Additive.
begin;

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
    ('countries_2', 'active', 'countries_2', 'lifetime'),
    ('countries_3', 'active', 'countries_3', 'lifetime'),
    ('countries_4', 'active', 'countries_4', 'lifetime'),
    ('countries_5', 'active', 'countries_5', 'lifetime'),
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
