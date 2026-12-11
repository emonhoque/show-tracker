-- MAINT-07.2 (MIG-031): an unlocked secret badge behaves like an ordinary earned badge.
--
-- Owner rule (DEC-161): a secret badge is hidden until it is unlocked. Once a member earns it, it may appear on their
-- authenticated community profile like any other earned badge. Financial badges stay owner-only in every case.
--
-- Replaces the MIG-026 projection public.member_badges(uuid). Nothing else changes:
--   * user_badges keeps its owner-only policy (MIG-019, B-22); its rows, grants and policy are untouched.
--   * secret_badge_definitions stays unreadable to members (no grant); only this function joins it, and only to an
--     earned row of the target member, so a locked secret badge (no earned row) is never named or described.
--   * The registry allowlist is unchanged from MIG-026: the two spend-threshold badges (merch_big_spender, merch_whale)
--     are still excluded. No secret badge measures spending; secret badges unlock by attendance of a show billing the
--     artist, or by owning merchandise from that artist.
--   * Same caller and target rules: the caller must be a member; the target must have a profile; unclaimed legacy rows
--     (user_id NULL) never match.
--
-- Returned columns: badge_key, scope_year and unlocked_at for every projected badge, as before. For an earned secret
-- badge only: secret_kind ('artist' or 'merch'), secret_name and secret_description (from its definition) and
-- secret_image_url (the definition's artwork, otherwise the artist image the evaluator recorded when it was earned).
-- No other metadata is returned. Registry badges return NULL in the secret columns.
-- Matching mirrors the owner's Badges page (lib/badges.ts getUserBadgesGrouped): a lifetime definition matches its key
-- with no year; a year definition matches its key with a year; the merch companion of definition `secret_<name>` is
-- `secret_merch_<name>` with no year. A definition that was deleted projects nothing, as on the owner's page.
--
-- The function keeps its signature, so the ACL allowlist (tests/local-auth/localreg.mjs) is unchanged. Its result type
-- changes, which CREATE OR REPLACE cannot do, so it is dropped and recreated with the same grants in this transaction.
-- The application deployed before this migration reads only the first three columns and ignores unknown keys, so the
-- file may be applied before the application is deployed.
--
-- Recovery (forward): recreate the MIG-026 definition of public.member_badges(uuid) with its grants.

begin;

drop function public.member_badges(uuid);

create function public.member_badges(p_member uuid)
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
  where e.badge_key = any (array[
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
  union all
  select e.badge_key, e.scope_year, e.unlocked_at, 'artist', d.name, d.description, coalesce(d.image_url, e.metadata ->> 'image_url')
  from earned e
  join public.secret_badge_definitions d
    on d.key = e.badge_key and (d.scope = 'year') = (e.scope_year is not null)
  union all
  select e.badge_key, e.scope_year, e.unlocked_at, 'merch', d.name, d.description, coalesce(d.image_url, e.metadata ->> 'image_url')
  from earned e
  join public.secret_badge_definitions d
    on e.badge_key = 'secret_merch_' || regexp_replace(d.key, '^secret_', '') and e.scope_year is null
  order by 3 desc, 1, 2 nulls first;
$$;

comment on function public.member_badges(uuid) is
  'Community badge projection (MIG-026, revised by MIG-031): one member''s earned registry badges (minus the two spend-threshold badges) and earned secret badges with their display fields. Locked secret badges are never returned.';

revoke all on function public.member_badges(uuid) from public, anon, authenticated, service_role;
grant execute on function public.member_badges(uuid) to authenticated;

commit;
