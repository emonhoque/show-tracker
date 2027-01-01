// Integrity of incremental migrations: the files of supabase/migrations that come after the last accepted baseline version (docs:
// supabase/README.md, "Integrity pins"; the mechanism is scripts/lib/migration-lineage.mjs, verifyIncrementalPins).
//
// Three classes of migration file are pinned, each in its own place, and none of them is ever edited to make room for another:
//   the 41 archived historical migrations   migration-integrity.test.mjs   immutable, exactly 41, never extended
//   the accepted baseline revision files    migration-lineage.test.mjs      one set per revision, pinned at acceptance
//   incremental migrations                  this file                       one line each, added before the migration is applied
//
// Adding a migration: write a NEW file after the last one; it needs no pin while it is local. Once it is final and accepted locally, add its
// line below (node scripts/migration-pin.mjs <file> prints it) in the commit that is applied to hosted development: the apply script refuses
// an unpinned file. Never change an existing line.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { baselinesOf, loadLineages, newestBaseline, pinOf, readFoldedFiles, readIncrementalFiles, verifyIncrementalPins } from '../../scripts/lib/migration-lineage.mjs'
import { ACTIVE_DIR } from '../helpers/database/migration-source.mjs'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const lineages = loadLineages()
// Incrementals are after the FIRST baseline revision (LAST); a later revision that folds some archives them (readFoldedFiles) and they stay pinned.
const LAST = baselinesOf(lineages)[0][1].versions.at(-1)
const NEWEST_LAST = newestBaseline(lineages)[1].versions.at(-1)
const incrementalFiles = () => new Map([...readFoldedFiles(lineages, ROOT), ...readIncrementalFiles(ACTIVE_DIR, NEWEST_LAST)])

