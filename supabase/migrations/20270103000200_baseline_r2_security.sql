-- Show Tracker V2 · baseline revision r2 · file 3 of 3: security: privileges and row-level security
--
-- Privileges and row-level security. Local and hosted Supabase differ in their default privileges, so nothing relies on a default:
-- every table, sequence and function is first revoked from PUBLIC, anon, authenticated and service_role, then granted exactly what it needs.
-- - No role holds TRUNCATE, REFERENCES, TRIGGER or MAINTAIN on any table. Members write through column-level grants.
-- - A table with no grant to authenticated is reached only through functions or the service role.
-- - anon holds nothing except what is listed under Function privileges.
-- - Every permissive policy requires private.is_member() or private.is_admin(); a user that never passed the registration policy has no profile and sees nothing.
-- - An accepted file never changes. A new object comes in a migration of its own, with its revoke, its grants and its policies, and its privileges are
--   added to the allowlist in tests/local-auth/localreg.mjs.

begin;

-- ====================================================================================================================
-- Schema access
-- ====================================================================================================================
grant usage on schema private to authenticated;
grant usage on schema private to service_role;

-- ====================================================================================================================
-- Table, column and sequence privileges
-- ====================================================================================================================
revoke all on table private.account_consolidations,
  private.apple_music_release_matching,
  private.apple_music_release_runs,
  private.apple_music_requests,
  private.audit_changes,
  private.audit_events,
  private.badge_archive,
  private.badge_input_epoch,
  private.calendar_feed_credentials,
  private.consolidation_archive,
  private.deployment_identity,
  private.discord_activity,
  private.discord_destinations,
  private.discord_server,
  private.feature_settings,
  private.history_releases,
  private.invitation_email_sends,
  private.invitation_proofs,
  private.legacy_reconciliations,
  private.member_removals,
  private.notification_events,
  private.popularity_refresh,
  private.provider_quota,
  private.registration_policy,
  private.registration_policy_audit,
  private.release_apple_music,
  private.show_creators,
  private.show_imports,
  public.app_admins,
  public.artist_bucket_history,
  public.artist_bucket_list,
  public.artist_identity_decisions,
  public.artist_popularity,
  public.artists,
  public.attendance_reviews,
  public.companion_arrivals,
  public.companion_checklist_items,
  public.companion_set_picks,
  public.discord_annual_posts,
  public.discord_artist_follows,
  public.discord_release_posts,
  public.discord_rsvps,
  public.discord_user_mapping,
  public.entity_slugs,
  public.explore_home_dismissal,
  public.explore_progress,
  public.festival_branding,
  public.festival_costs,
  public.festival_info_items,
  public.invitation_legacy_identities,
  public.invitations,
  public.job_runs,
  public.legacy_identities,
  public.member_attendance_state,
  public.member_goals,
  public.member_preferences,
  public.member_usernames,
  public.merch_item_images,
  public.merch_items,
  public.notification_deliveries,
  public.notification_preferences,
  public.notification_settings,
  public.notifications,
  public.presale_deliveries,
  public.presale_guild_settings,
  public.presale_reminder_subscribers,
  public.presale_reminders,
  public.presale_subscribers,
  public.presales,
  public.profiles,
  public.push_subscriptions,
  public.releases,
  public.rsvp_guests,
  public.rsvps,
  public.secret_badge_definitions,
  public.show_announcement_jobs,
  public.show_attendance_entries,
  public.show_attendance_public_summary,
  public.show_attendance_selections,
  public.show_companion,
  public.show_costs,
  public.show_lineup,
  public.show_schedule_edits,
  public.show_schedule_items,
  public.show_series,
  public.show_ticket_private,
  public.show_ticket_status,
  public.shows,
  public.user_artists,
  public.user_badges,
  public.venue_aliases,
  public.venues
  from public, anon, authenticated, service_role;
grant delete on table public.push_subscriptions
  to authenticated;
grant delete, select on table public.artist_bucket_history,
  public.artist_bucket_list,
  public.companion_arrivals,
  public.companion_checklist_items,
  public.companion_set_picks,
  public.festival_branding,
  public.festival_costs,
  public.festival_info_items,
  public.member_goals,
  public.notification_preferences,
  public.notification_settings,
  public.notifications,
  public.show_schedule_items,
  public.show_series,
  public.show_ticket_status,
  public.venues
  to authenticated;
grant select on table public.artist_popularity,
  public.attendance_reviews,
  public.explore_home_dismissal,
  public.explore_progress,
  public.job_runs,
  public.member_attendance_state,
  public.member_preferences,
  public.rsvp_guests,
  public.show_attendance_entries,
  public.show_attendance_selections,
  public.show_companion,
  public.show_lineup,
  public.show_schedule_edits,
  public.show_ticket_private,
  public.venue_aliases
  to authenticated;
grant delete, insert, select, update on table public.app_admins,
  public.artists,
  public.discord_annual_posts,
  public.invitation_legacy_identities,
  public.invitations,
  public.legacy_identities,
  public.merch_item_images,
  public.merch_items,
  public.notification_deliveries,
  public.profiles,
  public.releases,
  public.rsvps,
  public.secret_badge_definitions,
  public.show_costs,
  public.shows,
  public.user_artists
  to service_role;
grant insert on table public.artist_identity_decisions
  to service_role;
grant select on table public.discord_release_posts,
  public.discord_rsvps,
  public.discord_user_mapping,
  public.show_announcement_jobs,
  public.show_attendance_public_summary,
  public.user_badges
  to service_role;
grant delete, select on table public.merch_item_images,
  public.merch_items,
  public.rsvps,
  public.show_costs,
  public.shows,
  public.user_artists
  to authenticated;
grant select on table public.artists,
  public.profiles,
  public.releases,
  public.user_badges
  to authenticated;
grant delete, insert, select, update on table public.job_runs,
  public.notifications
  to service_role;
grant delete, select, update on table public.push_subscriptions
  to service_role;
grant select on table public.member_attendance_state,
  public.notification_preferences,
  public.notification_settings,
  public.show_attendance_entries,
  public.show_attendance_selections,
  public.show_lineup
  to service_role;
grant insert (artist_id, alerts), update (alerts)
  on table public.artist_bucket_list to authenticated;
grant insert (artist_name, spotify_id, spotify_url, image_url, is_active, disambiguation), update (artist_name, spotify_id, spotify_url, image_url, disambiguation)
  on table public.artists to authenticated;
grant insert (user_id, show_id, status, reviewed_at), update (status, reviewed_at)
  on table public.attendance_reviews to authenticated;
grant insert (user_id, show_id)
  on table public.companion_arrivals to authenticated;
grant insert (user_id, show_id, builtin, label, done), update (done)
  on table public.companion_checklist_items to authenticated;
grant insert (user_id, item_id)
  on table public.companion_set_picks to authenticated;
grant insert (dismissed_at)
  on table public.explore_home_dismissal to authenticated;
grant insert (guide_key, revision), update (revision)
  on table public.explore_progress to authenticated;
grant insert (series_id, accent), update (accent)
  on table public.festival_branding to authenticated;
