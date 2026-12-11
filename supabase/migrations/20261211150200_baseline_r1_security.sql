-- Show Tracker V2 · baseline revision r1 · file 3 of 3: security: privileges and row-level security
--
-- Privileges and row-level security. Local and hosted Supabase differ in their default privileges, so nothing relies on a default:
-- every table, sequence and function is first revoked from PUBLIC, anon, authenticated and service_role, then granted exactly what it needs.
-- - No role holds TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on any table. anon holds nothing except what is listed under Function privileges.
-- - Members write through column-level grants; a table with no grant to authenticated is reached only through functions or the service role.
-- - Every policy requires private.is_member(); a user that never passed the registration policy has no profile and sees nothing.
-- - Adding an object means adding its revoke, its grants and its policies here, and the privilege allowlist in tests/local-auth/localreg.mjs.

-- ====================================================================================================================
-- Schema access
-- ====================================================================================================================
begin;

grant usage on schema private to authenticated, service_role;

-- ====================================================================================================================
-- Table, column and sequence privileges
-- ====================================================================================================================
-- Access: registration policy, members, administrators and legacy identities
-- --------------------------------------------------------------------------
revoke all on table private.registration_policy,
  private.registration_policy_audit,
  public.profiles,
  public.app_admins,
  public.invitations,
  public.legacy_identities,
  public.invitation_legacy_identities
  from public, anon, authenticated, service_role;
grant delete, insert, select, update on table public.profiles,
  public.app_admins,
  public.invitations,
  public.legacy_identities,
  public.invitation_legacy_identities
  to service_role;
grant select on table public.profiles
  to authenticated;
grant update (display_name, avatar_url, theme_id, appearance_mode, username, bio)
  on table public.profiles to authenticated;

-- Members: usernames, preferences and removal
-- -------------------------------------------
revoke all on table public.member_usernames,
  public.member_preferences,
  private.member_removals
  from public, anon, authenticated, service_role;
grant select on table public.member_preferences
  to authenticated;
grant insert (username, user_id, claim_number), select (username, user_id, claim_number)
  on table public.member_usernames to authenticated;
grant select (claimed_at)
  on table public.member_usernames to authenticated;
grant insert (user_id)
  on table public.member_preferences to authenticated;
grant insert (show_expenses_by_default), update (show_expenses_by_default)
  on table public.member_preferences to authenticated;

-- Catalog: artists, venues, releases, slugs and search
-- ----------------------------------------------------
revoke all on table public.artists,
  public.artist_identity_decisions,
  public.venues,
  public.venue_aliases,
  public.entity_slugs,
  public.releases
  from public, anon, authenticated, service_role;
grant delete, insert, select, update on table public.artists,
  public.releases
  to service_role;
grant select on table public.artists,
  public.venue_aliases,
  public.releases
  to authenticated;
grant insert on table public.artist_identity_decisions
  to service_role;
grant delete, select on table public.venues
  to authenticated;
grant insert (artist_name, spotify_id, spotify_url, image_url, disambiguation), update (artist_name, spotify_id, spotify_url, image_url, disambiguation)
  on table public.artists to authenticated;
grant insert (is_active)
  on table public.artists to authenticated;
grant select (id)
  on table public.venues to service_role;
grant insert (name, address, image_url), update (name, address, image_url)
  on table public.venues to authenticated;
grant insert (city), update (city)
  on table public.venues to authenticated;
grant select (city)
  on table public.venues to service_role;

-- Shows: lineups, series, RSVPs, tickets, expenses and merchandise
-- ----------------------------------------------------------------
revoke all on table public.shows,
  public.show_lineup,
  public.show_series,
  public.rsvps,
  public.show_ticket_status,
  public.show_ticket_private,
  public.show_costs,
  public.merch_items,
  public.merch_item_images,
  public.user_artists
  from public, anon, authenticated, service_role;
grant delete, insert, select, update on table public.shows,
  public.rsvps,
  public.show_costs,
  public.merch_items,
  public.merch_item_images,
  public.user_artists
  to service_role;
grant delete, select on table public.shows,
  public.show_series,
  public.rsvps,
  public.show_ticket_status,
  public.show_costs,
  public.merch_items,
  public.merch_item_images,
  public.user_artists
  to authenticated;