// Incremental migrations accepted for hosted application, pinned by file name.
const PINNED_INCREMENTAL = {
  // MIG-061 (B-122, DEC-466): applied to hosted development 2026-12-13 (A1, DEC-467) and V2 Production 2026-12-13 (A5, DEC-469).
  '20261213120000_invitation_email_delivery.sql': 'f92ee6e1a01b5638c45dde94c521218ff89c7aa4f4ac78875928dfd5097d1e88',
  // MIG-062 (DR-175, DEC-579): final and accepted locally 2026-12-16; not yet applied to any hosted database.
  '20261216100000_rsvp_writes_through_function.sql': '2d550f0589a71fd235fae0cf708ab0cc2d1951f52aa23b5908dadbe18b6ae9df',
  // MIG-063 (FT-0020, DR-352, DEC-526): final and accepted locally 2026-12-16; not yet applied to any hosted database.
  '20261216180000_historical_association.sql': 'e79a93af897e236e0b2dff03aa825aae7339676a4e24fd7386a97a006eead356',
  // MIG-064 (FT-0021, DR-353): final and accepted locally 2026-12-16; not yet applied to any hosted database.
  '20261216200000_account_consolidation.sql': 'bd11d89e3547d622c765dd6a047acf4a6659b82fcd4cb9b1d82b878d9f5d4555',
  // MIG-065 (SEC-041, DEC-584): final and accepted locally 2026-12-16; not yet applied to any hosted database.
  '20261216230000_identity_safeguards.sql': '9df5e6482ee39305f3beaa1d36b73c363529181da0d8316c6a4c3c97aa6a60b5',
  // V2.1 Task 1 (preview/v21-task1): final and accepted locally 2026-12-17; applied to hosted development at step 9 (DEC-615), never to production before the owner's acceptance.
  // attendance name sharing
'20261217110000_attendance_name_sharing.sql': '9fd4eae1c8e18e4ffc2ac9168223f18eed09dce84b6ea02cae74d2dea607b9f4',
  // name sharing kept on account consolidation
'20261217120000_consolidation_name_sharing.sql': '79839428000622a01d4941714d78e30aec59ff482af53e1e69892d42f86c9aef',
  // FT-0314 presale deliveries
'20261217140000_show_presales.sql': '9e739a68c797be79adc2b0187660d35ca75ddfff60fdee670baad3161162520d',
  // FT-0306 show announcement jobs
'20261217140100_show_announcements.sql': 'c697b3fe028d7957d320420f73727dcdca7019899727fddbc3ceef19a772c7c4',
  // FT-0316 release announcements
'20261217140200_release_announcements.sql': '3d029dccc21c6fd7b749f94654d9bcf462274b6bc1605a37d323489eefbfe071',
  // one server and one configuration, administration functions
'20261217140300_discord_administration.sql': '3e9d56bfaabd3b2a333b8ed0bf84cb14229d7fb96625a9d470257247ab919ea0',
  // DR-381 invitation token scrub
'20261217150000_identity_invitation_token_scrub.sql': '781e315679bcdc26cbb6d63c1db9b7faba43e7d50ff8ec38e3840c9796bec3a7',
  // FT-0317 Discord configuration audit
'20261217170000_discord_configuration_audit.sql': 'cf9781d7918317f7353559215dfe96709b4a9f909f79c7218001d01824f1c95c',
  // V2.1 Task 2 (DEC-624): FT-0171 to FT-0174 event companion (MIG-067); applied to hosted development only, never to production before the owner's acceptance.
'20261217190000_event_companion.sql': 'dbec8d6e968370757b3b7f3464804019361432f32999c61a76031a11b4958f92',
  // V2.1 Task 2 closure (DEC-624, DR-404): account consolidation moves Event Companion data (MIG-068); hosted development only.
'20261217200000_consolidation_event_companion.sql': '68c85d320a828210c09e607192ca2385e46b73089c49515ff966a3392fa82882',
  // V2.1 Task 3 (FT-0124, FT-0018, FT-0031, FT-0315 and the consolidation extension; MIG-069 to MIG-073); applied to hosted development only, not to V2 Production.
'20261219100000_artist_soundcloud_links.sql': 'a056d267702c9b8c03e5faf0cdc7dd087555104e7d04b4f80fda4eb2d84c002d',
'20261219110000_account_checklist_dismissal.sql': '3361ae2daf8afb6fd51412e12db83dcb597d6106e6c9cf7cebda6fb7e58c6873',
'20261219120000_admin_member_avatars.sql': '307afecb13bc442b9186eaee60a551fdcd15704e9afaafeda0938506b925097d',
'20261219130000_show_guest_attendance.sql': 'd8bdef3410c2a1df9c520c5ccd05630dddbf4723dcb4fe578ea231408297f24b',
'20261219140000_consolidation_guests_and_checklist.sql': '3cc70f124b92892bd9a18961a3e35393dafc99d3c28f0efd7af0c9956dd1b814',
  // V2.1 Task 4 (FT-0053 personal calendar subscription feed; MIG-074, DEC-627); renumbered from 20261217213742 after the Task 3 migrations; applied to hosted development only, not to V2 Production.
'20261219150000_calendar_feed.sql': 'c92dc6b9bf782dd865ee435ccb19da84b4ee7422747b9054fcf65e3209aa7c3e',
  // V2.1 Task 5 (FT-0226, FT-0227, FT-0295 notification engine; MIG-075, DEC-628); applied to hosted development only, not to V2 Production.
'20261220100000_notification_engine.sql': 'b41ee83cf8e2f7f95ae4524c9601f998fd49f037ea2f1b824ef4170602989593',
  // V2.1 Task 6 (FT-0066, FT-0067, FT-0068, FT-0074, FT-0292 performances and the post-show attendance review; MIG-076, DEC-629); renumbered from 20261220100000 after Task 5; hosted development only until the owner's acceptance, never V2 Production.
'20261221100000_performances_and_attendance_review.sql': '685368af00c0af30a1b6fb195d6fe7c83d58646a92fe0e6efc587ea2098335c4',
  // V2.1 Task 7 (FT-0304, FT-0310, FT-0138, FT-0242; MIG-077 to MIG-079, DEC-630); renumbered from 20261230100000 to 20261230120000 after Task 6; applied to hosted development only, not to V2 Production.
'20261222100000_show_recycling_bin.sql': '4b6288a29522e113b52b9d38ffda0476d5ead7dcfe9a710aac0667b1c35e5b2b',
'20261222110000_admin_artist_merge.sql': '4edb04abf7c15baa26549d2cb041088c7abc3552b51168241f0603cc37e3f51f',
'20261222120000_audit_actor_exclusion.sql': 'b8b2a2d498e2e51ec5d318458ddd5d8c4f64223519f784a9ef44ebeba0e07669',
  // V2.1 Task 8 (optional member pronouns; MIG-080, DEC-631); renumbered from 20261221100000 after Task 7 and rebuilt on the 20261222100000 consolidation definition; hosted development only, not to V2 Production.
'20261223100000_profile_pronouns.sql': '01f2b909bab7695335315f2b489d5ca1df97f6b2349d4692c24e1c180c418714',
  // V2.1 Task 9 (members link or replace an artist's Spotify profile; MIG-081, DEC-641); applied to hosted development only, never to production before the owner's acceptance.
'20261224100000_member_artist_spotify_link.sql': '99415e098977db08165fef096a70c87bd8dfcd04e08db343b77473dbe94b39bb',
'20261224110000_member_timetable_editing.sql': 'dde368dd9be0c81b015e08864d8e1c8355f799e06fe9f2981c93a816f3d9ba7e',
  // Apple Music automatic matching repair (scheduler heartbeat; MIG-083, DEC-675); applied to hosted development only, never to production before the owner's acceptance.
'20261225100000_apple_music_scheduler_heartbeat.sql': '66f2d2a05654a21b0c3123f3c872d7801cbbf243b4654699d2154ae78206eb22',
  // Show reminder timing default (MIG-084): applied to V2 Production 2026-12-19 by the owner (check, apply, verify). Not applied to hosted development.
  // The file's own header still says queued: it predates the apply and is not edited, because the applied bytes are pinned.
'20261225110000_reminder_timing_default.sql': '44fe4c25d6f00de2070bf485779a8cde62a8a7d6b8c674ee9a3d5e5172a91e90',
  // Performance pass (2026-12-19): the recycled-show policies check the recycling bin once per query (MIG-085), and Recap's year list in one
  // read (MIG-086); applied to hosted development only, never to production before the owner's acceptance.
'20261226100000_recycled_show_check_once_per_query.sql': '14e954b8e5df5f06378df1f5dd2705c663bbd5aa5aa99408af31a6beeae02a62',
'20261226110000_recap_started_show_years.sql': '47033a8f4f57cfeacf60db9d6c54827b654cd362acec52d496b3f4e581045906',
  // Event Companion arrivals (MIG-087, FT-0320, DEC-683): applied to hosted development and registered 2026-12-19; never to production before the owner's acceptance.
'20261227100000_companion_arrivals.sql': '3ee63a566dadeedb8d442573b612866b42d6d5924616464c88b4b7294d3a683a',
'20261228100000_creator_show_self_delete.sql': '9667739361d4d81a617c9ad98e82b9da1e9ac0bcfd42f9f25f501dae8eae54ad',
'20261228110000_festival_expenses.sql': 'ef5d5933872b9936bdc0b4d0c86d90172cb6eafa848c54ca63ce73361e0f32e7',
'20261228120000_venue_time_zones.sql': '99136b2dd27b8ce0e11e54b00bf23c21a6fc365c3054def17840417f7f8704d7',
  // V2.2 (MIG-091 to MIG-100): final locally 2026-12-22 (WS-R); applied to hosted development and V2 Prod only on the owner's authorization.
'20261229100000_festival_mode_remainder.sql': '45714dad95f7bb58810fc315792d4562961af898d32049f18e5826dcb8ba0115',
  '20261230100000_artist_bucket_list.sql': '9e5bcf2e49375eaebacda772188541730ce2af2c689fef0d0611a5f48b3068a9',
  '20261231100000_member_goals.sql': '58a835b49c65a84646042290928e4f71ac79bf0c14e133bf870a33d0d5d7febf',
  '20261231110000_venue_regions.sql': '58817ca8d7bb8859fc92a3c86bbb85628a2682143e996539b461cfa26768da97',
  '20261231120000_goal_edit.sql': 'e4eda0938f7e668b721a5a8c83c0ee0bed9bed332948320d0057ca48d9aef2ad',
  '20261231130000_venue_merge_region.sql': '9053c8ac7980737c565c90ac76a50a336e183e86227614a5698fa8cef660d645',
  '20261231140000_explore.sql': '09870c964d4fe1590adf22316f7118e8fb07aec5f92bf33b8891343e00d94f7e',
  '20261231150000_past_show_search.sql': 'a9229af5c6cb49620c0af913f530e4c42a1eec195fdef557dd19d56c1c555d9a',
  '20261231160000_consolidation_v22_member_data.sql': 'cb0becf1c753bfa3ae01421ea530cb8ec50dda3b3bf904b3b82c87a072223220',
  '20261231170000_artist_popularity.sql': '3159f07732a1a6eee3753e402798ca895edcf9d747930c59f1691cb1362cbb22',
  '20261231180000_feature_availability.sql': '9ca6fba58044f6d919acd56e556930155c8f8c71f790247bf785a8c5ef040e09',
  '20261231190000_feature_settings_unseeded.sql': '6334d7ed258a08fcda2b6edeef75ad2228eca0519e0392c6e9553fe5223cca92',
  '20261231200000_countries_badges.sql': '6009517d9c1a80f514e169ebad7c16df54da6bc874a02801bd0b4aba87cba199',
  '20261231210000_streaming_link_check.sql': '3e1710870e8d70c3fff838c763162cab268a94a5dfa0130d2055e3e6f373d56a',
  '20261231220000_popularity_unknown_retrieval.sql': '2accd87a7e1f0190a10c9373e850cb8a86f14fdac99e971da90129c5b3913015',
  '20261231230000_achievement_reveals.sql': '2a06136079d614cc2036408a48b4dfe4d7bf97cf4d092092053262be8333d9f2',
  '20270101000000_bucket_list_history.sql': '4067f59824f09c23b2aedd597d62e16cd5f2079ef35cc53015b7caedd2b26883',
  // MIG-108 (V2.2, FT-0380): what an invitation link may say about itself. Final 2026-12-24; not yet applied to any hosted database.
  '20270102000000_invitation_preview.sql': '51714feb10226a8c18203ea9dd5a1a06799c42cc40fc14adbabb3fbbab919697',
  // MIG-109 (V2.2.1, DR-484 L2): final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270104000000_bucket_list_alert_record.sql': 'd4f6edeb922ee49b849e578b8e313765613d5b5bb996bda1144e1e80f47cce5e',
  // MIG-110 (V2.2.1, DR-485 M1, S4): final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270104000100_removal_preview_and_bucket_limit.sql': '4ce89257d8303cccd8d7a0f6be8c6d7ae0f17c8996a27fd639dd0091cabd1ff1',
  // MIG-111 (V2.2.1, DR-511): final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270104000200_duplicate_index_and_job_history.sql': '404e96f6d913080b39e38a543f7f1925a8b91d7cc4380c927c82d5b8ca2dbf04',
  // MIG-112 (V2.2.1, FT-0388): final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270104000300_export_brand_name.sql': 'b9f8f029f278022c83f312c788dea316335db2efb3456191e92a5ad42bcbc6d8',
  // MIG-113 (V2.2.1, FT-0383): final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270104000400_artist_platform_absent.sql': '9822cdb94adb0876b035e137f23b4fafef01eca5da06b15870eed05ddfad779f',
  // MIG-114 (V2.2.1, FT-0381): final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270104000500_passport_stamped.sql': '15a73148063d4534c1a39bac16a6b27a47aaffff026bd4c4e001ab60a7f0167b',
  // MIG-115 (V2.2.1, DR-017): final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270104000600_apple_music_early_retries.sql': '7eaf5ecde202dfaa2d00614f97411a64d4721ba4001e0e43a99f8e4df33b5f08',
  // MIG-116: final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270105000000_calendar_feed_timetable.sql': '3cb0f82a3caaad8b897ab570912874035715f306162791ae48876cc535503c41',
  // MIG-117 (V2.2.3): final and accepted locally 2026-12-25; not yet applied to any hosted database.
  '20270106000000_venue_stamp_design.sql': 'b242bc2029bda3b5aa48356dced09c79e49e77e63351ff528d3eec4bf80731f0',
  // MIG-118 (V2.2.4, FT-0362): final and accepted locally 2026-12-26; not yet applied to any hosted database.
  '20270107000000_shows_without_rsvps.sql': '1a03f05b83ece345c414b1e1412b25cd404d07472cca3ae02f0d0e46c6e2df4b',
  // MIG-119 (V2.2.4, FT-0396): final and accepted locally 2026-12-26; not yet applied to any hosted database.
  '20270107000100_artist_picture_refresh.sql': '98b2fb7d1224a3cb1f960e3c146ed1b6bb6f3014d9aae76eb7b12575bce3fd3f',
  // MIG-120 (V2.2.4, FT-0384): final and accepted locally 2026-12-26; not yet applied to any hosted database.
  '20270107000200_feature_visibility.sql': '40792d7da93f6f7cebff26917eb80f11cc8a88be43d181078ef9e5f33530e8a4',
  // MIG-121 (V2.2.5, FT-0397): final and accepted locally 2026-12-26; not yet applied to any hosted database.
  '20270108000000_save_show_with_details.sql': '70f5400bf7257e5671f9bccc7ac6eff7d7ed680b85912e2e29f3868274372da1',
  // MIG-122 (V2.2.5, FT-0397): final and accepted locally 2026-12-26; not yet applied to any hosted database.
  '20270108000100_venue_place_on_creation.sql': '62221e238f1b2d9f8fef11d7516fd782b9b95845ceb92d4607048c7f30599118',
  // MIG-123 (V2.2.5, FT-0246): final and accepted locally 2026-12-26; not yet applied to any hosted database.
  '20270108000200_data_transfers.sql': 'e6e345678feffb702cdc9839d9f9400724d03e17f7cfcfa5dfeba4e3f1e75e72',
  // MIG-124 (V2.2.5, FT-0246): final and accepted locally 2026-12-26; not yet applied to any hosted database.
  '20270108000300_run_show_package.sql': 'b079235a37330ac83761b061d5b9a3c59d0632f5fcf8acd310836bbed10c6515',
  // MIG-125 (V2.2.5, FT-0250): final and accepted locally 2026-12-26; not yet applied to any hosted database.
  '20270108000400_personal_export_limit.sql': '7c340e6fbb6b55f7b0a37d47c4875d897fff3f36894ce17ce4de8023194911dd',
  // MIG-126 (V2.2.6, FT-0404): final and tested locally 2026-12-26; applied to hosted development 2026-12-27.
  '20270109000000_show_dates_at_the_venue.sql': 'c1b8a7e9054753493a3bb03c5e9a8ee51e4285cc365a897f503c6136c3c652bb',
  // MIG-127 (V2.2.6, FT-0404): final and tested locally 2026-12-26; applied to hosted development 2026-12-27.
  '20270109000100_venue_dates_corrected_together.sql': 'df0b9cd90a2b11c3b4394fcdef70f6fadd433e94a2ac8a16a2d21973718e7bcc',
  // MIG-128 (V2.2.6, FT-0296, FT-0143, FT-0146): final and tested locally 2026-12-26; applied to hosted development 2026-12-27.
  '20270109000200_venue_place_and_guide.sql': '321f19cc4ae7d4d17ddebe50421a6da5e0f96c541b3f4874c374f867526c0f75',
  // MIG-129 (V2.2.6, FT-0400, FT-0286): final and tested locally 2026-12-26; applied to hosted development 2026-12-27.
  '20270109000300_member_choices.sql': 'de20c1b8cec4fd09fbbca4466a6ede3f9f8a21c1e342869d6d9ac753b8641b0a',
  // MIG-130 (V2.2.6, FT-0146): final; on hosted development since 2026-12-27 (DEC-973).
  '20270109000400_venue_guides_switch.sql': 'd1a1919bb2cb80909259319c1a731865443540464b21c57602e713e31c6af4b8',
  // MIG-131 (V2.2.7, FT-0403): final and tested locally 2026-12-27.
  '20270110000000_new_show_notifications.sql': '309be889dbc78f4e461f5a0844131b705a3f36034a2952bbbf976b765f8ad01a',
  // MIG-132 (V2.2.7, FT-0228): final and tested locally 2026-12-27.
  '20270110000100_release_link_updates.sql': '63d800c1b34bc53dd09a11eb2bef03d2080914ea32b9811d7ea1a4f4db435147',
  // MIG-133 (V2.2.7, FT-0368): final and tested locally 2026-12-27.
  '20270110000200_calendar_feed_place.sql': '780f3838472005ca2eb70e197e57a02ff15b1d32fe45930cfcff04f688ff569c',
  // MIG-134 (V2.2.7, FT-0403): final and tested locally 2026-12-27.
  '20270110000300_new_show_timing.sql': 'adf981b6a99f2b5bca59ff6bd693738e45114e3cc599aa98155589a18b680f72',
  // MIG-135 (V2.3.0, FT-0077, FT-0079): final and tested locally 2026-12-28.
  '20270111000000_journal.sql': 'afba8913078968236417d566d3eec215ddd7381901b32d79f1bdf87b6dfda10b',
  // MIG-136 (V2.3.0, FT-0079): final and tested locally 2026-12-28.
  '20270111000100_journal_photo_store.sql': 'cc39358af10d1daa95b1be829bd7742ef4e5fa3d372c64e138179c81b368bc89',
  // MIG-137 (V2.3.0, FT-0077): final and tested locally 2026-12-28.
  '20270111000200_journal_switch_and_accounts.sql': '2b4f886d77b851b4397b977d650d802f4f4320ead788b0948967fc88ecd0b904',
  // MIG-138 and MIG-139 (V2.3.1, FT-0406): final and tested locally 2026-12-28.
  '20270112000000_venue_point_kind.sql': '0783757520bc4afbe95b6eea5197b3074ebd0106cf96a1378224f7b1a9a4c7b3',
  '20270112000100_show_corrections_import.sql': '9e48981fecb6709a4636b454a190749870cb4a73d2e8f5e0472e2b2d16470ab8',
  // MIG-140 (V2.3.1, FT-0406): final and tested locally 2026-12-28.
  '20270112000200_credit_added_artists.sql': 'e50091f66bee434a1ac461487bc769889bae6f2a2ffcc8c3deb7a8d8d63a182d',
  // MIG-141 to MIG-145 (V2.3.2; FT-0383, FT-0232, FT-0162, FT-0062, FT-0174): final and tested locally 2026-12-29.
  '20270112000300_artist_spotify_absent.sql': '69fece0de9755beed082e8934474eaa61c1ba3b6718b1f60425115bf7c18fdd1',
  '20270113000100_data_quality_checks.sql': 'c70deb18d653c053ff4757ecd9b6a1ec37e4ad8f2f2efac6866efe1a34b92e3a',
  '20270113000200_group_membership_administrators.sql': '01186bb375eaccaf391d9004be53654a96b40e22ac532fd989f8f9735b865930',
  '20270113000300_free_ticket_expense.sql': 'da7c393267a7a402a8a36350b3a37f692ccc901b0d638019a1e8cb66183b1fd0',
  '20270113000400_festival_branding_assets.sql': 'b4e732b9964c82bb60e8fce2080dbef8454b34af591826e24121a7385a6525e9',
  '20270113000500_stage_renames_and_counts.sql': 'bced8d4dd8d68476d5baad0181cc56d7a63269bcccdf717a16d0ad4d36f5d6c7',
  // MIG-147 (V2.3.2, acceptance round 2): a renamed stage gets its name on every day of the festival edition.
  '20270113000600_festival_wide_stage_renames.sql': '84775e0ea7e9927f62e260604886bef6def892e473b99c4ba031686225265707',
  // MIG-148 (V2.3.2): a timetable opened before a stage was renamed is not saved over the new name.
  '20270113000700_schedule_saved_as_opened.sql': 'bad195ba5246094afbe4924248bac611d1a094d0af6ce271e80a1a663741a3af',
  // MIG-149 to MIG-151 (V2.3.3; FT-0391, FT-0389, FT-0394): final and tested locally.
  '20270114000000_set_of_the_night.sql': '524f4ccbe58975ba997a57327b7dac9d0f7044115aff84464e2ecd19b824303e',
  '20270114000100_hall_of_fame.sql': 'f3adaee437e7e0d24c3cdc3c51292f11cbf1ef988f049bcc3fefb02175d2a8de',
  '20270114000200_showdown.sql': '7e5da91aef455925132073f86b8e2e3b916fd65437f20fa4aae42229aebb92eb',
  // MIG-165 (V2.3.3, FT-0389, FT-0158): favorite artists, songs and albums in Top Picks. MIG-152 to MIG-164 belong to V2.3.4 to V2.3.6.
  '20270114000300_top_picks_music.sql': '95da20fbee1fed94bc79be2bbc55397ac8c8bbe0c51f6a4ab9033c442b095665',
  // MIG-152 and MIG-153 (V2.3.4; FT-0293, FT-0239): final and tested locally.
  '20270120000000_show_lifecycle.sql': '124e6ecaf8afe13c8fe5d067cb30dbe73711ae7f766e17c298d189237e33f619',
  '20270120000100_ticket_link_directory.sql': 'af63c7ed00af456562672d04de027bff4c19006e29f495309a814f2905032fea',
  // MIG-154 and MIG-155 (V2.3.5; FT-0390, FT-0395): final and tested locally.
  '20270121000000_studio.sql': '9073e855ab22466a7377c877a3f6b49ffb094c95a88dce1157c997e9a20a6484',
  '20270121000100_studio_switch_and_accounts.sql': '3cf67b19503c0a4ae1705562169e4a6d2da0056d46a1fff0540a28be0dafb045',
  // MIG-166 (V2.3.5; FT-0395): a festival's location. MIG-156 to MIG-164 belong to V2.3.6.
  '20270121000200_festival_location.sql': 'f583e98edd70167a1d83b8d6e4cc7281bccb5c5ad1292b793fc459986457e54b',
  // MIG-156 to MIG-164 (V2.3.6; FT-0407 to FT-0409): final and tested locally.
  '20270122000000_admin_permissions.sql': 'e76f9e68201207d0e9fe1d5bbb9fca86bd9f9ae131e574bbd264af8b7a422d41',
  '20270122000100_secret_badge_permissions.sql': '2387928a7dacc99fffd1c35fc7c196f81e04d440e5b163ec7bd82feebf479063',
  '20270122000200_feature_audience.sql': 'c92bef15592109b6d87778bcbffe2bf1319763e7acee3d70a9f7b2c817e3812f',
  '20270122000300_corrections.sql': '41a87c0299dad8184d5b2a00f59e33dd9a16c349bba9d40e068f89c1c7437664',
  '20270122000400_artist_permissions.sql': '4164f079219d1b768ed9fd0397d3095eb19dfc52a580068b4f22f6e93a7e4dd7',
  '20270122000500_release_permissions.sql': '496316056c201bf1264b479181aa1bd0b70de418fdf49950feb63722bf5d5e9a',
  '20270122000600_venue_permissions.sql': '70f406d7db0723c1e3eef5d57ac4542a42eb47925c02a35ea4b35b2ee12dc86f',
  '20270122000700_group_permissions.sql': '814103ed5247e4baf831f053ee4c8bbf0a9ee7f3c82d457d7b307c093e9a6846',
  '20270122000800_show_permissions.sql': '8409c9be7a1c4b94b236edd2695f16b7de34a910cfaca78ceb22e4551fe0a8ab',
  '20270122000900_feature_switches.sql': 'f28bfeee8250485e2d8da780028516bd3560e3b98c08cb5799321e6d66fa9b6f',
  '20270122001000_retire_feature_checks.sql': '4b521a31305edb683a8ab92890cccee87eb6755e9c71ad01249aab5beee8e40b',
  '20270122001100_correction_wording.sql': 'e65f857f5052383d9ee6cf0a7139eb91e0f878cb0fe578abd8630763432be683',
  '20270122001200_review_corrections.sql': 'c5666802fc29030c3bcba59fa94c98d831c00e815b14cf2e7651edeef4c6ed64',
  '20270123000000_checked_show_fields.sql': '4432a84b19a48d6a28d448d079a7998c31b391d43dbdc06fd0b0f53544dd53d2',
  '20270123000100_repeated_create_requests.sql': '5eff43b6e56c3725d1771dea5b72c4508ebaa8eccfb6a87e51a054b3e4768389',
  '20270123000200_account_states.sql': 'afc7952e5ea45407eacaae8f91c15fc4884c7150d88a3a7dfb6681681fb94e23',
  '20270123000300_account_deletion.sql': '3c4f4d697375cf149f9883236cbeaea3c607e77eba109e9096155e9fd7165395',
  '20270123000400_sign_in_methods.sql': '60833947ad66a58de0ca0044896f562847e3caf17c0bc0184839cdd0d8f08c0e',
  '20270123000500_withdraw_old_rights.sql': '7f37bd993f3071e25d15ea196af5792731ebdbb1ffcce54105523213ae4ebd25',
  '20270123000600_old_discord_tables.sql': '0c01651511fc7c1ec36a06443058ee27d7829113b6e75dc75716fd082ba1e23b',
  '20270123000700_account_records.sql': '4f32bd635c1db02ef1cd92834bbfd687ad20b587d707aa6f15614fd20870a6e8',
  '20270124000000_presale_reminders.sql': '6afc828cb5414f2c2f6cd463c2c9fc2b3c4525f793cc256d9f5c748594d86a11',
  '20270125000000_answer_visibility.sql': '8d4c7e49c1a4b19b920ac10d9a66f29000c7dac2b5b2ff88b946e70ccd72897f',
  '20270125000100_field_rules.sql': '9761de3ce2d567b8cea4e06a680ee9183021b5e329a25897199b904df5598d93',
  '20270125000200_member_usage.sql': '463a0b6fafbf41bfb3db81ec70edfbcbec9645c6712ce1119c98682d559268ba',
  '20270125000300_unused_functions.sql': '5cfc525cd8b50bc2ca9980c4f8c291876f609f9ca3db131eb5f9662aa6bd9459',
  '20270125000400_announcements_on_request.sql': 'e8b5441964da986fcc205d4f6735c6a782bf212e441ac72c9a36cdb4fa390ad1',
  '20270126000000_removal_waits_for_review.sql': '01daecf9c56f54784ee61a1c8d41e7089b6b48408753e2004ac49e83bafa6ecd',
  '20270126000100_account_record_order.sql': 'e2341fa9e110176603fa601b9d51efbef54e6e8e6aa5f9690391deeeec400436',
  '20270126000200_stop_deletion_at_request.sql': '3dc7c298d064fad56205f4092c985abaa6d14cea337b5fc3dcaf9a236794ec47',
  '20270126000300_account_records_seal.sql': 'c3ecdcfbde2a0d5577e9dc9defeaf01e8ea8333136970a4379e35e0c76f83164',
  '20270127000000_offline_copy_version.sql': '780c58f7dad7014aacd923783a212e238b079d1b766dc5601e217f5e7435a5f7',
  '20270127000100_admin_alerts.sql': '81c25e1a9dbdbd8526f0a61cbc2adf6b083a3c6657baf8194a8d242f1ba1ecc7',
  '20270128000000_member_goals_concurrency.sql': '2d4e3a44bc0353765c51abb7b4d1fa3d37e9c744eea9d10c24c9429965a8d35f',
  '20270129000000_feature_usage.sql': 'ba0d89b79e3ae0d6fc5ac0d0e1c80e1af71f617b7ebe0a10f7461d28195e1db4',
  '20270130000000_last_active.sql': '7fd2def572f6a4c0109c1d8611d52a01970d74c51e034b1e013003bcee93c41e',
  '20270131000000_presale_cancelled_show.sql': '541504093ee71f0ef52262464c06fcdd40371f1936f91eee56ac7a3020554f2c',
  '20270201000000_spotify_metadata_refresh.sql': 'c4f66f7852f8c0485b5325923bd907bf784491f6b7bcadae62731451ded09c23',
}