grant insert (series_id, user_id, category, amount_minor, currency, note), update (category, amount_minor, currency, note)
  on table public.festival_costs to authenticated;
grant insert (series_id, kind, title, body, url, sort_order), update (kind, title, body, url, sort_order)
  on table public.festival_info_items to authenticated;
grant insert (kind, target, artist_id, period_kind, period_start, period_end), update (kind, target, artist_id, period_kind, period_start, period_end, celebrated_at)
  on table public.member_goals to authenticated;
grant insert (user_id, show_expenses_by_default, share_attendance_names, account_checklist_dismissed_at), update (show_expenses_by_default, share_attendance_names, account_checklist_dismissed_at)
  on table public.member_preferences to authenticated;
grant insert (username, user_id, claim_number), select (username, user_id, claim_number, claimed_at)
  on table public.member_usernames to authenticated;
grant insert (merch_item_id, image_url, display_order), update (image_url, display_order)
  on table public.merch_item_images to authenticated;
grant insert (artist_name, artist_id, show_id, name, category, variant, quantity, condition, purchase_date, purchase_price_minor, currency, purchase_source, is_signed, is_limited_edition, is_custom, notes, user_id), update (artist_name, artist_id, show_id, name, category, variant, quantity, condition, purchase_date, purchase_price_minor, currency, purchase_source, is_signed, is_limited_edition, is_custom, notes)
  on table public.merch_items to authenticated;
grant select (id, user_id, channel, status, attempts, scheduled_for, sent_at, error_code, created_at)
  on table public.notification_deliveries to authenticated;
grant insert (user_id, category, in_app, push), update (in_app, push)
  on table public.notification_preferences to authenticated;
grant insert (user_id, quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details, festival_lead_minutes), update (quiet_enabled, quiet_start, quiet_end, timezone, reminder_lead, lock_screen_details, festival_lead_minutes)
  on table public.notification_settings to authenticated;
grant insert (user_id, category, kind, title, body, url, reason, topic, dedup_key, in_app), update (read_at, dismissed_at)
  on table public.notifications to authenticated;
grant update (display_name, avatar_url, theme_id, appearance_mode, username, bio, pronouns)
  on table public.profiles to authenticated;
grant select (id, user_id, label, endpoint_digest, created_at, last_success_at)
  on table public.push_subscriptions to authenticated;
grant insert (show_id, details, hidden), update (details, hidden)
  on table public.show_companion to authenticated;
grant insert (show_id, category, amount_minor, currency, note, user_id), update (category, amount_minor, currency, note)
  on table public.show_costs to authenticated;
grant insert (show_id, kind, label, entry_id, stage, starts_at, ends_at), update (kind, label, entry_id, stage, starts_at, ends_at)
  on table public.show_schedule_items to authenticated;
grant insert (name, description, artwork_url, type), update (name, description, artwork_url, type)
  on table public.show_series to authenticated;
grant select (id, type)
  on table public.show_series to service_role;
grant insert (show_id, user_id, question_state, provider_override, access_method), update (question_state, provider_override, access_method, updated_at)
  on table public.show_ticket_private to authenticated;
grant insert (show_id, user_id, status), update (status)
  on table public.show_ticket_status to authenticated;
grant insert (title, date_time, venue, ticket_url, notes, time_local, city, spotify_url, apple_music_url, google_photos_url, poster_url, ticket_provider, series_id, venue_id), update (title, date_time, venue, ticket_url, notes, time_local, city, spotify_url, apple_music_url, google_photos_url, poster_url, ticket_provider, series_id, venue_id)
  on table public.shows to authenticated;
grant insert (artist_id, user_id)
  on table public.user_artists to authenticated;
grant insert (name, city, address, image_url), update (name, city, address, image_url)
  on table public.venues to authenticated;
grant select (id, city, region, country)
  on table public.venues to service_role;
revoke all on sequence private.apple_music_release_runs_id_seq,
  private.apple_music_requests_id_seq,
  private.audit_changes_id_seq,
  private.audit_events_id_seq,
  private.consolidation_archive_id_seq,
  private.invitation_email_sends_id_seq,
  private.notification_events_id_seq
  from public, anon, authenticated, service_role;