grant select on table public.show_lineup,
  public.show_ticket_private
  to authenticated;
grant select on table public.show_lineup
  to service_role;
grant insert (title, date_time, venue, ticket_url, notes, time_local, city, spotify_url, apple_music_url, google_photos_url, poster_url, ticket_provider, series_id, venue_id), update (title, date_time, venue, ticket_url, notes, time_local, city, spotify_url, apple_music_url, google_photos_url, poster_url, ticket_provider, series_id, venue_id)
  on table public.shows to authenticated;
grant select (id)
  on table public.show_series to service_role;
grant insert (name, description, artwork_url), update (name, description, artwork_url)
  on table public.show_series to authenticated;
grant insert (type), update (type)
  on table public.show_series to authenticated;
grant select (type)
  on table public.show_series to service_role;
grant insert (show_id, user_id)
  on table public.rsvps to authenticated;
grant insert (status, updated_at), update (status, updated_at)
  on table public.rsvps to authenticated;
grant insert (show_id, user_id)
  on table public.show_ticket_status to authenticated;
grant insert (status), update (status)
  on table public.show_ticket_status to authenticated;
grant insert (show_id, user_id)
  on table public.show_ticket_private to authenticated;
grant insert (question_state, provider_override, access_method), update (question_state, provider_override, access_method)
  on table public.show_ticket_private to authenticated;
grant update (updated_at)
  on table public.show_ticket_private to authenticated;
grant insert (show_id, user_id)
  on table public.show_costs to authenticated;
grant insert (category, amount_minor, currency, note), update (category, amount_minor, currency, note)
  on table public.show_costs to authenticated;
grant insert (artist_name, artist_id, show_id, name, category, variant, quantity, condition, purchase_date, purchase_price_minor, currency, purchase_source, is_signed, is_limited_edition, is_custom, notes), update (artist_name, artist_id, show_id, name, category, variant, quantity, condition, purchase_date, purchase_price_minor, currency, purchase_source, is_signed, is_limited_edition, is_custom, notes)
  on table public.merch_items to authenticated;
grant insert (user_id)
  on table public.merch_items to authenticated;
grant insert (merch_item_id)
  on table public.merch_item_images to authenticated;
grant insert (image_url, display_order), update (image_url, display_order)
  on table public.merch_item_images to authenticated;
grant insert (artist_id, user_id)
  on table public.user_artists to authenticated;

-- Attendance: artist attendance selections and review state
-- ---------------------------------------------------------
revoke all on table public.show_attendance_entries,
  public.show_attendance_selections,
  public.member_attendance_state
  from public, anon, authenticated, service_role;
grant select on table public.show_attendance_entries,
  public.show_attendance_selections,
  public.member_attendance_state
  to authenticated;
grant select on table public.show_attendance_entries,
  public.show_attendance_selections,
  public.member_attendance_state
  to service_role;

-- Badges: awards, secret badges, the evaluation epoch and historical reconciliation
-- ---------------------------------------------------------------------------------
revoke all on table public.user_badges,
  public.secret_badge_definitions,
  private.badge_archive,
  private.badge_input_epoch,
  private.legacy_reconciliations
  from public, anon, authenticated, service_role;
grant select on table public.user_badges
  to service_role;
grant select on table public.user_badges
  to authenticated;
grant delete, insert, select, update on table public.secret_badge_definitions
  to service_role;

-- Discord bot tables (V1-compatible) and RSVP synchronization (retired)
-- ---------------------------------------------------------------------
revoke all on table public.discord_annual_posts,
  public.discord_artist_follows,
  public.discord_release_posts,
  public.discord_rsvps,
  public.discord_user_mapping,
  public.presale_guild_settings,
  public.presale_reminder_subscribers,
  public.presale_reminders
  from public, anon, authenticated, service_role;
grant delete, insert, select, update on table public.discord_annual_posts,
  public.discord_artist_follows,
  public.discord_release_posts,
  public.presale_guild_settings,
  public.presale_reminder_subscribers,
  public.presale_reminders
  to service_role;
grant select on table public.discord_rsvps,
  public.discord_user_mapping
  to service_role;