test('incremental migrations: every pinned file is as pinned, and nothing is inserted before an applied one', () => {
  assert.deepEqual(verifyIncrementalPins(incrementalFiles(), PINNED_INCREMENTAL, LAST), [])
})

/** From MIG-152 on (V2.3.4). Earlier files are applied and keep the text they were applied with. */
const LOCK_TIMEOUT_FROM = '20270120000000'
test('every newer migration gives up after five seconds of waiting for a lock, instead of holding everybody else up behind it', () => {
  const newer = [...incrementalFiles()].filter(([name]) => name >= LOCK_TIMEOUT_FROM)
  assert.ok(newer.length > 0)
  for (const [name, text] of newer) assert.match(text, /^begin;\r?\nset local lock_timeout = '5s';\r?$/m, name)
})

test('every incremental migration that a baseline revision folded is archived, and is still pinned', () => {
  for (const [id, l] of baselinesOf(lineages)) for (const f of l.folded?.files ?? []) assert.ok(f in PINNED_INCREMENTAL, `${id}: the folded ${f} is not pinned`)
})

test('incremental pins are separate from the historical and baseline pins', () => {
  const historical = new Set(Object.values(lineages.lineages).flatMap((l) => l.files))
  for (const name of Object.keys(PINNED_INCREMENTAL)) assert.ok(!historical.has(name), `${name} is a historical or baseline file, pinned elsewhere`)
  // The historical pin file keeps exactly its 41 pins: an incremental migration never adds a line to it.
  const historicalPins = readFileSync(join(ROOT, 'tests/infrastructure/migration-integrity.test.mjs'), 'utf8').match(/^ {2}'\d{14}_[a-z0-9_]+\.sql': '[0-9a-f]{64}',$/gm)
  assert.equal(historicalPins.length, 41)
})