-- ====================================================================================================================
-- Function privileges
-- ====================================================================================================================
revoke all on function private.account_is_active(p_user uuid),
  private.account_lifecycle_hold(p_user uuid),
  private.admin_like(p_query text),
  private.allowed_awards(p_awards jsonb),
  private.append_show_import_lineup(p_id uuid, p_lineup jsonb, p_revision integer),
  private.apply_artist_apple_music(p_artist_id uuid, p_id text, p_url text, p_expected text),
  private.apply_legacy_claims(p_user uuid),
  private.apply_show_destination(),
  private.artist_dependency_counts(p_artist uuid),
  private.artist_dependent_badge(p_key text),
  private.artist_merge_plan(p_source uuid, p_target uuid),
  private.artist_name_key(p_name text),
  private.artist_summary(p_artist uuid),
  private.assign_entity_slug(),
  private.attach_legacy_records(p_user uuid, p_names text[]),
  private.audit_actor(OUT kind text, OUT id uuid, OUT name text, OUT username text, OUT is_admin boolean),
  private.audit_artist_note(p_artist_id uuid, p_changes jsonb),
  private.audit_begin_import(p_label text),
  private.audit_change(p_rule text, p_from jsonb, p_to jsonb),
  private.audit_count_import(p_table text, p_operation text),
  private.audit_date(p_at timestamp with time zone),
  private.audit_discord_configuration(p_entity_id uuid, p_label text, p_before jsonb, p_after jsonb),
  private.audit_event(),
  private.audit_history(p_identity_ids uuid[], p_user uuid, p_from text, p_to text),
  private.audit_image(p_url text),
  private.audit_import_close(),
  private.audit_lineup(),
  private.audit_lineup_close(),
  private.audit_lineup_snapshot(p_show_id uuid),
  private.audit_link(p_url text, p_paths boolean),
  private.audit_merge(p_first jsonb, p_next jsonb),
  private.audit_name(p_type text, p_id uuid),
  private.audit_note_replacement(p_show_id uuid, p_old uuid, p_new uuid),
  private.audit_release_apple_music(p_release_id uuid, p_changes jsonb),
  private.audit_row(),
  private.audit_rules(),
  private.audit_safe_paths(),
  private.audit_show_date(p_id uuid),
  private.audit_show_note(p_show_id uuid, p_changes jsonb),
  private.audit_timetable(),
  private.audit_timetable_close(),
  private.audit_timetable_snapshot(p_show_id uuid),
  private.audit_venue_note(p_venue_id uuid, p_changes jsonb),
  private.badge_registry(),
  private.bump_badge_input_epoch(),
  private.cancel_presale(p_presale_id uuid),
  private.carry_attendance_to_duplicate(),
  private.claim_apple_music_slot(p_kind text),
  private.claim_entity_slug(p_type text, p_entity uuid, p_candidates text[]),
  private.claim_history_on_verified_email(),
  private.claim_show_import(p_id uuid, p_digest text),
  private.clear_rsvp_guests(),
  private.complete_show_import(p_id uuid, p_result jsonb),
  private.consolidate_accounts(p_canonical uuid, p_secondary uuid, p_administrator uuid, p_ownership_basis text, p_digest text, p_confirm text, p_adopt_photo boolean, p_adopt_bio boolean),
  private.consolidation_fingerprint(p_user uuid),
  private.consolidation_plan(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean),
  private.counting_dependent_badge(p_key text),
  private.discord_destination(p_kind text),
  private.discord_text(p_text text),
  private.entity_slug_candidates(p_type text, p_row jsonb),
  private.explore_progress_enabled(),
  private.explore_progress_guard(),
  private.finalize_presale_announcement(),
  private.get_registration_settings(),
  private.guard_artist_spotify_identity(),
  private.guard_auth_user_delete(),
  private.guard_oauth_identity_email(),
  private.guard_registration_insert(),
  private.guard_series_with_recycled_shows(),
  private.guard_show_announcement_job(),
  private.guard_show_removal(),
  private.handle_new_auth_user(),
  private.has_primary_session(),
  private.has_registration_email(p_email text),
  private.history_association_plan(p_user uuid, p_identity_ids uuid[]),
  private.history_identity_state(p_user uuid, p_identity uuid),
  private.history_release_blocker(p_user uuid, p_identity uuid),
  private.holds_invitation_proof(p_user uuid, p_invitation uuid, p_email text),
  private.import_duplicate_kind(a_title text, a_time text, a_venue_id uuid, a_venue text, a_city text, a_artists text[], b_title text, b_time text, b_venue_id uuid, b_venue text, b_city text, b_artists text[]),
  private.import_name_key(p_value text),
  private.invitation_email_counted(p_status text),
  private.invitation_token_issued(),
  private.is_admin(),
  private.is_member(),
  private.is_placeholder_venue(p_value text),
  private.is_reserved_username(p_username text),
  private.keep_introduction_claim(),
  private.limit_companion_checklist(),
  private.lineup_artist_key(p_artist uuid, p_name text),
  private.list_registration_members(p_offset integer),
  private.lock_checked_show_write(),
  private.lock_member_for_removal(p_user uuid),
  private.make_show_announcement_job(p_show_id uuid, p_event_at timestamp with time zone),
  private.member_goals_guard(),
  private.member_removal_digest(p_plan jsonb),
  private.member_removal_plan(p_user uuid),
  private.move_consolidated_presales(),
  private.past_search_fold(p_value text),
  private.popularity_year_ok(p_year integer),
  private.presale_reminder_by_code(p_guild_id text, p_code text),
  private.presale_takes_subscriptions(p_reminder public.presale_deliveries),
  private.preview_consolidation(p_canonical uuid, p_secondary uuid, p_adopt_photo boolean, p_adopt_bio boolean),
  private.protect_artist_identity_decision(),
  private.protect_badge_archive(),
  private.protect_deployment_identity(),
  private.record_discord_claim(p_kind text),
  private.record_invitation_proof(),
  private.record_show_change(),
  private.record_show_creator(),
  private.recycle_show_rows(p_ids uuid[], p_note text, p_actor uuid),
  private.recycled_show_ids(),
  private.recycling_ids(p_ids uuid[]),
  private.refuse_recycled_show_reference(),
  private.refuse_revoked_secret_award(),
  private.registration_rejection(p_mode text, p_email text, p_provider text, p_anonymous boolean, p_email_verified boolean, p_token text),
  private.release_apple_music_counts(p_now timestamp with time zone),
  private.release_apple_music_status(p_id text, p_method text, p_disabled boolean, p_outcome text),
  private.release_credits_tracked_artist(p_artist_id uuid, p_artists jsonb),
  private.release_presales_of_deleted_show(),
  private.remove_member_data(p_user uuid, p_actor uuid, p_confirm text, p_digest text),
  private.require_discord_server(p_guild_id text),
  private.require_festival_group(),
  private.require_invitation_admin(),
  private.require_removal_count(p_actual bigint, p_plan jsonb, p_path text[]),
  private.require_time_zone(p_time_zone text),
  private.revoke_invitations_of_removed_member(),
  private.schedule_presale_deliveries(p_presale_id uuid, p_starts_at timestamp with time zone),
  private.search_key(p_value text),
  private.search_rank(p_name text, p_other text, p_query text),
  private.secret_badge_lifecycle(),
  private.secret_badge_revocation(),
  private.secret_twin_key(p_key text),
  private.seed_legacy_identities(),
  private.set_registration_mode(p_mode text, p_expected_revision integer),
  private.show_announcement_date(p_event_at timestamp with time zone),
  private.show_announcement_time(p_event_date date),
  private.show_dependency_counts(p_ids uuid[]),
  private.show_has_other_member_records(p_show uuid, p_actor uuid),
  private.show_is_recycled(p_show_id uuid),
  private.show_lineup_names(p_show_artists jsonb),
  private.show_self_delete_state(p_show uuid, p_actor uuid),
  private.show_self_delete_window(),
  private.skip_recycled_show_job(),
  private.slug_text(p_value text, p_max integer),
  private.stamp_festival_cost_created(),
  private.stamp_secret_first_award(),
  private.stamp_show_cost_created(),
  private.strip_identity_invite_token(),
  private.strip_invite_token(),
  private.sync_billing_entry_ids(),
  private.sync_show_announcement_job(),
  private.sync_show_recycling(),
  private.venue_alias_list(p_venue_id uuid),
  private.venue_duplicate_pairs(),
  private.venue_key(p_value text),
  private.venue_loose_key(p_value text),
  private.venue_name_taken(p_city text, p_key text, p_ignore uuid[]),
  private.venue_time_zone_is_valid(),
  public.add_venue_alias(p_venue_id uuid, p_alias text),
  public.admin_apple_music_release_status(),
  public.admin_apply_invitation_claims(p_invitation uuid),
  public.admin_apply_legacy_claims(p_user uuid),
  public.admin_artist_merge_preview(p_source uuid, p_target uuid),
  public.admin_associate_history(p_user uuid, p_identity_ids uuid[], p_confirm text, p_digest text),
  public.admin_audit_actors(),
  public.admin_audit_log(p_filter jsonb),
  public.admin_data_overview(),
  public.admin_discord_deliveries(p_kind text, p_status text, p_limit integer, p_offset integer),
  public.admin_discord_settings(),
  public.admin_explore_counts(),
  public.admin_history_association_preview(p_user uuid, p_identity_ids uuid[]),
  public.admin_member_history(p_user uuid),
  public.admin_member_removal_preview(p_user uuid),
  public.admin_merge_artists(p_source uuid, p_target uuid, p_expected text, p_resolution jsonb),
  public.admin_notification_summary(),
  public.admin_recycled_shows(p jsonb),
  public.admin_release_apple_music(p_filter jsonb),
  public.admin_release_history(p_user uuid, p_identity uuid, p_digest text),
  public.admin_remove_member(p_user uuid, p_confirm text, p_digest text),
  public.admin_seed_legacy_identities(),
  public.admin_set_discord_destination(p_kind text, p_channel_id text, p_role_id text, p_announce_from date, p_time_zone text),
  public.admin_set_discord_server(p_guild_id text, p_time_zone text),
  public.admin_show_directory(p jsonb),
  public.admin_show_recycle_preview(p_ids uuid[]),
  public.admin_venue_directory(p jsonb),
  public.admin_venue_duplicates(),
  public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer, p_started_by uuid),
  public.apple_music_release_worker_finish(p_run bigint, p_unprocessed jsonb, p_requests integer, p_stop text),
  public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text, p_id text, p_url text, p_kind text),
  public.archive_double_counted_badges(p_user uuid, p_badge_epoch text, p_identity_ids uuid[], p_items jsonb),
  public.artist_releases(p_artist uuid, p_since date),
  public.assign_presale_reminder_display_id(),
  public.attendance_overrides(p_show_ids uuid[]),
  public.attendance_review_shows(p_show_ids uuid[]),
  public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb),
  public.award_show_tracker_expert(p_user uuid, p_guides jsonb),
  public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[]),
  public.begin_popularity_batch(),
  public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[]),
  public.bot_cancel_presale_reminder(p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean),
  public.bot_create_presale(p_guild_id text, p_actor_user_id text, p_description text, p_starts_at timestamp with time zone, p_time_zone text, p_presale_code text),
  public.bot_get_discord_settings(),
  public.bot_list_presale_subscribers(p_guild_id text, p_code text),
  public.bot_list_presales(p_guild_id text, p_limit integer),
  public.bot_set_presale_code(p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean, p_presale_code text),
  public.bot_set_presale_settings(p_guild_id text, p_actor_user_id text, p_actor_can_manage boolean, p_channel_id text, p_role_id text, p_time_zone text),
  public.bot_subscribe_presale(p_guild_id text, p_code text, p_discord_user_id text),
  public.bot_unsubscribe_presale(p_guild_id text, p_code text, p_discord_user_id text),
  public.calendar_feed_events(p_token_hash text),
  public.cancel_show_presale(p_presale_id uuid),
  public.claim_apple_music_request(p_kind text),
  public.claim_apple_music_worker_request(p_kind text),
  public.claim_badge_notifications(),
  public.claim_introduction(),
  public.claim_invitation_email(p_invitation uuid, p_token_issued_at timestamp with time zone, p_limit integer, p_cooldown_seconds integer),
  public.claim_my_legacy_identities(),
  public.claim_notification_deliveries(p_limit integer, p_lease_seconds integer),
  public.claim_popularity_request(),
  public.claim_presale_deliveries(p_limit integer),
  public.claim_release_announcements(p_limit integer),
  public.claim_show_announcement_jobs(p_limit integer),
  public.claimed_duplicate_rsvps(p_show_ids uuid[]),
  public.complete_badge_reveals(p_ids text[]),
  public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text, p_retry_seconds integer),
  public.complete_notification_events(p_ids bigint[]),
  public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb),
  public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb),
  public.delete_my_show(p_show_id uuid),
  public.delete_unused_artist(p_artist_id uuid),
  public.dismiss_my_account_checklist(),
  public.end_popularity_batch(),
  public.feature_enabled(p_feature text),
  public.finish_invitation_email(p_send_id bigint, p_status text, p_failure text, p_message_id text),
  public.finish_job_run(p_id uuid, p_status text, p_summary jsonb, p_error text),
  public.finish_presale_delivery(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.finish_release_announcement(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.finish_show_announcement_job(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.get_my_calendar_feed(),
  public.get_registration_mode(),
  public.get_registration_settings(),
  public.global_search(p_query text),
  public.hook_before_user_created(event jsonb),
  public.invitation_email_state(p_limit integer),
  public.invitation_preview(p_token text),
  public.link_artist_spotify(p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text, p_image_url text, p_candidates jsonb),
  public.link_artists_apple_music(p_items jsonb),
  public.list_artist_identity_decisions(p_status text, p_limit integer),
  public.list_registration_members(p_offset integer),
  public.list_show_presales(p_show_id uuid),
  public.mark_legacy_reconciled(p_user uuid, p_identity_ids uuid[]),
  public.member_badges(p_member uuid),
  public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer),
  public.my_show_self_delete_windows(p_show_ids uuid[]),
  public.next_popularity_artists(p_year integer, p_limit integer, p_refresh boolean),
  public.notification_active_members(p_ids uuid[]),
  public.notification_bucket_list_candidates(p_now timestamp with time zone),
  public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_show_audience(p_show uuid),
  public.pending_legacy_reconciliation(p_user uuid),
  public.popularity_status(p_year integer),
  public.purge_recycled_shows(p_ids uuid[]),
  public.reactivate_secret_badge(p_id uuid, p_reason text),
  public.read_badge_input_epoch(),
  public.read_due_notification_events(p_limit integer),
  public.record_artist_popularity(p_artist_id uuid, p_year integer, p_spotify_id text, p_values jsonb),
  public.record_badge_backfill(p_summary jsonb),
  public.record_show_import_poster(p_id uuid, p_hash text, p_url text),
  public.recover_stale_announcement_claims(),
  public.recycle_shows(p_ids uuid[], p_note text),
  public.regenerate_invitation_link(p_invitation uuid, p_token_hash text, p_days integer),
  public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text),
  public.release_feed(p_since date),
  public.release_show_import_posters(p_id uuid),
  public.relist_bucket_artist(p_artist_id uuid),
  public.remove_discord_rsvp_from_main(),
  public.remove_venue_alias(p_venue_id uuid, p_alias text),
  public.resolve_entity_slug(p_type text, p_slug text),
  public.restore_recycled_shows(p_ids uuid[]),
  public.retry_failed_release_apple_music(),
  public.review_artist_identity_decision(p_id uuid, p_action text, p_note text),
  public.revoke_my_calendar_feed(),
  public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer),
  public.rotate_my_calendar_feed(p_token_hash text),
  public.run_notification_maintenance(),
  public.run_show_import(p_id uuid, p_digest text, p_batch jsonb),
  public.save_attendance_review(p_show_id uuid, p_status text),
  public.save_attendance_selection(p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[], p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamp with time zone, p_revoke jsonb),
  public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb),
  public.save_my_notification_settings(p_categories jsonb, p_settings jsonb),
  public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text),
  public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer),
  public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb),
  public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean),
  public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb),
  public.save_show_presale(p_show_id uuid, p_presale_id uuid, p_type text, p_starts_at timestamp with time zone, p_time_zone text, p_provider text, p_link text, p_code text),
  public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[]),
  public.search_past_show_ids(p_search text, p_rsvp text, p_sort text, p_now timestamp with time zone, p_offset integer, p_limit integer),
  public.set_apple_music_release_matching(p_enabled boolean),
  public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text),
  public.set_artist_soundcloud(p_artist_id uuid, p_url text, p_expected_url text),
  public.set_feature_enabled(p_feature text, p_enabled boolean),
  public.set_my_attendance_name_sharing(p_share boolean),
  public.set_my_expense_visibility(p_show boolean),
  public.set_my_guests(p_show_id uuid, p_guests integer),
  public.set_my_rsvp(p_show_id uuid, p_status text),
  public.set_my_username(p_username text),
  public.set_registration_mode(p_mode text, p_expected_revision integer),
  public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text, p_search_disabled boolean),
  public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean),
  public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer),
  public.set_venue_region(p_venue_id uuid, p_region text, p_country text),
  public.set_venue_time_zone(p_venue_id uuid, p_time_zone text),
  public.show_announcement_payload(p_job_id uuid),
  public.show_attendee_summary(p_show_id uuid),
  public.show_import_status(p_id uuid),
  public.start_job_run(p_job text, p_lease_seconds integer),
  public.start_popularity_refresh(p_year integer),
  public.started_show_years(p_before timestamp with time zone),
  public.sync_discord_rsvp_to_main(),
  public.update_updated_at_column()
  from public, anon, authenticated, service_role;