-- Administrative audit log
-- ------------------------
revoke all on table private.audit_events,
  private.audit_changes
  from public, anon, authenticated, service_role;

-- Bulk show import
-- ----------------
revoke all on table private.show_imports
  from public, anon, authenticated, service_role;

-- Apple Music: artist profiles, release links and the shared request budget
-- -------------------------------------------------------------------------
revoke all on table private.release_apple_music,
  private.apple_music_release_matching,
  private.apple_music_release_runs,
  private.apple_music_requests
  from public, anon, authenticated, service_role;

-- Deployment identity marker
-- --------------------------
revoke all on table private.deployment_identity
  from public, anon, authenticated, service_role;

-- Sequences (the identity columns of the audit log and the Apple Music tables)
-- ----------------------------------------------------------------------------
revoke all on sequence private.apple_music_release_runs_id_seq,
  private.apple_music_requests_id_seq,
  private.audit_changes_id_seq,
  private.audit_events_id_seq
  from public, anon, authenticated, service_role;

-- ====================================================================================================================
-- Function privileges
-- ====================================================================================================================
-- Access: registration policy, members, administrators and legacy identities
-- --------------------------------------------------------------------------
revoke all on function private.apply_legacy_claims(p_user uuid),
  private.get_registration_settings(),
  private.guard_oauth_identity_email(),
  private.guard_registration_insert(),
  private.handle_new_auth_user(),
  private.has_primary_session(),
  private.has_registration_email(p_email text),
  private.is_admin(),
  private.is_member(),
  private.registration_rejection(p_mode text, p_email text, p_provider text, p_anonymous boolean, p_email_verified boolean, p_token text),
  private.seed_legacy_identities(),
  private.set_registration_mode(p_mode text, p_expected_revision integer),
  private.strip_invite_token(),
  public.admin_apply_legacy_claims(p_user uuid),
  public.admin_seed_legacy_identities(),
  public.claim_my_legacy_identities(),
  public.get_registration_mode(),
  public.get_registration_settings(),
  public.hook_before_user_created(event jsonb),
  public.set_registration_mode(p_mode text, p_expected_revision integer)
  from public, anon, authenticated, service_role;
grant execute on function public.get_registration_mode()
  to anon;
grant execute on function private.get_registration_settings(),
  private.is_admin(),
  private.is_member(),
  private.set_registration_mode(p_mode text, p_expected_revision integer),
  public.claim_my_legacy_identities(),
  public.get_registration_mode(),
  public.get_registration_settings(),
  public.set_registration_mode(p_mode text, p_expected_revision integer)
  to authenticated;
grant execute on function private.is_admin(),
  private.is_member(),
  public.admin_apply_legacy_claims(p_user uuid),
  public.admin_seed_legacy_identities()
  to service_role;
grant execute on function public.hook_before_user_created(event jsonb)
  to supabase_auth_admin;

-- Members: usernames, preferences and removal
-- -------------------------------------------
revoke all on function private.account_lifecycle_hold(p_user uuid),
  private.guard_auth_user_delete(),
  private.is_reserved_username(p_username text),
  private.keep_introduction_claim(),
  private.list_registration_members(p_offset integer),
  private.lock_member_for_removal(p_user uuid),
  private.member_removal_digest(p_plan jsonb),
  private.member_removal_plan(p_user uuid),
  private.remove_member_data(p_user uuid, p_actor uuid, p_confirm text, p_digest text),
  private.require_removal_count(p_actual bigint, p_plan jsonb, p_path text[]),
  public.admin_member_removal_preview(p_user uuid),
  public.admin_remove_member(p_user uuid, p_confirm text, p_digest text),
  public.claim_introduction(),
  public.list_registration_members(p_offset integer),
  public.set_my_expense_visibility(p_show boolean),
  public.set_my_username(p_username text)
  from public, anon, authenticated, service_role;
grant execute on function private.is_reserved_username(p_username text),
  private.list_registration_members(p_offset integer),
  public.admin_member_removal_preview(p_user uuid),
  public.admin_remove_member(p_user uuid, p_confirm text, p_digest text),
  public.claim_introduction(),
  public.list_registration_members(p_offset integer),
  public.set_my_expense_visibility(p_show boolean),
  public.set_my_username(p_username text)
  to authenticated;

