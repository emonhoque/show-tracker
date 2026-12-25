# baseline-r1: what this archive holds

The files of the revision and the incremental migrations folded into the next one, unchanged. The next revision is generated from the catalog of a database built from exactly these files (scripts/generate-baseline.mjs) and verified against it (tests/infrastructure/baseline-generator.test.mjs).

| Version | File | Role | SHA-256 (start) | First line |
| --- | --- | --- | --- | --- |
| 20261211150000 | 20261211150000_baseline_r1_schema.sql | baseline-r1 file | fa37e90b56d3 | Show Tracker V2 · baseline revision r1 · file 1 of 3: structure |
| 20261211150100 | 20261211150100_baseline_r1_logic.sql | baseline-r1 file | d1eafe19c72d | Show Tracker V2 · baseline revision r1 · file 2 of 3: functions and triggers |
| 20261211150200 | 20261211150200_baseline_r1_security.sql | baseline-r1 file | 4e619bb1cd87 | Show Tracker V2 · baseline revision r1 · file 3 of 3: security: privileges and row-level security |
| 20261213120000 | 20261213120000_invitation_email_delivery.sql | folded incremental | f92ee6e1a01b | Show Tracker V2 · MIG-061 · invitation email delivery and link regeneration (B-122, DEC-466, FC-046) |
| 20261216100000 | 20261216100000_rsvp_writes_through_function.sql | folded incremental | 2d550f0589a7 | Show Tracker V2 · MIG-062 · RSVPs are written only through set_my_rsvp (DR-175, SEC-018) |
| 20261216180000 | 20261216180000_historical_association.sql | folded incremental | e79a93af897e | Show Tracker V2 · MIG-063 · historical identity association independent of registration (FT-0020, DR-352, DEC-526) |
| 20261216200000 | 20261216200000_account_consolidation.sql | folded incremental | bd11d89e3547 | Show Tracker V2 · MIG-064 · administrator consolidation of two accounts belonging to one person (FT-0021, DR-353) |
| 20261216230000 | 20261216230000_identity_safeguards.sql | folded incremental | 9df5e6482ee3 | Show Tracker V2 · MIG-065 · identity safeguards (SEC-041, DEC-584) |
| 20261217110000 | 20261217110000_attendance_name_sharing.sql | folded incremental | 9fd4eae1c8e1 | Show Tracker V2 · attendance-name sharing preference (FT-0305, shared with FT-0306) |
| 20261217120000 | 20261217120000_consolidation_name_sharing.sql | folded incremental | 798394280006 | Show Tracker V2 · account consolidation keeps the more restrictive name-sharing choice (FT-0305) |
| 20261217140000 | 20261217140000_show_presales.sql | folded incremental | 9e739a68c797 | Show Tracker V2 · FT-0314 · Presales are managed in Show Tracker and delivered through a ledger |
| 20261217140100 | 20261217140100_show_announcements.sql | folded incremental | c697b3fe028d | Show Tracker V2 · FT-0306 · Upcoming-show announcements: the durable job queue (database side) |
| 20261217140200 | 20261217140200_release_announcements.sql | folded incremental | 3d029dccc21c | Show Tracker V2 · FT-0316 · Releases of every tracked artist are announced through a ledger; Discord follows are retired |
| 20261217140300 | 20261217140300_discord_administration.sql | folded incremental | 3e9d56bfaabd | Show Tracker V2 · DEC-607 · Administration of the one Discord configuration, and the one stale-claim rule |
| 20261217150000 | 20261217150000_identity_invitation_token_scrub.sql | folded incremental | 781e315679bc | Show Tracker V2 · MIG-066 · no plaintext invitation token in Auth identity records (SEC-042, DR-381) |
| 20261217170000 | 20261217170000_discord_configuration_audit.sql | folded incremental | cf9781d79183 | Show Tracker V2 · FT-0317 · Discord configuration in the Audit Log, and a paged delivery history |
| 20261217190000 | 20261217190000_event_companion.sql | folded incremental | dbec8d6e9683 | Show Tracker V2 · event companion foundation (FT-0171) for Concert Day Mode (FT-0172), the readiness checklist (FT-0173) |
| 20261217200000 | 20261217200000_consolidation_event_companion.sql | folded incremental | 68c85d320a82 | Show Tracker V2 · account consolidation keeps Event Companion data (DR-404, DEC-624; MIG-068) |
| 20261219100000 | 20261219100000_artist_soundcloud_links.sql | folded incremental | a056d267702c | Show Tracker V2 · manual SoundCloud artist profile links (FT-0124, DEC-572) |
| 20261219110000 | 20261219110000_account_checklist_dismissal.sql | folded incremental | 3361ae2daf8a | Show Tracker V2 · account completion checklist dismissal (FT-0018) |
| 20261219120000 | 20261219120000_admin_member_avatars.sql | folded incremental | 307afecb13bc | Show Tracker V2 · FT-0031 · Member avatars in the administrative member directory |
| 20261219130000 | 20261219130000_show_guest_attendance.sql | folded incremental | d8bdef3410c2 | Show Tracker V2 · optional guest attendance (FT-0315) |
| 20261219140000 | 20261219140000_consolidation_guests_and_checklist.sql | folded incremental | 3cc70f124b92 | Show Tracker V2 · account consolidation keeps guest counts and the checklist dismissal (V2.1 Task 3) |
| 20261219150000 | 20261219150000_calendar_feed.sql | folded incremental | c92dc6b9bf78 | Show Tracker V2 · personal Going calendar subscription feed (FT-0053, B-85) |
| 20261220100000 | 20261220100000_notification_engine.sql | folded incremental | b41ee83cf8e2 | Show Tracker V2 · unified notification engine, Notification Center and Web Push (FT-0226, FT-0227), shared background |
| 20261221100000 | 20261221100000_performances_and_attendance_review.sql | folded incremental | 685368af00c0 | Show Tracker V2 · performances and attendance review (V2.1 Task 6: FT-0066, FT-0067, FT-0068, FT-0074, FT-0292; MIG-076) |
| 20261222100000 | 20261222100000_show_recycling_bin.sql | folded incremental | 4b6288a29522 | Show Tracker V2 · V2.1 Task 7 · FT-0304 and FT-0310 · The show recycling bin |
| 20261222110000 | 20261222110000_admin_artist_merge.sql | folded incremental | 4edb04abf7c1 | Show Tracker V2 · V2.1 Task 7 · FT-0138 · Manual artist consolidation (DEC-568, DEC-572) |
| 20261222120000 | 20261222120000_audit_actor_exclusion.sql | folded incremental | b8b2a2d498e2 | Show Tracker V2 · V2.1 Task 7 · FT-0242 · Exclude people from the audit log |
| 20261223100000 | 20261223100000_profile_pronouns.sql | folded incremental | 01f2b909bab7 | Show Tracker V2 · optional member pronouns (V2.1 Task 8) |
| 20261224100000 | 20261224100000_member_artist_spotify_link.sql | folded incremental | 99415e098977 | Show Tracker V2 · members link or replace an artist's Spotify profile (V2.1 acceptance feedback; MIG-081) |
| 20261224110000 | 20261224110000_member_timetable_editing.sql | folded incremental | dde368dd9be0 | Show Tracker V2 · any member can add and change a show's timetable, and the page says who last did (MIG-082) |
| 20261225100000 | 20261225100000_apple_music_scheduler_heartbeat.sql | folded incremental | 66f2d2a05654 | Show Tracker V2 · Apple Music release matching: a scheduler heartbeat (MIG-083) |
| 20261225110000 | 20261225110000_reminder_timing_default.sql | folded incremental | 44fe4c25d6f0 | Show Tracker V2 · show reminders: the database default and the stored default timing agree with the application (MIG-084) |
| 20261226100000 | 20261226100000_recycled_show_check_once_per_query.sql | folded incremental | 14e954b8e5df | Show Tracker V2 · recycled-show row security: check the recycling bin once per query, not once per row (MIG-085) |
| 20261226110000 | 20261226110000_recap_started_show_years.sql | folded incremental | 47033a8f4f57 | Show Tracker V2 · Recap's year list in one small read (MIG-086) |
| 20261227100000 | 20261227100000_companion_arrivals.sql | folded incremental | 3ee63a566dad | Show Tracker V2 · Live Mode arrival status: "I'm Here" (MIG-087, FT-0320, V2.1.3) |
| 20261228100000 | 20261228100000_creator_show_self_delete.sql | folded incremental | 9667739361d4 | Show Tracker V2 · V2.1.4 · FT-0058 · A member deletes a show they just added (MIG-088) |
| 20261228110000 | 20261228110000_festival_expenses.sql | folded incremental | ef5d5933872b | Show Tracker V2 · festival-wide expenses (MIG-089, FT-0097, DEC-573, V2.1.4) |
| 20261228120000 | 20261228120000_venue_time_zones.sql | folded incremental | 99136b2dd27b | Show Tracker V2 · V2.1.4 · FT-0321 · Venue time zones (MIG-090) |
| 20261229100000 | 20261229100000_festival_mode_remainder.sql | folded incremental | 45714dad95f7 | Show Tracker V2 · V2.2 WS-F · FT-0174 · Festival Mode remainder (MIG-091) |
| 20261230100000 | 20261230100000_artist_bucket_list.sql | folded incremental | 9e5bcf2e4937 | Show Tracker V2 · V2.2 WS-G · FT-0140 · Artist bucket list (MIG-092) |
| 20261231100000 | 20261231100000_member_goals.sql | folded incremental | 58a835b49c65 | Show Tracker V2 · V2.2 WS-J · FT-0201 · Personal concert goals (MIG-093) |
| 20261231110000 | 20261231110000_venue_regions.sql | folded incremental | 58817ca8d7bb | Show Tracker V2 · V2.2 WS-J · FT-0202 · Venue regions for the Concert Passport (MIG-094) |
| 20261231120000 | 20261231120000_goal_edit.sql | folded incremental | e4eda0938f7e | MIG-095 (WS-J refinements, DEC-747): goals can be edited. |
| 20261231130000 | 20261231130000_venue_merge_region.sql | folded incremental | 9053c8ac7980 | MIG-096 (WS-J refinements, DEC-747): merging venues keeps their region and country, and never overwrites a different one. |
| 20261231140000 | 20261231140000_explore.sql | folded incremental | 09870c964d4f | MIG-097 (WS-K, FT-0329): Explore Show Tracker. A member's own progress through the published guides, the dismissal of the Home |
| 20261231150000 | 20261231150000_past_show_search.sql | folded incremental | a9229af5c6cb | MIG-098 (WS-P): the Past shows search and answer filter move into the database. |
| 20261231160000 | 20261231160000_consolidation_v22_member_data.sql | folded incremental | cb0becf1c753 | Show Tracker V2 · V2.2 WS-Q · Account consolidation carries the V2.2 member data; artist deletion keeps private lists (MIG-099) |
| 20261231170000 | 20261231170000_artist_popularity.sql | folded incremental | 3159f07732a1 | MIG-100 (WS-H, FT-0355): artist popularity for the Recap "My Festival Lineup" artwork. One annual snapshot per tracked artist |
| 20261231180000 | 20261231180000_feature_availability.sql | folded incremental | 9ca6fba58044 | MIG-101 (V2.2 release decision, FT-0329): administrator-controlled feature availability, first used for Explore Show Tracker. |
| 20261231190000 | 20261231190000_feature_settings_unseeded.sql | folded incremental | 6334d7ed258a | MIG-102 (V2.2): corrects MIG-101 so that no incremental migration seeds a row. A feature with no row is off, and the first change by an administrator |
| 20261231200000 | 20261231200000_countries_badges.sql | folded incremental | 6009517d9c1a | MIG-103 (V2.2): the badge registry gains the country achievements (Around the World: 2, 3, 4 and 5 different countries). |
| 20261231210000 | 20261231210000_streaming_link_check.sql | folded incremental | 3e1710870e8d | MIG-104 (FT-0358): the data overview's streaming check counts an artist only when it has none of the three platforms. |
| 20261231220000 | 20261231220000_popularity_unknown_retrieval.sql | folded incremental | 2accd87a7e1f | MIG-105 (FT-0355 correction): a refresh moves past an artist the provider does not know. |
| 20261231230000 | 20261231230000_achievement_reveals.sql | folded incremental | 2a06136079d6 | MIG-106 (V2.2): achievement reveals (FT-0187). A newly earned award keeps its place in a list until the member has seen its reveal on |
| 20270101000000 | 20270101000000_bucket_list_history.sql | folded incremental | 4067f59824f0 | MIG-107 (V2.2): earlier bucket list listings are kept when an artist is listed again (FT-0140). |
| 20270102000000 | 20270102000000_invitation_preview.sql | folded incremental | 51714feb1022 | MIG-108 (V2.2): the invitation page can say who invited the reader, for which address, and what became of the link (FT-0380). |