grant execute on function public.get_registration_mode(),
  public.invitation_preview(p_token text)
  to anon;
grant execute on function private.admin_like(p_query text),
  private.append_show_import_lineup(p_id uuid, p_lineup jsonb, p_revision integer),
  private.claim_show_import(p_id uuid, p_digest text),
  private.complete_show_import(p_id uuid, p_result jsonb),
  private.get_registration_settings(),
  private.import_duplicate_kind(a_title text, a_time text, a_venue_id uuid, a_venue text, a_city text, a_artists text[], b_title text, b_time text, b_venue_id uuid, b_venue text, b_city text, b_artists text[]),
  private.import_name_key(p_value text),
  private.is_admin(),
  private.is_member(),
  private.is_reserved_username(p_username text),
  private.list_registration_members(p_offset integer),
  private.lock_checked_show_write(),
  private.past_search_fold(p_value text),
  private.recycled_show_ids(),
  private.search_key(p_value text),
  private.search_rank(p_name text, p_other text, p_query text),
  private.set_registration_mode(p_mode text, p_expected_revision integer),
  private.show_is_recycled(p_show_id uuid),
  private.venue_duplicate_pairs(),
  private.venue_key(p_value text),
  private.venue_loose_key(p_value text),
  public.add_venue_alias(p_venue_id uuid, p_alias text),
  public.admin_apple_music_release_status(),
  public.admin_artist_merge_preview(p_source uuid, p_target uuid),
  public.admin_associate_history(p_user uuid, p_identity_ids uuid[], p_confirm text, p_digest text),
  public.admin_audit_actors(),
  public.admin_audit_log(p_filter jsonb),
  public.admin_data_overview(),
  public.admin_discord_deliveries(p_kind text, p_status text, p_limit integer, p_offset integer),
  public.admin_discord_settings(),
  public.admin_explore_counts(),
  public.admin_history_association_preview(p_user uuid, p_identity_ids uuid[]),
  public.admin_member_history(p_user uuid),
  public.admin_member_removal_preview(p_user uuid),
  public.admin_merge_artists(p_source uuid, p_target uuid, p_expected text, p_resolution jsonb),
  public.admin_notification_summary(),
  public.admin_recycled_shows(p jsonb),
  public.admin_release_apple_music(p_filter jsonb),
  public.admin_release_history(p_user uuid, p_identity uuid, p_digest text),
  public.admin_remove_member(p_user uuid, p_confirm text, p_digest text),
  public.admin_set_discord_destination(p_kind text, p_channel_id text, p_role_id text, p_announce_from date, p_time_zone text),
  public.admin_set_discord_server(p_guild_id text, p_time_zone text),
  public.admin_show_directory(p jsonb),
  public.admin_show_recycle_preview(p_ids uuid[]),
  public.admin_venue_directory(p jsonb),
  public.admin_venue_duplicates(),
  public.artist_releases(p_artist uuid, p_since date),
  public.attendance_overrides(p_show_ids uuid[]),
  public.attendance_review_shows(p_show_ids uuid[]),
  public.begin_mixed_show_import(p_id uuid, p_batch jsonb, p_posters text[]),
  public.begin_popularity_batch(),
  public.begin_show_import(p_id uuid, p_digest text, p_show_count integer, p_posters text[]),
  public.cancel_show_presale(p_presale_id uuid),
  public.claim_apple_music_request(p_kind text),
  public.claim_badge_notifications(),
  public.claim_introduction(),
  public.claim_my_legacy_identities(),
  public.claim_popularity_request(),
  public.claimed_duplicate_rsvps(p_show_ids uuid[]),
  public.complete_badge_reveals(p_ids text[]),
  public.delete_my_show(p_show_id uuid),
  public.delete_unused_artist(p_artist_id uuid),
  public.dismiss_my_account_checklist(),
  public.end_popularity_batch(),
  public.feature_enabled(p_feature text),
  public.get_my_calendar_feed(),
  public.get_registration_settings(),
  public.global_search(p_query text),
  public.link_artist_spotify(p_artist_id uuid, p_spotify_id text, p_expected_spotify_id text, p_expected_image_url text, p_image_url text, p_candidates jsonb),
  public.link_artists_apple_music(p_items jsonb),
  public.list_artist_identity_decisions(p_status text, p_limit integer),
  public.list_registration_members(p_offset integer),
  public.list_show_presales(p_show_id uuid),
  public.member_badges(p_member uuid),
  public.merge_venues(p_source uuid, p_target uuid, p_expected_shows integer),
  public.my_show_self_delete_windows(p_show_ids uuid[]),
  public.next_popularity_artists(p_year integer, p_limit integer, p_refresh boolean),
  public.popularity_status(p_year integer),
  public.purge_recycled_shows(p_ids uuid[]),
  public.record_artist_popularity(p_artist_id uuid, p_year integer, p_spotify_id text, p_values jsonb),
  public.record_show_import_poster(p_id uuid, p_hash text, p_url text),
  public.recycle_shows(p_ids uuid[], p_note text),
  public.register_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_label text),
  public.release_feed(p_since date),
  public.release_show_import_posters(p_id uuid),
  public.relist_bucket_artist(p_artist_id uuid),
  public.remove_venue_alias(p_venue_id uuid, p_alias text),
  public.resolve_entity_slug(p_type text, p_slug text),
  public.restore_recycled_shows(p_ids uuid[]),
  public.retry_failed_release_apple_music(),
  public.review_artist_identity_decision(p_id uuid, p_action text, p_note text),
  public.revoke_my_calendar_feed(),
  public.rotate_my_calendar_feed(p_token_hash text),
  public.run_show_import(p_id uuid, p_digest text, p_batch jsonb),
  public.save_attendance_review(p_show_id uuid, p_status text),
  public.save_festival_costs(p_series_id uuid, p_expected jsonb, p_changes jsonb),
  public.save_my_notification_settings(p_categories jsonb, p_settings jsonb),
  public.save_my_ticket(p_show_id uuid, p_status text, p_provider text, p_access text),
  public.save_show(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer),
  public.save_show_checked(p_show_id uuid, p_show jsonb, p_lineup jsonb, p_lineup_revision integer, p_expected jsonb),
  public.save_show_companion(p_show_id uuid, p_details text, p_hidden boolean),
  public.save_show_costs(p_show_id uuid, p_expected jsonb, p_changes jsonb),
  public.save_show_presale(p_show_id uuid, p_presale_id uuid, p_type text, p_starts_at timestamp with time zone, p_time_zone text, p_provider text, p_link text, p_code text),
  public.save_show_schedule(p_show_id uuid, p_items jsonb, p_known_ids uuid[]),
  public.search_past_show_ids(p_search text, p_rsvp text, p_sort text, p_now timestamp with time zone, p_offset integer, p_limit integer),
  public.set_apple_music_release_matching(p_enabled boolean),
  public.set_artist_apple_music(p_artist_id uuid, p_apple_music_id text, p_apple_music_url text, p_expected_id text),
  public.set_artist_soundcloud(p_artist_id uuid, p_url text, p_expected_url text),
  public.set_feature_enabled(p_feature text, p_enabled boolean),
  public.set_my_attendance_name_sharing(p_share boolean),
  public.set_my_expense_visibility(p_show boolean),
  public.set_my_guests(p_show_id uuid, p_guests integer),
  public.set_my_rsvp(p_show_id uuid, p_status text),
  public.set_my_username(p_username text),
  public.set_registration_mode(p_mode text, p_expected_revision integer),
  public.set_release_apple_music(p_release_id uuid, p_id text, p_url text, p_kind text, p_expected_id text, p_search_disabled boolean),
  public.set_release_apple_music_search(p_release_id uuid, p_disabled boolean),
  public.set_show_lineup(p_show_id uuid, p_lineup jsonb, p_expected_revision integer),
  public.set_venue_region(p_venue_id uuid, p_region text, p_country text),
  public.set_venue_time_zone(p_venue_id uuid, p_time_zone text),
  public.show_attendee_summary(p_show_id uuid),
  public.show_import_status(p_id uuid),
  public.start_popularity_refresh(p_year integer),
  public.started_show_years(p_before timestamp with time zone)
  to authenticated;