-- Catalog: artists, venues, releases, slugs and search
-- ----------------------------------------------------
revoke all on function private.admin_like(p_query text),
  private.artist_name_key(p_name text),
  private.assign_entity_slug(),
  private.audit_venue_note(p_venue_id uuid, p_changes jsonb),
  private.claim_entity_slug(p_type text, p_entity uuid, p_candidates text[]),
  private.entity_slug_candidates(p_type text, p_row jsonb),
  private.guard_artist_spotify_identity(),
  private.is_placeholder_venue(p_value text),
  private.lineup_artist_key(p_artist uuid, p_name text),
  private.protect_artist_identity_decision(),
  private.search_key(p_value text),
  private.search_rank(p_name text, p_other text, p_query text),
  private.slug_text(p_value text, p_max integer),
  private.venue_alias_list(p_venue_id uuid),
  private.venue_duplicate_pairs(),
  private.venue_key(p_value text),
  private.venue_loose_key(p_value text),
  private.venue_name_taken(p_city text, p_key text, p_ignore uuid[]),
  public.add_venue_alias(p_venue_id uuid, p_alias text),
  public.admin_data_overview(),
  public.admin_show_directory(p jsonb),
  public.admin_venue_directory(p jsonb),
  public.admin_venue_duplicates(),
  public.artist_releases(p_artist uuid, p_since date),
  public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb),
  public.delete_unused_artist(p_artist_id uuid),
  public.global_search(p_query text),
  public.link_artist_spotify(p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text, p_image_url text, p_candidates jsonb),
  public.list_artist_identity_decisions(p_status text, p_limit integer),
  public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer),
  public.release_feed(p_since date),
  public.remove_venue_alias(p_venue_id uuid, p_alias text),
  public.resolve_entity_slug(p_type text, p_slug text),
  public.review_artist_identity_decision(p_id uuid, p_action text, p_note text)
  from public, anon, authenticated, service_role;
grant execute on function private.admin_like(p_query text),
  private.search_key(p_value text),
  private.search_rank(p_name text, p_other text, p_query text),
  private.venue_duplicate_pairs(),
  private.venue_key(p_value text),
  private.venue_loose_key(p_value text),
  public.add_venue_alias(p_venue_id uuid, p_alias text),
  public.admin_data_overview(),
  public.admin_show_directory(p jsonb),
  public.admin_venue_directory(p jsonb),
  public.admin_venue_duplicates(),
  public.artist_releases(p_artist uuid, p_since date),
  public.delete_unused_artist(p_artist_id uuid),
  public.global_search(p_query text),
  public.link_artist_spotify(p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text, p_image_url text, p_candidates jsonb),
  public.list_artist_identity_decisions(p_status text, p_limit integer),
  public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer),
  public.release_feed(p_since date),
  public.remove_venue_alias(p_venue_id uuid, p_alias text),
  public.resolve_entity_slug(p_type text, p_slug text),
  public.review_artist_identity_decision(p_id uuid, p_action text, p_note text)
  to authenticated;
grant execute on function public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb)
  to service_role;

-- Shows: lineups, series, RSVPs, tickets, expenses and merchandise
-- ----------------------------------------------------------------
revoke all on function private.stamp_show_cost_created(),
  private.sync_billing_entry_ids(),
  public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text),
  public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer),
  public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb),
  public.set_my_rsvp(p_show_id uuid, p_status text),
  public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer)
  from public, anon, authenticated, service_role;
grant execute on function public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text),
  public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer),
  public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb),
  public.set_my_rsvp(p_show_id uuid, p_status text),
  public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer)
  to authenticated;

