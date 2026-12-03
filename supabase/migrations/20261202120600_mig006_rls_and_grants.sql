-- =============================================================================
-- MIG-006 — V2 access model: least-privilege grants and RLS policies
-- =============================================================================
-- Requirement: SCOPE.md P1-23, P1-24; Phase 1 correction 2; DEC-012 (approved)
-- Register   : docs/v2/DATABASE-CHANGES.md (MIG-006); matrix in SECURITY.md
-- Depends on : MIG-000, MIG-007, MIG-008, MIG-001..005, MIG-012, MIG-013
--
-- Principles
--   * anon: no access to any application table or function.
--   * authenticated: table/column grants only where needed, always paired with
--     RLS that requires private.is_member() (invited, non-anonymous, profile).
--   * Ownership comes from auth.uid(); clients cannot write another user's id
--     (WITH CHECK) and cannot write legacy identity columns (column grants).
--   * service_role (trusted server code only): full DML, bypasses RLS. Used for
--     cron, Spotify catalog writes, badge evaluation, admin operations,
--     aggregate analytics, and the Discord bot at launch.
--   * Discord, presale, invitation, admin and legacy-identity tables:
--     service_role only.
--
-- Destructive: No data changes. Idempotent (drops/recreates its own policies).
-- Rollback   : revoke the grants below from authenticated and drop the
--              policies; tables return to deny-by-default.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. Reset API-role privileges on every application table
-- -----------------------------------------------------------------------------
revoke all on table
  public.artists, public.discord_annual_posts, public.discord_artist_follows,
  public.discord_release_posts, public.discord_rsvps, public.discord_user_mapping,
  public.merch_item_images, public.merch_items, public.presale_guild_settings,
  public.presale_reminder_subscribers, public.presale_reminders, public.releases,
  public.rsvps, public.secret_badge_definitions, public.show_costs, public.shows,
  public.user_artists, public.user_badges,
  public.profiles, public.app_admins, public.invitations,
  public.legacy_identities, public.invitation_legacy_identities
from public, anon, authenticated;

revoke all on table
  public.profiles, public.app_admins, public.invitations,
  public.legacy_identities, public.invitation_legacy_identities
from service_role;

grant select, insert, update, delete on table
  public.profiles, public.app_admins, public.invitations,
  public.legacy_identities, public.invitation_legacy_identities
to service_role;

-- -----------------------------------------------------------------------------
-- 1. profiles — members read all; update own display name / avatar only
-- -----------------------------------------------------------------------------
grant select on public.profiles to authenticated;
grant update (display_name, avatar_url) on public.profiles to authenticated;

drop policy if exists profiles_select_members on public.profiles;
create policy profiles_select_members on public.profiles
  for select to authenticated
  using ((select private.is_member()));

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and (select private.is_member()))
  with check (id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- 2. shows — community data: members read, create, edit; admins delete
--    (delete cascades to every member's RSVPs and private expenses; DEC-014)
-- -----------------------------------------------------------------------------
grant select, delete on public.shows to authenticated;
grant insert (title, date_time, venue, ticket_url, notes, time_local, city,
              spotify_url, apple_music_url, google_photos_url, poster_url, show_artists)
  on public.shows to authenticated;
grant update (title, date_time, venue, ticket_url, notes, time_local, city,
              spotify_url, apple_music_url, google_photos_url, poster_url, show_artists)
  on public.shows to authenticated;

drop policy if exists shows_select_members on public.shows;
create policy shows_select_members on public.shows
  for select to authenticated using ((select private.is_member()));

drop policy if exists shows_insert_members on public.shows;
create policy shows_insert_members on public.shows
  for insert to authenticated with check ((select private.is_member()));

drop policy if exists shows_update_members on public.shows;
create policy shows_update_members on public.shows
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));

drop policy if exists shows_delete_admins on public.shows;
create policy shows_delete_admins on public.shows
  for delete to authenticated using ((select private.is_admin()));

-- -----------------------------------------------------------------------------
-- 3. rsvps — community visibility; members manage only their own RSVP
-- -----------------------------------------------------------------------------
grant select, delete on public.rsvps to authenticated;
grant insert (show_id, user_id, status, updated_at) on public.rsvps to authenticated;
grant update (status, updated_at) on public.rsvps to authenticated;

drop policy if exists rsvps_select_members on public.rsvps;
create policy rsvps_select_members on public.rsvps
  for select to authenticated using ((select private.is_member()));

drop policy if exists rsvps_insert_own on public.rsvps;
create policy rsvps_insert_own on public.rsvps
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

drop policy if exists rsvps_update_own on public.rsvps;
create policy rsvps_update_own on public.rsvps
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));