grant execute on function public.admin_apply_invitation_claims(p_invitation uuid),
  public.admin_apply_legacy_claims(p_user uuid),
  public.admin_seed_legacy_identities(),
  public.apple_music_release_worker_begin(p_trigger text, p_limit integer, p_lease_seconds integer, p_started_by uuid),
  public.apple_music_release_worker_finish(p_run bigint, p_unprocessed jsonb, p_requests integer, p_stop text),
  public.apple_music_release_worker_record(p_run bigint, p_release_id uuid, p_claim uuid, p_outcome text, p_id text, p_url text, p_kind text),
  public.archive_double_counted_badges(p_user uuid, p_badge_epoch text, p_identity_ids uuid[], p_items jsonb),
  public.award_badges(p_user uuid, p_badge_epoch text, p_awards jsonb),
  public.award_show_tracker_expert(p_user uuid, p_guides jsonb),
  public.bot_cancel_presale_reminder(p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean),
  public.bot_create_presale(p_guild_id text, p_actor_user_id text, p_description text, p_starts_at timestamp with time zone, p_time_zone text, p_presale_code text),
  public.bot_get_discord_settings(),
  public.bot_list_presale_subscribers(p_guild_id text, p_code text),
  public.bot_list_presales(p_guild_id text, p_limit integer),
  public.bot_set_presale_code(p_guild_id text, p_display_number integer, p_actor_user_id text, p_actor_can_manage boolean, p_presale_code text),
  public.bot_set_presale_settings(p_guild_id text, p_actor_user_id text, p_actor_can_manage boolean, p_channel_id text, p_role_id text, p_time_zone text),
  public.bot_subscribe_presale(p_guild_id text, p_code text, p_discord_user_id text),
  public.bot_unsubscribe_presale(p_guild_id text, p_code text, p_discord_user_id text),
  public.calendar_feed_events(p_token_hash text),
  public.claim_apple_music_worker_request(p_kind text),
  public.claim_invitation_email(p_invitation uuid, p_token_issued_at timestamp with time zone, p_limit integer, p_cooldown_seconds integer),
  public.claim_notification_deliveries(p_limit integer, p_lease_seconds integer),
  public.claim_presale_deliveries(p_limit integer),
  public.claim_release_announcements(p_limit integer),
  public.claim_show_announcement_jobs(p_limit integer),
  public.complete_notification_delivery(p_id uuid, p_outcome text, p_error text, p_retry_seconds integer),
  public.complete_notification_events(p_ids bigint[]),
  public.correct_badge_dates(p_user uuid, p_badge_epoch text, p_corrections jsonb),
  public.create_artist_with_decision(p_artist jsonb, p_actor uuid, p_role text, p_candidates jsonb),
  public.finish_invitation_email(p_send_id bigint, p_status text, p_failure text, p_message_id text),
  public.finish_job_run(p_id uuid, p_status text, p_summary jsonb, p_error text),
  public.finish_presale_delivery(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.finish_release_announcement(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.finish_show_announcement_job(p_id uuid, p_outcome text, p_message_id text, p_error text),
  public.invitation_email_state(p_limit integer),
  public.mark_legacy_reconciled(p_user uuid, p_identity_ids uuid[]),
  public.notification_active_members(p_ids uuid[]),
  public.notification_bucket_list_candidates(p_now timestamp with time zone),
  public.notification_festival_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_reminder_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_review_candidates(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_review_shows(p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_series_days(p_series uuid[], p_from timestamp with time zone, p_to timestamp with time zone),
  public.notification_show_audience(p_show uuid),
  public.pending_legacy_reconciliation(p_user uuid),
  public.reactivate_secret_badge(p_id uuid, p_reason text),
  public.read_badge_input_epoch(),
  public.read_due_notification_events(p_limit integer),
  public.record_badge_backfill(p_summary jsonb),
  public.recover_stale_announcement_claims(),
  public.regenerate_invitation_link(p_invitation uuid, p_token_hash text, p_days integer),
  public.revoke_secret_badge(p_id uuid, p_reason text, p_expected_awards integer, p_expected_members integer),
  public.run_notification_maintenance(),
  public.save_attendance_selection(p_user uuid, p_show_id uuid, p_custom boolean, p_entry_ids uuid[], p_lineup_revision integer, p_state_version bigint, p_badge_epoch text, p_evaluated_at timestamp with time zone, p_revoke jsonb),
  public.show_announcement_payload(p_job_id uuid),
  public.start_job_run(p_job text, p_lease_seconds integer)
  to service_role;
grant execute on function public.hook_before_user_created(event jsonb)
  to supabase_auth_admin;
grant execute on function public.get_registration_mode(),
  public.invitation_preview(p_token text)
  to authenticated;
grant execute on function private.is_admin(),
  private.is_member()
  to service_role;

-- ====================================================================================================================
-- Row-level security policies
-- ====================================================================================================================
create policy artist_bucket_history_delete_own
  on public.artist_bucket_history
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy artist_bucket_history_select_own
  on public.artist_bucket_history
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy artist_bucket_list_delete_own
  on public.artist_bucket_list
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy artist_bucket_list_insert_own
  on public.artist_bucket_list
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy artist_bucket_list_select_own
  on public.artist_bucket_list
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy artist_bucket_list_update_own
  on public.artist_bucket_list
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy artist_popularity_select
  on public.artist_popularity
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy artists_insert_members
  on public.artists
  as permissive
  for insert
  to authenticated
  with check ((( SELECT private.is_member() AS is_member) AND (is_active IS FALSE)));
create policy artists_select_members
  on public.artists
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy artists_update_members
  on public.artists
  as permissive
  for update
  to authenticated
  using (( SELECT private.is_member() AS is_member))
  with check (( SELECT private.is_member() AS is_member));
create policy attendance_reviews_hide_recycled_show
  on public.attendance_reviews
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
-- 20261221100000: Only for a show that has started and that the member is Going to: the same attendance rule as everywhere (lib/attendance.ts).
create policy attendance_reviews_insert_own
  on public.attendance_reviews
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member) AND (EXISTS ( SELECT 1
   FROM public.shows s
  WHERE ((s.id = attendance_reviews.show_id) AND (s.date_time < now())))) AND (EXISTS ( SELECT 1
   FROM public.rsvps r
  WHERE ((r.show_id = attendance_reviews.show_id) AND (r.user_id = ( SELECT auth.uid() AS uid)) AND (r.status = 'going'::text))))));
create policy attendance_reviews_select_own
  on public.attendance_reviews
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy attendance_reviews_update_own
  on public.attendance_reviews
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member) AND (EXISTS ( SELECT 1
   FROM public.shows s
  WHERE ((s.id = attendance_reviews.show_id) AND (s.date_time < now())))) AND (EXISTS ( SELECT 1
   FROM public.rsvps r
  WHERE ((r.show_id = attendance_reviews.show_id) AND (r.user_id = ( SELECT auth.uid() AS uid)) AND (r.status = 'going'::text))))));