-- Attendance: artist attendance selections and review state
-- ---------------------------------------------------------
revoke all on function private.carry_attendance_to_duplicate(),
  public.attendance_overrides(p_show_ids uuid[]),
  public.attendance_review_shows(p_show_ids uuid[]),
  public.claimed_duplicate_rsvps(p_show_ids uuid[]),
  public.save_attendance_selection(p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[], p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamp with time zone, p_revoke jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.attendance_overrides(p_show_ids uuid[]),
  public.attendance_review_shows(p_show_ids uuid[]),
  public.claimed_duplicate_rsvps(p_show_ids uuid[])
  to authenticated;
grant execute on function public.save_attendance_selection(p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[], p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamp with time zone, p_revoke jsonb)
  to service_role;

-- Badges: awards, secret badges, the evaluation epoch and historical reconciliation
-- ---------------------------------------------------------------------------------
revoke all on function private.allowed_awards(p_awards jsonb),
  private.artist_dependent_badge(p_key text),
  private.audit_row(),
  private.badge_registry(),
  private.bump_badge_input_epoch(),
  private.counting_dependent_badge(p_key text),
  private.protect_badge_archive(),
  private.refuse_revoked_secret_award(),
  private.secret_badge_lifecycle(),
  private.secret_badge_revocation(),
  private.secret_twin_key(p_key text),
  private.stamp_secret_first_award(),
  public.archive_double_counted_badges(p_user uuid, p_badge_epoch text, p_identity_ids uuid[], p_items jsonb),
  public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb),
  public.claim_badge_notifications(),
  public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb),
  public.mark_legacy_reconciled(p_user uuid, p_identity_ids uuid[]),
  public.member_badges(p_member uuid),
  public.pending_legacy_reconciliation(p_user uuid),
  public.reactivate_secret_badge(p_id uuid, p_reason text),
  public.read_badge_input_epoch(),
  public.record_badge_backfill(p_summary jsonb),
  public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer)
  from public, anon, authenticated, service_role;
grant execute on function public.claim_badge_notifications(),
  public.member_badges(p_member uuid)
  to authenticated;
grant execute on function public.archive_double_counted_badges(p_user uuid, p_badge_epoch text, p_identity_ids uuid[], p_items jsonb),
  public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb),
  public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb),
  public.mark_legacy_reconciled(p_user uuid, p_identity_ids uuid[]),
  public.pending_legacy_reconciliation(p_user uuid),
  public.reactivate_secret_badge(p_id uuid, p_reason text),
  public.read_badge_input_epoch(),
  public.record_badge_backfill(p_summary jsonb),
  public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer)
  to service_role;

-- Discord bot tables (V1-compatible) and RSVP synchronization (retired)
-- ---------------------------------------------------------------------
revoke all on function public.assign_presale_reminder_display_id(),
  public.auto_follow_new_artist(),
  public.remove_discord_rsvp_from_main(),
  public.sync_discord_rsvp_to_main(),
  public.update_updated_at_column()
  from public, anon, authenticated, service_role;

-- Administrative audit log
-- ------------------------
revoke all on function private.audit_actor(OUT kind text, OUT id uuid, OUT name text, OUT username text, OUT is_admin boolean),
  private.audit_begin_import(p_label text),
  private.audit_change(p_rule text, p_from jsonb, p_to jsonb),
  private.audit_count_import(p_table text, p_operation text),
  private.audit_date(p_at timestamp with time zone),
  private.audit_event(),
  private.audit_image(p_url text),
  private.audit_import_close(),
  private.audit_lineup(),
  private.audit_lineup_close(),
  private.audit_lineup_snapshot(p_show_id uuid),
  private.audit_link(p_url text, p_paths boolean),
  private.audit_merge(p_first jsonb, p_next jsonb),
  private.audit_name(p_type text, p_id uuid),
  private.audit_note_replacement(p_show_id uuid, p_old uuid, p_new uuid),
  private.audit_safe_paths(),
  private.audit_show_date(p_id uuid),
  public.admin_audit_actors(),
  public.admin_audit_log(p_filter jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_audit_actors(),
  public.admin_audit_log(p_filter jsonb)
  to authenticated;

-- Bulk show import
-- ----------------
revoke all on function private.append_show_import_lineup(p_id uuid, p_lineup jsonb, p_revision integer),
  private.claim_show_import(p_id uuid, p_digest text),
  private.complete_show_import(p_id uuid, p_result jsonb),
  private.import_duplicate_kind(a_title text, a_time text, a_venue_id uuid, a_venue text, a_city text, a_artists text[], b_title text, b_time text, b_venue_id uuid, b_venue text, b_city text, b_artists text[]),
  private.import_name_key(p_value text),
  private.lock_checked_show_write(),
  public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[]),
  public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[]),
  public.record_show_import_poster(p_id uuid, p_hash text, p_url text),
  public.release_show_import_posters(p_id uuid),
  public.run_show_import(p_id uuid, p_digest text, p_batch jsonb),
  public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb),
  public.show_import_status(p_id uuid)
  from public, anon, authenticated, service_role;