// The mechanism on a synthetic future migration, in a temporary directory that is removed afterwards. Nothing is written to supabase/migrations.
test('a synthetic future migration is pinned on its own, and every tampering with a pinned file is detected', () => {
  const dir = mkdtempSync(join(tmpdir(), 'st-incremental-'))
  try {
    const one = '20270101000000_synthetic_one.sql', two = '20270102000000_synthetic_two.sql'
    const text1 = 'begin;\ncreate table public.synthetic_one (id int);\ncommit;\n', text2 = 'begin;\nalter table public.synthetic_one add column note text;\ncommit;\n'
    const check = (pins) => verifyIncrementalPins(readIncrementalFiles(dir, LAST), pins, LAST)
    writeFileSync(join(dir, one), text1)
    // 1. A new, unpinned migration is allowed (it is not applied anywhere yet).
    assert.deepEqual(check({}), [])
    // 2. The pin printed by the documented command is the pin the verifier checks.
    const printed = spawnSync(process.execPath, [join(ROOT, 'scripts/migration-pin.mjs'), join(dir, one)], { encoding: 'utf8' })
    assert.equal(printed.status, 0)
    assert.equal(printed.stdout.trim(), `'${one}': '${pinOf(text1)}',`)
    const pins1 = { [one]: pinOf(text1) }
    assert.deepEqual(check(pins1), [])
    // 3. A second migration is pinned independently: the first pin is not touched, and a pin in the historical or baseline sets is not involved.
    writeFileSync(join(dir, two), text2)
    assert.deepEqual(check(pins1), [], 'the second file is unpinned and later: allowed')
    const pins2 = { ...pins1, [two]: pinOf(text2) }
    assert.deepEqual(check(pins2), [])
    assert.deepEqual(pins2[one], pins1[one])
    // Line endings do not matter (the pins are LF-normalised, as for every other pinned file).
    writeFileSync(join(dir, one), text1.replace(/\n/g, '\r\n'))
    assert.deepEqual(check(pins2), [])
    writeFileSync(join(dir, one), text1)
    // 4. Tampering is detected.
    writeFileSync(join(dir, one), text1.replace('id int', 'id bigint'))
    assert.match(check(pins2).join('\n'), new RegExp(`${one}: changed since it was pinned`), 'a modified pinned file')
    writeFileSync(join(dir, one), `${text1}-- note\n`)
    assert.match(check(pins2).join('\n'), /changed since it was pinned/, 'an appended comment')
    writeFileSync(join(dir, one), text1)
    assert.deepEqual(check(pins2), [])
    rmSync(join(dir, one))
    assert.match(check(pins2).join('\n'), new RegExp(`${one}: pinned but missing`), 'a deleted pinned file')
    writeFileSync(join(dir, one), text1)
    renameSync(join(dir, one), join(dir, '20270101000001_synthetic_one.sql'))
    assert.match(check(pins2).join('\n'), /pinned but missing/, 'a renumbered pinned file')
    assert.match(check(pins2).join('\n'), /20270101000001_synthetic_one\.sql: not pinned, but versioned before the pinned 20270102000000/, '... which also appears as a new file inserted before an applied one')
    renameSync(join(dir, '20270101000001_synthetic_one.sql'), join(dir, one))
    // 5. A migration inserted before an applied one, a duplicate version, a bad name, a pin that names a baseline or historical file.
    writeFileSync(join(dir, '20270101120000_inserted.sql'), 'select 1;\n')
    assert.match(check(pins2).join('\n'), /20270101120000_inserted\.sql: not pinned, but versioned before the pinned/)
    rmSync(join(dir, '20270101120000_inserted.sql'))
    writeFileSync(join(dir, '20270102000000_other.sql'), 'select 1;\n')
    assert.match(check(pins2).join('\n'), /version 20270102000000 belongs to more than one file/)
    rmSync(join(dir, '20270102000000_other.sql'))
    writeFileSync(join(dir, '20270103000000_Bad-Name.sql'), 'select 1;\n')
    assert.match(check(pins2).join('\n'), /not named YYYYMMDDHHMMSS_description\.sql/)
    rmSync(join(dir, '20270103000000_Bad-Name.sql'))
    assert.match(check({ ...pins2, [lineages.lineages['baseline-r1'].files[0]]: pinOf('x') }).join('\n'), /pinned, but not an incremental migration/)
    assert.match(check({ ...pins2, ['20261205000000_v2_baseline.sql']: pinOf('x') }).join('\n'), /pinned, but not an incremental migration/)
    assert.match(check({ ...pins2, [one]: 'abc' }).join('\n'), /not a SHA-256/)
    assert.deepEqual(check(pins2), [], 'back to intact')
    // 6. Files at or before the last baseline version are not incremental migrations: they are read by neither the pins nor this check.
    writeFileSync(join(dir, `${LAST}_baseline_r1_security.sql`), 'select 1;\n')
    assert.deepEqual(check(pins2), [])
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('a migration that is not pinned yet waits at most five seconds for a lock, and its work has no time limit (supabase/README.md)', () => {
  for (const [file, text] of incrementalFiles()) {
    if (file in PINNED_INCREMENTAL) continue // final: older ones were written before this rule and are never edited
    const statements = text.replace(/\r\n/g, '\n').replace(/^--.*\n/gm, '').trimStart()
    assert.ok(statements.startsWith("begin;\nset local lock_timeout = '5s';\n"), `${file}: put \`set local lock_timeout = '5s';\` directly after \`begin;\``)
    assert.doesNotMatch(text, /^\s*set\s+(local\s+|session\s+)?(statement_timeout|transaction_timeout)\b/im, `${file}: the limit is on waiting, not on running`)
  }
})

test('no synthetic migration file is kept in the repository', () => {
  const dir = join(ROOT, 'supabase/migrations')
  assert.deepEqual(readdirSync(dir).filter((f) => /synthetic/i.test(f)), [])
})