create policy companion_arrivals_delete_own
  on public.companion_arrivals
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
-- 20261227100000: Show recycling (FT-0304): the arrivals of a recycled show are invisible and unchangeable, and no check-in can name one, like every
-- other show record. They are not part of private.show_dependency_counts: an arrival is momentary, not something to count before a
-- show is recycled.
create policy companion_arrivals_hide_recycled_show
  on public.companion_arrivals
  as restrictive
  for all
  to authenticated
  using ((NOT private.show_is_recycled(show_id)))
  with check (true);
create policy companion_arrivals_insert_own
  on public.companion_arrivals
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member) AND (EXISTS ( SELECT 1
   FROM public.shows s
  WHERE ((s.id = companion_arrivals.show_id) AND ((now() >= (s.date_time - '24:00:00'::interval)) AND (now() <= (s.date_time + '72:00:00'::interval))))))));
create policy companion_arrivals_select_members
  on public.companion_arrivals
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy companion_checklist_items_delete_own
  on public.companion_checklist_items
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy companion_checklist_items_hide_recycled_show
  on public.companion_checklist_items
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy companion_checklist_items_insert_own
  on public.companion_checklist_items
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy companion_checklist_items_select_own
  on public.companion_checklist_items
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy companion_checklist_items_update_own
  on public.companion_checklist_items
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy companion_set_picks_delete_own
  on public.companion_set_picks
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
-- 20261222100000: Planned-set picks have no show_id: they belong to a schedule item, and a schedule item of a recycled show is invisible, so a pick is
-- visible (and changeable) only while its item is.
create policy companion_set_picks_hide_recycled_show
  on public.companion_set_picks
  as restrictive
  for all
  to authenticated
  using ((EXISTS ( SELECT 1
   FROM public.show_schedule_items i
  WHERE (i.id = companion_set_picks.item_id))))
  with check (true);