grant execute on function private.append_show_import_lineup(p_id uuid, p_lineup jsonb, p_revision integer),
  private.claim_show_import(p_id uuid, p_digest text),
  private.complete_show_import(p_id uuid, p_result jsonb),
  private.import_duplicate_kind(a_title text, a_time text, a_venue_id uuid, a_venue text, a_city text, a_artists text[], b_title text, b_time text, b_venue_id uuid, b_venue text, b_city text, b_artists text[]),
  private.import_name_key(p_value text),
  private.lock_checked_show_write(),
  public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[]),
  public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[]),
  public.record_show_import_poster(p_id uuid, p_hash text, p_url text),
  public.release_show_import_posters(p_id uuid),
  public.run_show_import(p_id uuid, p_digest text, p_batch jsonb),
  public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb),
  public.show_import_status(p_id uuid)
  to authenticated;

-- Apple Music: artist profiles, release links and the shared request budget
-- -------------------------------------------------------------------------
revoke all on function private.apply_artist_apple_music(p_artist_id uuid, p_id text, p_url text, p_expected text),
  private.audit_release_apple_music(p_release_id uuid, p_changes jsonb),
  private.audit_rules(),
  private.claim_apple_music_slot(p_kind text),
  private.release_apple_music_counts(p_now timestamp with time zone),
  private.release_apple_music_status(p_id text, p_method text, p_disabled boolean, p_outcome text),
  public.admin_apple_music_release_status(),
  public.admin_release_apple_music(p_filter jsonb),
  public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer, p_started_by uuid),
  public.apple_music_release_worker_finish(p_run bigint, p_unprocessed jsonb, p_requests integer, p_stop text),
  public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text, p_id text, p_url text, p_kind text),
  public.claim_apple_music_request(p_kind text),
  public.claim_apple_music_worker_request(p_kind text),
  public.link_artists_apple_music(p_items jsonb),
  public.retry_failed_release_apple_music(),
  public.set_apple_music_release_matching(p_enabled boolean),
  public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text),
  public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text, p_search_disabled boolean),
  public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.admin_apple_music_release_status(),
  public.admin_release_apple_music(p_filter jsonb),
  public.claim_apple_music_request(p_kind text),
  public.link_artists_apple_music(p_items jsonb),
  public.retry_failed_release_apple_music(),
  public.set_apple_music_release_matching(p_enabled boolean),
  public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text),
  public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text, p_search_disabled boolean),
  public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean)
  to authenticated;
grant execute on function public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer, p_started_by uuid),
  public.apple_music_release_worker_finish(p_run bigint, p_unprocessed jsonb, p_requests integer, p_stop text),
  public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text, p_id text, p_url text, p_kind text),
  public.claim_apple_music_worker_request(p_kind text)
  to service_role;

-- Deployment identity marker
-- --------------------------
revoke all on function private.protect_deployment_identity()
  from public, anon, authenticated, service_role;

-- ====================================================================================================================
-- Row-level security policies
-- ====================================================================================================================
-- Access: registration policy, members, administrators and legacy identities
-- --------------------------------------------------------------------------
create policy profiles_select_members
  on public.profiles
  for select to authenticated
  using ((select private.is_member()));
create policy profiles_update_own
  on public.profiles
  for update to authenticated
  using (id = (select auth.uid()) and (select private.is_member()))
  with check (id = (select auth.uid()));

-- Members: usernames, preferences and removal
-- -------------------------------------------
create policy member_preferences_insert_own
  on public.member_preferences
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy member_preferences_select_own
  on public.member_preferences
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy member_preferences_update_own
  on public.member_preferences
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy member_usernames_insert_own
  on public.member_usernames
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy member_usernames_select_members
  on public.member_usernames
  for select to authenticated using ((select private.is_member()));

-- Catalog: artists, venues, releases, slugs and search
-- ----------------------------------------------------
create policy artists_insert_members
  on public.artists
  for insert to authenticated
  with check ((select private.is_member()) and is_active is false);