drop policy if exists rsvps_delete_own on public.rsvps;
create policy rsvps_delete_own on public.rsvps
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

-- -----------------------------------------------------------------------------
-- 4. show_costs — private to owner (DEC-012 Option A)
--    Community spending totals are computed server-side with service_role and
--    returned as aggregates only.
-- -----------------------------------------------------------------------------
grant select, delete on public.show_costs to authenticated;
grant insert (show_id, user_id, category, amount_minor, currency, note) on public.show_costs to authenticated;
grant update (category, amount_minor, currency, note) on public.show_costs to authenticated;

drop policy if exists show_costs_select_own on public.show_costs;
create policy show_costs_select_own on public.show_costs
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

drop policy if exists show_costs_insert_own on public.show_costs;
create policy show_costs_insert_own on public.show_costs
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

drop policy if exists show_costs_update_own on public.show_costs;
create policy show_costs_update_own on public.show_costs
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));

drop policy if exists show_costs_delete_own on public.show_costs;
create policy show_costs_delete_own on public.show_costs
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

-- -----------------------------------------------------------------------------
-- 5. merch_items / merch_item_images — private to owner (DEC-012)
-- -----------------------------------------------------------------------------
grant select, delete on public.merch_items to authenticated;
grant insert (user_id, artist_name, artist_id, show_id, name, category, variant, quantity,
              condition, purchase_date, purchase_price_minor, currency, purchase_source,
              is_signed, is_limited_edition, is_custom, notes)
  on public.merch_items to authenticated;
grant update (artist_name, artist_id, show_id, name, category, variant, quantity,
              condition, purchase_date, purchase_price_minor, currency, purchase_source,
              is_signed, is_limited_edition, is_custom, notes)
  on public.merch_items to authenticated;

drop policy if exists merch_items_select_own on public.merch_items;
create policy merch_items_select_own on public.merch_items
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

drop policy if exists merch_items_insert_own on public.merch_items;
create policy merch_items_insert_own on public.merch_items
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

drop policy if exists merch_items_update_own on public.merch_items;
create policy merch_items_update_own on public.merch_items
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));

drop policy if exists merch_items_delete_own on public.merch_items;
create policy merch_items_delete_own on public.merch_items
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

grant select, delete on public.merch_item_images to authenticated;
grant insert (merch_item_id, image_url, display_order) on public.merch_item_images to authenticated;
grant update (image_url, display_order) on public.merch_item_images to authenticated;

drop policy if exists merch_item_images_all_own on public.merch_item_images;
create policy merch_item_images_all_own on public.merch_item_images
  for all to authenticated
  using (
    (select private.is_member())
    and exists (select 1 from public.merch_items m
                where m.id = merch_item_id and m.user_id = (select auth.uid())))
  with check (
    exists (select 1 from public.merch_items m
            where m.id = merch_item_id and m.user_id = (select auth.uid())));

-- -----------------------------------------------------------------------------
-- 6. user_artists — community-visible follows; members manage their own
-- -----------------------------------------------------------------------------
grant select, delete on public.user_artists to authenticated;
grant insert (user_id, artist_id) on public.user_artists to authenticated;

drop policy if exists user_artists_select_members on public.user_artists;
create policy user_artists_select_members on public.user_artists
  for select to authenticated using ((select private.is_member()));

drop policy if exists user_artists_insert_own on public.user_artists;
create policy user_artists_insert_own on public.user_artists
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));

drop policy if exists user_artists_delete_own on public.user_artists;
create policy user_artists_delete_own on public.user_artists
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

-- -----------------------------------------------------------------------------
-- 7. Community read-only catalogs: artists, releases, user_badges
--    Writes are trusted server operations (Spotify sync, badge evaluation).
-- -----------------------------------------------------------------------------
grant select on public.artists, public.releases, public.user_badges to authenticated;

drop policy if exists artists_select_members on public.artists;
create policy artists_select_members on public.artists
  for select to authenticated using ((select private.is_member()));

drop policy if exists releases_select_members on public.releases;
create policy releases_select_members on public.releases
  for select to authenticated using ((select private.is_member()));

drop policy if exists user_badges_select_members on public.user_badges;
create policy user_badges_select_members on public.user_badges
  for select to authenticated using ((select private.is_member()));

-- -----------------------------------------------------------------------------
-- 8. Backend-only tables (no authenticated grants, no policies):
--    secret_badge_definitions (served only via admin/badge APIs so locked
--    secret badges are not revealed), discord_*, presale_*, app_admins,
--    invitations, legacy_identities, invitation_legacy_identities.
-- -----------------------------------------------------------------------------