create policy companion_set_picks_insert_own
  on public.companion_set_picks
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member) AND (EXISTS ( SELECT 1
   FROM public.show_schedule_items i
  WHERE ((i.id = companion_set_picks.item_id) AND (i.kind = 'set'::text))))));
create policy companion_set_picks_select_members
  on public.companion_set_picks
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy explore_home_dismissal_insert_own
  on public.explore_home_dismissal
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy explore_home_dismissal_select_own
  on public.explore_home_dismissal
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy explore_progress_insert_own
  on public.explore_progress
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy explore_progress_select_own
  on public.explore_progress
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy explore_progress_update_own
  on public.explore_progress
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy festival_branding_delete_admins
  on public.festival_branding
  as permissive
  for delete
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy festival_branding_insert_admins
  on public.festival_branding
  as permissive
  for insert
  to authenticated
  with check ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy festival_branding_select_members
  on public.festival_branding
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy festival_branding_update_admins
  on public.festival_branding
  as permissive
  for update
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)))
  with check ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy festival_costs_delete_own
  on public.festival_costs
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy festival_costs_insert_own
  on public.festival_costs
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy festival_costs_select_own
  on public.festival_costs
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy festival_costs_update_own
  on public.festival_costs
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check ((user_id = ( SELECT auth.uid() AS uid)));
create policy festival_info_items_delete_admins
  on public.festival_info_items
  as permissive
  for delete
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy festival_info_items_insert_admins
  on public.festival_info_items
  as permissive
  for insert
  to authenticated
  with check ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy festival_info_items_select_members
  on public.festival_info_items
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy festival_info_items_update_admins
  on public.festival_info_items
  as permissive
  for update
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)))
  with check ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy job_runs_select_admins
  on public.job_runs
  as permissive
  for select
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy member_attendance_state_select_own
  on public.member_attendance_state
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_goals_delete_own
  on public.member_goals
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_goals_insert_own
  on public.member_goals
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_goals_select_own
  on public.member_goals
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_goals_update_own
  on public.member_goals
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_preferences_insert_own
  on public.member_preferences
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_preferences_select_own
  on public.member_preferences
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_preferences_update_own
  on public.member_preferences
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_usernames_insert_own
  on public.member_usernames
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy member_usernames_select_members
  on public.member_usernames
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy merch_item_images_all_own
  on public.merch_item_images
  as permissive
  for all
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND (EXISTS ( SELECT 1
   FROM public.merch_items m
  WHERE ((m.id = merch_item_images.merch_item_id) AND (m.user_id = ( SELECT auth.uid() AS uid)))))))
  with check ((EXISTS ( SELECT 1
   FROM public.merch_items m
  WHERE ((m.id = merch_item_images.merch_item_id) AND (m.user_id = ( SELECT auth.uid() AS uid))))));