create policy artists_select_members
  on public.artists
  for select to authenticated using ((select private.is_member()));
create policy artists_update_members
  on public.artists
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));
create policy releases_select_members
  on public.releases
  for select to authenticated using ((select private.is_member()));
create policy venue_aliases_select_members
  on public.venue_aliases
  for select to authenticated using ((select private.is_member()));
create policy venues_delete_admins
  on public.venues
  for delete to authenticated using ((select private.is_admin()));
create policy venues_insert_members
  on public.venues
  for insert to authenticated with check ((select private.is_member()));
create policy venues_select_members
  on public.venues
  for select to authenticated using ((select private.is_member()));
create policy venues_update_members
  on public.venues
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));

-- Shows: lineups, series, RSVPs, tickets, expenses and merchandise
-- ----------------------------------------------------------------
create policy merch_item_images_all_own
  on public.merch_item_images
  for all to authenticated
  using (
    (select private.is_member())
    and exists (select 1 from public.merch_items m
                where m.id = merch_item_id and m.user_id = (select auth.uid())))
  with check (
    exists (select 1 from public.merch_items m
            where m.id = merch_item_id and m.user_id = (select auth.uid())));
create policy merch_items_delete_own
  on public.merch_items
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy merch_items_insert_own
  on public.merch_items
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy merch_items_select_own
  on public.merch_items
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy merch_items_update_own
  on public.merch_items
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));
create policy rsvps_delete_own
  on public.rsvps
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy rsvps_insert_own
  on public.rsvps
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy rsvps_select_members
  on public.rsvps
  for select to authenticated using ((select private.is_member()));
create policy rsvps_update_own
  on public.rsvps
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));
create policy show_costs_delete_own
  on public.show_costs
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_costs_insert_own
  on public.show_costs
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_costs_select_own
  on public.show_costs
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_costs_update_own
  on public.show_costs
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()));
create policy show_lineup_select_members
  on public.show_lineup
  for select to authenticated using ((select private.is_member()));
create policy show_series_delete_admins
  on public.show_series
  for delete to authenticated
  using ((select private.is_admin()));
create policy show_series_insert_members
  on public.show_series
  for insert to authenticated
  with check ((select private.is_member()));
create policy show_series_select_members
  on public.show_series
  for select to authenticated
  using ((select private.is_member()));
create policy show_series_update_members
  on public.show_series
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));
create policy show_ticket_private_insert_own
  on public.show_ticket_private
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_ticket_private_select_own
  on public.show_ticket_private
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_ticket_private_update_own
  on public.show_ticket_private
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_ticket_status_delete_own
  on public.show_ticket_status
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_ticket_status_insert_own
  on public.show_ticket_status
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_ticket_status_select_members
  on public.show_ticket_status
  for select to authenticated
  using ((select private.is_member()));
create policy show_ticket_status_update_own
  on public.show_ticket_status
  for update to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()))
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy shows_delete_admins
  on public.shows
  for delete to authenticated using ((select private.is_admin()));
create policy shows_insert_members
  on public.shows
  for insert to authenticated with check ((select private.is_member()));
create policy shows_select_members
  on public.shows
  for select to authenticated using ((select private.is_member()));
create policy shows_update_members
  on public.shows
  for update to authenticated
  using ((select private.is_member()))
  with check ((select private.is_member()));
create policy user_artists_delete_own
  on public.user_artists
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));
create policy user_artists_insert_own
  on public.user_artists
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select private.is_member()));
create policy user_artists_select_members
  on public.user_artists
  for select to authenticated using ((select private.is_member()));

-- Attendance: artist attendance selections and review state
-- ---------------------------------------------------------
create policy member_attendance_state_select_own
  on public.member_attendance_state
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_attendance_entries_select_own
  on public.show_attendance_entries
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));
create policy show_attendance_selections_select_own
  on public.show_attendance_selections
  for select to authenticated using (user_id = (select auth.uid()) and (select private.is_member()));

-- Badges: awards, secret badges, the evaluation epoch and historical reconciliation
-- ---------------------------------------------------------------------------------
create policy user_badges_select_own
  on public.user_badges
  for select to authenticated
  using (user_id = (select auth.uid()) and (select private.is_member()));

commit;
