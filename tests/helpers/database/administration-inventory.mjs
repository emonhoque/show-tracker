// V2.3.6 (FT-0408, DEC-1019): every database function and table rule that asks whether the caller is an administrator or holds a permission, and which
// answer it wants. `administrationChecks` (tests/db/features/admin-permissions-database.mjs) fails when the database has one that is not listed here, or
// one that asks for something else, and calls every listed one directly as each kind of person. A new function is added here with its rule on purpose.
//
//   'administrator'    full administrators only
//   '<area>.<right>'   that permission (lib/permissions.ts), and full administrators
//   'server'           the server's key alone may call it, naming an administrator as the audited actor
//   'part'             everybody the comment names may call it; being an administrator only changes what it does (each has its own checks)
//   'internal'         no API role may call it

export const PERMISSION_RULE = /^[a-z]+\.[a-z]+$/

export const FUNCTIONS = {
  // Asking itself, the audit log, accounts
  'private.may': 'part', 'private.require_permission': 'part', 'public.my_admin_access': 'part',
  'private.audit_actor': 'internal', 'private.audit_event': 'internal',
  'public.set_admin_permissions': 'administrator', 'public.admin_access_overview': 'administrator',
  'public.admin_audit_log': 'administrator', 'public.admin_audit_actors': 'administrator',
  'private.get_registration_settings': 'administrator', 'private.set_registration_mode': 'administrator', 'private.list_registration_members': 'administrator',
  'public.admin_member_removal_preview': 'administrator', 'public.admin_remove_member': 'administrator', 'private.member_removal_plan': 'internal', 'private.remove_member_data': 'internal',
  'public.admin_member_history': 'administrator', 'public.admin_associate_history': 'administrator', 'public.admin_history_association_preview': 'administrator', 'public.admin_release_history': 'administrator',
  'private.consolidate_accounts': 'internal', 'private.consolidation_plan': 'internal',
  // Accounts (V2.3.7)
  'private.require_account_admin': 'internal', 'public.admin_suspend_account': 'administrator', 'public.admin_lift_suspension': 'administrator', 'public.admin_release_deletion': 'administrator', 'public.admin_plan_deletion': 'administrator', 'public.admin_stop_deletion': 'administrator', 'public.admin_stop_deletion_for_member': 'administrator',
  'public.admin_appeals': 'administrator', 'public.admin_answer_appeal': 'administrator', 'public.admin_note_password_reset': 'administrator', 'public.admin_deletion_feedback': 'administrator',
  'private.require_invitation_admin': 'internal', 'public.claim_invitation_email': 'server', 'public.finish_invitation_email': 'server', 'public.invitation_email_state': 'server', 'public.regenerate_invitation_link': 'server',
  // Which features members have
  'public.apply_feature_changes': 'administrator', 'public.admin_features': 'administrator',
  'private.feature_open': 'part', 'private.feature_state': 'internal',
  // Members read them; a full administrator also sees what somebody without the feature chose or earned (tests/db/features/feature-switches-database.mjs)
  'public.member_hall_of_fame': 'part', 'public.show_sets_of_the_night': 'part', 'public.member_badges': 'part',
  'public.admin_explore_counts': 'administrator', 'public.admin_journal_store': 'administrator', 'public.set_journal_limits': 'administrator',
  // Corrections: which kinds of record somebody answers for comes from the "manage" permission of each (tests/db/features/corrections-database.mjs)
  'private.correction_kinds': 'internal', 'public.answer_correction': 'part', 'public.admin_corrections': 'part',
  // Secret badges
  'public.admin_secret_badges': 'badges.manage', 'public.create_secret_badge': 'badges.manage', 'public.change_secret_badge': 'badges.manage', 'public.delete_secret_badge': 'badges.manage',
  'public.revoke_secret_badge': 'badges.revoke', 'public.reactivate_secret_badge': 'badges.revoke', 'private.require_badge_revoker': 'internal',
  // Groups
  'public.delete_group': 'groups.delete', 'private.audit_festival': 'internal',
  'public.admin_badge_holds': 'administrator', 'public.decide_badge_hold': 'administrator',
  // Artists
  'public.set_artist_apple_music': 'artists.manage', 'public.link_artists_apple_music': 'artists.manage', 'public.set_artist_soundcloud': 'artists.manage', 'public.set_artist_platform_absent': 'artists.manage',
  'public.list_artist_identity_decisions': 'artists.manage', 'public.review_artist_identity_decision': 'artists.manage', 'public.link_artist_spotify': 'administrator', 
  // Whoever manages artists or releases searches with one shared allowance (releasePermissionsChecks).
  'public.claim_apple_music_request': 'part',
  'public.admin_artist_merge_preview': 'artists.merge', 'public.admin_merge_artists': 'artists.merge', 'public.delete_unused_artist': 'artists.merge', 'private.guard_artist_spotify_identity': 'internal',
  'public.unlink_artist_spotify': 'artists.manage', 'private.artist_merge_view': 'internal',
  'public.begin_popularity_batch': 'administrator', 'public.end_popularity_batch': 'administrator', 'public.claim_popularity_request': 'administrator', 'public.next_popularity_artists': 'administrator',
  'public.popularity_status': 'administrator', 'public.record_artist_popularity': 'administrator', 'public.start_popularity_refresh': 'administrator',
  // Releases
  'public.admin_release_apple_music': 'releases.manage', 'public.set_release_apple_music': 'releases.manage', 'public.set_release_apple_music_search': 'releases.manage',
  'public.admin_apple_music_release_status': 'administrator', 'public.set_apple_music_release_matching': 'administrator', 'public.retry_failed_release_apple_music': 'administrator',
  // Venues
  'public.admin_venue_directory': 'venues.manage', 'public.admin_venue_duplicates': 'venues.manage', 'public.add_venue_alias': 'venues.manage', 'public.remove_venue_alias': 'venues.manage', 'public.set_venue_region': 'venues.manage',
  'public.save_venue_guide': 'venues.manage', 'public.set_venue_stamp': 'venues.manage', 'public.merge_venues': 'venues.merge', 'public.delete_unused_venue': 'venues.merge', 'public.set_venue_time_zone': 'administrator', 'public.correct_venue_dates': 'server',
  // Groups
  'private.require_group_administrator': 'internal',
  // Shows
  'public.admin_show_directory': 'shows.manage', 'public.set_show_lifecycle': 'administrator', 'public.save_show_companion': 'shows.manage',
  'private.audit_day_of': 'internal',
  'public.list_show_presales': 'part', 'public.save_show_presale': 'part', 'public.cancel_show_presale': 'part',
  'public.recycle_shows': 'shows.recycle', 'public.restore_recycled_shows': 'shows.recycle', 'public.admin_recycled_shows': 'shows.recycle', 'public.admin_show_recycle_preview': 'shows.recycle', 'public.purge_recycled_shows': 'administrator',
  // Import, export and data checks
  'public.admin_data_overview': 'administrator', 'public.admin_data_transfers': 'administrator', 'public.record_data_export': 'administrator', 'public.run_data_import': 'administrator',
  'public.begin_show_import': 'administrator', 'public.run_show_package': 'administrator', 'public.show_import_status': 'administrator',
  'public.record_show_import_poster': 'administrator', 'public.release_show_import_posters': 'administrator',
  'private.apply_directory_change': 'part', 'private.check_import_epoch': 'administrator', 'private.check_schedule_times': 'internal', 'private.claim_show_import': 'administrator',
  'private.complete_show_import': 'administrator', 'private.keep_data_transfer': 'administrator', 'private.keep_import_holds': 'administrator', 'private.quiet_show_text': 'administrator',
  // Integrations and jobs
  'public.admin_notification_summary': 'administrator', 'public.admin_discord_deliveries': 'administrator', 'public.admin_discord_settings': 'administrator',
  'public.admin_set_discord_destination': 'administrator', 'public.admin_set_discord_server': 'administrator',
  // MIG-184: announcing a show on Discord.
  'public.request_show_announcement': 'administrator', 'public.show_announcement_state': 'administrator',
  // MIG-190: the alerts to the owner's phone. No delegated permission reaches them.
  'public.admin_alert_status': 'administrator', 'public.set_admin_alert_switch': 'administrator', 'public.claim_admin_alert_test': 'administrator',
  // MIG-192: how much each feature is used. Finished numbers, no member.
  'public.admin_feature_usage': 'administrator',
  // MIG-193: the member list with the time of the last activity.
  'public.admin_member_directory': 'administrator',
  // FT-0414: unified Spotify metadata refresh (full administrators only).
  'public.admin_spotify_refresh_status': 'administrator', 'public.set_spotify_refresh_enabled': 'administrator', 'public.end_spotify_refresh_wait': 'administrator', 'public.admin_spotify_refresh_daily_totals': 'administrator',
}