create policy merch_items_delete_own
  on public.merch_items
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy merch_items_insert_own
  on public.merch_items
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy merch_items_select_own
  on public.merch_items
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy merch_items_update_own
  on public.merch_items
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check ((user_id = ( SELECT auth.uid() AS uid)));
create policy notification_deliveries_select_admins
  on public.notification_deliveries
  as permissive
  for select
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy notification_deliveries_select_own
  on public.notification_deliveries
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notification_preferences_delete_own
  on public.notification_preferences
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notification_preferences_insert_own
  on public.notification_preferences
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notification_preferences_select_own
  on public.notification_preferences
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notification_preferences_update_own
  on public.notification_preferences
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notification_settings_delete_own
  on public.notification_settings
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notification_settings_insert_own
  on public.notification_settings
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notification_settings_select_own
  on public.notification_settings
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notification_settings_update_own
  on public.notification_settings
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notifications_delete_own
  on public.notifications
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy notifications_insert_own_achievement
  on public.notifications
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member) AND (category = 'achievements'::text) AND (kind = 'achievement.unlocked'::text)));
create policy notifications_select_own
  on public.notifications
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member) AND in_app AND (cancelled_at IS NULL) AND (visible_at <= now())));
create policy notifications_update_own
  on public.notifications
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member) AND in_app AND (cancelled_at IS NULL) AND (visible_at <= now())))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy profiles_select_members
  on public.profiles
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy profiles_update_own
  on public.profiles
  as permissive
  for update
  to authenticated
  using (((id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check ((id = ( SELECT auth.uid() AS uid)));
create policy push_subscriptions_delete_own
  on public.push_subscriptions
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy push_subscriptions_select_own
  on public.push_subscriptions
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy releases_select_members
  on public.releases
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy rsvp_guests_hide_recycled_show
  on public.rsvp_guests
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy rsvp_guests_select_members
  on public.rsvp_guests
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy rsvps_delete_own
  on public.rsvps
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy rsvps_hide_recycled_show
  on public.rsvps
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy rsvps_select_members
  on public.rsvps
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy show_attendance_entries_hide_recycled_show
  on public.show_attendance_entries
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy show_attendance_entries_select_own
  on public.show_attendance_entries
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_attendance_selections_hide_recycled_show
  on public.show_attendance_selections
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy show_attendance_selections_select_own
  on public.show_attendance_selections
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_companion_hide_recycled_show
  on public.show_companion
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy show_companion_insert_admins
  on public.show_companion
  as permissive
  for insert
  to authenticated
  with check ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy show_companion_select_members
  on public.show_companion
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy show_companion_update_admins
  on public.show_companion
  as permissive
  for update
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)))
  with check ((( SELECT private.is_member() AS is_member) AND ( SELECT private.is_admin() AS is_admin)));
create policy show_costs_delete_own
  on public.show_costs
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_costs_hide_recycled_show
  on public.show_costs
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy show_costs_insert_own
  on public.show_costs
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_costs_select_own
  on public.show_costs
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_costs_update_own
  on public.show_costs
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check ((user_id = ( SELECT auth.uid() AS uid)));
create policy show_lineup_hide_recycled_show
  on public.show_lineup
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy show_lineup_select_members
  on public.show_lineup
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
-- 20261224110000: The stamp of a recycled show is invisible with the show (MIG-077's rule for every table with a show_id). It has no
-- write grant, and its only writer is the row trigger of show_schedule_items, which already refuses a recycled show, so it
-- needs no before-write check of its own.
create policy show_schedule_edits_hide_recycled_show
  on public.show_schedule_edits
  as restrictive
  for select
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)));
create policy show_schedule_edits_select_members
  on public.show_schedule_edits
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy show_schedule_items_delete_members
  on public.show_schedule_items
  as permissive
  for delete
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy show_schedule_items_hide_recycled_show
  on public.show_schedule_items
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy show_schedule_items_insert_members
  on public.show_schedule_items
  as permissive
  for insert
  to authenticated
  with check (( SELECT private.is_member() AS is_member));
create policy show_schedule_items_select_members
  on public.show_schedule_items
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy show_schedule_items_update_members
  on public.show_schedule_items
  as permissive
  for update
  to authenticated
  using (( SELECT private.is_member() AS is_member))
  with check (( SELECT private.is_member() AS is_member));
create policy show_series_delete_admins
  on public.show_series
  as permissive
  for delete
  to authenticated
  using (( SELECT private.is_admin() AS is_admin));
create policy show_series_insert_members
  on public.show_series
  as permissive
  for insert
  to authenticated
  with check (( SELECT private.is_member() AS is_member));
create policy show_series_select_members
  on public.show_series
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy show_series_update_members
  on public.show_series
  as permissive
  for update
  to authenticated
  using (( SELECT private.is_member() AS is_member))
  with check (( SELECT private.is_member() AS is_member));
create policy show_ticket_private_hide_recycled_show
  on public.show_ticket_private
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy show_ticket_private_insert_own
  on public.show_ticket_private
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_ticket_private_select_own
  on public.show_ticket_private
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_ticket_private_update_own
  on public.show_ticket_private
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_ticket_status_delete_own
  on public.show_ticket_status
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_ticket_status_hide_recycled_show
  on public.show_ticket_status
  as restrictive
  for all
  to authenticated
  using ((NOT COALESCE((show_id = ANY (( SELECT private.recycled_show_ids() AS recycled_show_ids)::uuid[])), false)))
  with check (true);
create policy show_ticket_status_insert_own
  on public.show_ticket_status
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy show_ticket_status_select_members
  on public.show_ticket_status
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy show_ticket_status_update_own
  on public.show_ticket_status
  as permissive
  for update
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)))
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy shows_delete_admins
  on public.shows
  as permissive
  for delete
  to authenticated
  using (( SELECT private.is_admin() AS is_admin));
create policy shows_insert_members
  on public.shows
  as permissive
  for insert
  to authenticated
  with check (( SELECT private.is_member() AS is_member));
create policy shows_select_members
  on public.shows
  as permissive
  for select
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND (recycled_at IS NULL)));
create policy shows_update_members
  on public.shows
  as permissive
  for update
  to authenticated
  using ((( SELECT private.is_member() AS is_member) AND (recycled_at IS NULL)))
  with check (( SELECT private.is_member() AS is_member));
create policy user_artists_delete_own
  on public.user_artists
  as permissive
  for delete
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy user_artists_insert_own
  on public.user_artists
  as permissive
  for insert
  to authenticated
  with check (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy user_artists_select_members
  on public.user_artists
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy user_badges_select_own
  on public.user_badges
  as permissive
  for select
  to authenticated
  using (((user_id = ( SELECT auth.uid() AS uid)) AND ( SELECT private.is_member() AS is_member)));
create policy venue_aliases_select_members
  on public.venue_aliases
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy venues_delete_admins
  on public.venues
  as permissive
  for delete
  to authenticated
  using (( SELECT private.is_admin() AS is_admin));
create policy venues_insert_members
  on public.venues
  as permissive
  for insert
  to authenticated
  with check (( SELECT private.is_member() AS is_member));
create policy venues_select_members
  on public.venues
  as permissive
  for select
  to authenticated
  using (( SELECT private.is_member() AS is_member));
create policy venues_update_members
  on public.venues
  as permissive
  for update
  to authenticated
  using (( SELECT private.is_member() AS is_member))
  with check (( SELECT private.is_member() AS is_member));

commit;
