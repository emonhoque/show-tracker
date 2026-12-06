-- Phase 6A (MIG-026): community member profiles.
--
-- Privacy model (owner-approved, combined authorization): another authenticated member may see a member's display
-- name, username, avatar, biography, attendance history and statistics, upcoming Going and Maybe shows, and unlocked
-- non-secret badges. Everything else stays private: email and authentication data, expenses and spending, private
-- ticket details and question history, secret badges, administration data.
--
--   profiles.bio                 optional plain text, at most 280 characters, written only by the account owner (the
--                                existing profiles_update_own policy). Members already read profiles (baseline), so
--                                the new column is community-readable like display_name.
--   public.member_badges(uuid)   the approved badge projection. user_badges stays owner-only (MIG-019, B-22): its
--                                policy, grants and rows are untouched. This SECURITY DEFINER function returns ONLY
--                                badge_key, scope_year and unlocked_at of one member's earned rows whose key is on the
--                                explicit allowlist below. It never returns metadata, never returns a secret badge
--                                (keys outside the registry, including every secret_* key), and never returns the two
--                                spend-threshold badges (merch_big_spender, merch_whale), which would disclose
--                                financial information. Unclaimed legacy rows (user_id NULL) are never returned. The
--                                caller must be a member; the target must have a profile. Executable by authenticated
--                                only, empty search_path. A new public badge needs a migration that extends the list.
--
-- Attendance, upcoming plans and statistics need no new access: RSVPs, shows, lineups and venues are already
-- member-readable, and the application reads them with the member's session.
--
-- Rollout: apply before deploying the application. Recovery (forward): drop the function and the column.

begin;

alter table public.profiles add column bio text;
alter table public.profiles add constraint profiles_bio_length
  check (bio is null or (char_length(bio) between 1 and 280 and bio !~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F]'));
comment on column public.profiles.bio is
  'Optional plain-text biography (at most 280 characters) shown on the member''s community profile.';

grant update (bio) on public.profiles to authenticated;

create function public.member_badges(p_member uuid)
returns table (badge_key text, scope_year integer, unlocked_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select b.badge_key, b.scope_year, b.unlocked_at
  from public.user_badges b
  where (select private.is_member())
    and b.user_id = p_member
    and exists (select 1 from public.profiles p where p.id = p_member)
    and b.badge_key = any (array[
      'first_show', 'shows_5', 'shows_10', 'shows_25', 'shows_50', 'shows_100',
      'venue_explorer', 'venue_collector', 'venue_master',
      'artist_devotee', 'diverse_taste_5', 'diverse_taste', 'diverse_taste_50', 'diverse_taste_100', 'diverse_taste_250', 'diverse_taste_500',
      'dynamic_duo', 'inseparable', 'the_crew',
      'yearly_warrior', 'back_to_back', 'three_in_a_week', 'weekend_warrior', 'monthly_streak_3', 'night_owl', 'early_bird',
      'venue_regular', 'city_hopper', 'home_turf', 'artist_fan', 'headliner_collector', 'local_champion',
      'solo_adventurer', 'squad_goals', 'social_butterfly',
      'first_merch', 'merch_10', 'merch_25', 'merch_50', 'merch_signed', 'merch_signed_5', 'merch_limited',
      'merch_artist_variety', 'merch_artist_variety_10', 'merch_category_variety', 'merch_custom', 'merch_yearly_5', 'merch_show_linked'
    ]::text[])
  order by b.unlocked_at desc, b.badge_key, b.scope_year nulls first;
$$;

revoke all on function public.member_badges(uuid) from public, anon, authenticated, service_role;
grant execute on function public.member_badges(uuid) to authenticated;

commit;
