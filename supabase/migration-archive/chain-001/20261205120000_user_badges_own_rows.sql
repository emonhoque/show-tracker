-- B-22 (DEC-093): members read only their own earned badges.
--
-- The baseline let every member read every member's user_badges rows, including the badge key and the
-- metadata (artist name, Spotify id, image) of earned secret badges, which are defined in a
-- service-role-only table so that they stay hidden. No application feature uses that community read:
-- the Badges page, evaluator, backfill, recap and RSVP routes use the service-role client, and Home
-- reads through the member's session filtered to their own id.
--
-- Policy change only: the SELECT grant to `authenticated` is unchanged, so there is no privilege change
-- and the ACL allowlist in tests/local-auth/localreg.mjs is unchanged. Rows not yet claimed by an account
-- (user_id is null, legacy_user_name only) are no longer readable by members; the claim functions are
-- SECURITY DEFINER and unaffected. service_role bypasses RLS and is unaffected.
--
-- Recovery (forward migration): recreate user_badges_select_members with
--   for select to authenticated using ((select private.is_member()))
drop policy user_badges_select_members on public.user_badges;

create policy user_badges_select_own on public.user_badges
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