/** What a function asks besides its rule, only to leave something out of its answer (never to let somebody in). */
export const TELLS_LESS_WITHOUT = {
  'public.unlink_artist_spotify': ['badges.manage'], 'public.admin_merge_artists': ['badges.manage'], 'public.delete_unused_artist': ['badges.manage'],
}

/** Functions that ask through a shared one: what that one asks for counts as theirs. */
export const THROUGH = { require_badge_revoker: 'badges.revoke' }

/** Functions with a rule for people that the server's key may call too. None since MIG-176. */
export const ALSO_SERVER = []

/** Table rules, as `table.rule`. */
export const POLICIES = {
  'festival_branding.festival_branding_insert_managers': 'groups.manage', 'festival_branding.festival_branding_update_managers': 'groups.manage', 'festival_branding.festival_branding_delete_managers': 'groups.manage',
  'festival_info_items.festival_info_items_insert_managers': 'groups.manage', 'festival_info_items.festival_info_items_update_managers': 'groups.manage', 'festival_info_items.festival_info_items_delete_managers': 'groups.manage',
  'show_companion.show_companion_insert_managers': 'shows.manage', 'show_companion.show_companion_update_managers': 'shows.manage',
  'shows.shows_delete_admins': 'administrator',
  'job_runs.job_runs_select_admins': 'administrator', 'notification_deliveries.notification_deliveries_select_admins': 'administrator',
}
