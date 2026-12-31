// Canonical database test. Builds the V2 database from supabase/migrations (the single baseline, then any roll-forward files in order) in PGlite
// (Postgres 17 in WASM) with stubbed Supabase roles and auth schema, then exercises the access model, the
// registration policy and the auth triggers as the real API roles. Synthetic data only.
// A LOCAL SIMULATION: real GoTrue and PostgREST behaviour is covered by `npm run test:auth`, and neither
// replaces verification on a hosted project.
//
// Usage: npm test   (or: node tests/db/baseline.test.mjs [migrations-dir])
import { PGlite } from '@electric-sql/pglite'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import { uuid_ossp } from '@electric-sql/pglite/contrib/uuid_ossp'
import { unaccent } from '@electric-sql/pglite/contrib/unaccent'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { badgePermissionChecks } from './features/badge-permissions.mjs'
import { withRecapYears } from '../helpers/database/recap-years.mjs'
import { identityDiagnosticChecks } from './features/identity-diagnostics.mjs'
import { attendanceDatabaseChecks, attendanceUpgradeChecks } from './features/attendance-database.mjs'
import { attendanceApplicationChecks } from './features/attendance-application.mjs'
import { searchDatabaseChecks } from './features/search-database.mjs'
import { auditLogChecks } from './features/audit-log.mjs'
import { badgeRedesignChecks } from './features/badge-redesign.mjs'
import { introductionDatabaseChecks } from './features/introduction-database.mjs'
import { showImportDatabaseChecks } from './features/show-import-database.mjs'
import { showImportEnrichmentChecks } from './features/show-import-enrichment-database.mjs'
import { entitySlugChecks } from './features/entity-slugs-database.mjs'
import { releaseCreditChecks } from './features/release-credits-database.mjs'
import { achievedDateChecks } from './features/achieved-dates-database.mjs'
import { artistSpotifyLinkChecks } from './features/artist-spotify-link-database.mjs'
import { expenseBatchSaveChecks } from './features/expense-batch-save-database.mjs'
import { festivalExpensesChecks } from './features/festival-expenses-database.mjs'
import { bucketListChecks } from './features/bucket-list-database.mjs'
import { groupMembershipChecks } from './features/group-membership-database.mjs'
import { goalsChecks } from './features/goals-database.mjs'
import { invitationPreviewChecks } from './features/invitation-preview-database.mjs'
import { venueTimeZoneChecks } from './features/venue-time-zones-database.mjs'
import { venueRegionChecks } from './features/venue-regions-database.mjs'
import { venueStampChecks, venueStampUpgradeChecks } from './features/venue-stamps-database.mjs'
import { showDetailsChecks } from './features/show-details-database.mjs'
import { dataTransferChecks } from './features/data-transfers-database.mjs'
import { importCorrectionsChecks } from './features/import-corrections-application.mjs'
import { venueGuideChecks } from './features/venue-guide-database.mjs'
import { memberChoicesChecks } from './features/member-choices-database.mjs'
import { JOURNAL_STORAGE_STUBS, journalChecks } from './features/journal-database.mjs'
import { hallOfFameChecks } from './features/hall-of-fame-database.mjs'
import { showdownChecks } from './features/showdown-database.mjs'
import { setOfTheNightChecks } from './features/set-of-the-night-database.mjs'
import { chosenSetIdentityChecks } from './features/chosen-set-identity-database.mjs'
import { setOfTheNightApplicationChecks } from './features/set-of-the-night-application.mjs'
import { studioChecks } from './features/studio-database.mjs'
import { featureAvailabilityChecks } from './features/feature-availability-database.mjs'
import { featureSwitchChecks } from './features/feature-switches-database.mjs'
import { UPDATE_FROM, featureUpgradeChecks } from './features/feature-upgrade-database.mjs'
import { correctionsChecks } from './features/corrections-database.mjs'
import { administrationChecks, adminPermissionsChecks, secretBadgePermissionsChecks, artistPermissionsChecks, releasePermissionsChecks, venuePermissionsChecks, groupPermissionsChecks, showPermissionsChecks } from './features/admin-permissions-database.mjs'
import { showPackageChecks } from './features/show-package-database.mjs'
import { accountStatesChecks } from './features/account-states-database.mjs'
import { signInMethodChecks } from './features/sign-in-methods-database.mjs'
import { accountDeletionChecks } from './features/account-deletion-database.mjs'
import { accountRecordsChecks } from './features/account-records-database.mjs'
import { adminAlertChecks } from './features/admin-alerts-database.mjs'
import { personalExportChecks } from './features/personal-export-database.mjs'
import { exploreChecks } from './features/explore-database.mjs'
import { pastShowSearchChecks } from './features/past-show-search-database.mjs'
import { secretBadgeRevocationChecks, secretBadgeRevocationUpgradeChecks } from './features/secret-badge-revocation-database.mjs'
import { appleMusicArtistChecks, appleMusicArtistUpgradeChecks } from './features/apple-music-artists-database.mjs'
import { appleMusicReleaseChecks, appleMusicReleaseUpgradeChecks } from './features/apple-music-releases-database.mjs'
import { showAndVenueManagementChecks, showAndVenueManagementUpgradeChecks } from './features/show-and-venue-management-database.mjs'
import { artistIdentityGuardChecks } from './features/artist-identity-guard-database.mjs'
import { discordRsvpRetirementChecks, discordRsvpRetirementUpgradeChecks } from './features/discord-rsvp-retirement-database.mjs'
import { historicalReconciliationChecks, historicalReconciliationUpgradeChecks } from './features/historical-reconciliation-database.mjs'
import { sessionGateChecks, sessionGateUpgradeChecks } from './features/session-gate-database.mjs'
import { performanceIndexChecks, performanceIndexUpgradeChecks } from './features/performance-indexes-database.mjs'
import { memberRemovalChecks, memberRemovalUpgradeChecks } from './features/member-removal-database.mjs'
import { invitationEmailChecks } from './features/invitation-email-database.mjs'
import { historicalAssociationChecks } from './features/historical-association-database.mjs'
import { accountConsolidationChecks } from './features/account-consolidation-database.mjs'
import { consolidationV22Checks } from './features/consolidation-v22-data-database.mjs'
import { artistPopularityChecks } from './features/artist-popularity-database.mjs'
import { artistPictureChecks } from './features/artist-pictures-database.mjs'
import { identityInvitationTokenChecks, identityInvitationTokenUpgradeChecks } from './features/identity-invitation-token-database.mjs'
import { showPresaleChecks } from './features/show-presales-database.mjs'
import { botContractChecks, botMigrationChecks } from './features/bot-contract-database.mjs'
import { attendanceNameSharingChecks } from './features/attendance-name-sharing-database.mjs'
import { discordConfigurationAuditChecks, eventBotOffChecks } from './features/discord-configuration-audit-database.mjs'
import { eventCompanionChecks } from './features/event-companion-database.mjs'
import { memberTimetableChecks } from './features/member-timetable-database.mjs'
import { notificationChecks } from './features/notifications-database.mjs'
import { earlierShowChecks, newShowChecks } from './features/new-shows-database.mjs'
import { releaseLinkChecks } from './features/release-links-database.mjs'
import { artistSoundcloudChecks } from './features/artist-soundcloud-database.mjs'
import { artistSpotifyAbsentChecks } from './features/artist-spotify-absent-database.mjs'
import { memberDirectoryChecks } from './features/member-directory-database.mjs'
import { accountChecklistChecks } from './features/account-checklist-database.mjs'
import { showGuestChecks } from './features/show-guests-database.mjs'
import { calendarFeedChecks, calendarFeedPrototypeCleanupChecks } from './features/calendar-feed-database.mjs'
import { showLifecycleChecks, showStatusChecks } from './features/show-lifecycle-database.mjs'
import { showStatusApplicationChecks } from './features/show-status-application.mjs'
import { showStatusFavoritesChecks } from './features/show-status-favorites-database.mjs'
import { performanceChecks } from './features/performances-database.mjs'
import { performanceApplicationChecks } from './features/performances-application.mjs'
import { figuresChecks } from './features/figures-application.mjs'
import { venueDatesChecks } from './features/venue-dates-application.mjs'
import { showRecyclingChecks } from './features/show-recycling-database.mjs'
import { artistMergeChecks } from './features/artist-merge-database.mjs'
import { auditExclusionChecks } from './features/audit-exclusion-database.mjs'
import { showSelfDeletionChecks } from './features/show-self-deletion-database.mjs'
import { festivalBrandingChecks } from './features/festival-branding-database.mjs'
import { removeShowsPermanently } from '../helpers/database/show-removal.mjs'
import { installDir, chainDir, BASELINE_FILE, incrementalNames, migrationText, upgradeNames } from '../helpers/database/migration-source.mjs'

// The directory a fresh database is installed from: the active migrations (default), or ST_MIGRATION_SOURCE=baseline | chain | <path>.
// The upgrade-path sections below replay the historical chain-001 files one by one (the upgrade path of databases built from that chain):
// they always read those files from `chain` (the active directory until the cutover to the consolidated baseline, the archive afterwards).
// Sections that stop in the middle of the later migrations use `upgradeNames()`: revision r1 and every incremental after it, as production took them.
const dir = process.argv[2] ?? installDir()
const chain = chainDir()
const db = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
let pass = 0, fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log('  PASS', name) } else { fail++; console.log('  FAIL', name, detail) }
}
const q = async (sql, params) => (await db.query(sql, params)).rows
const expectError = async (name, sql, re) => {
  try { await db.exec(sql); ok(name, false, '(no error)') }
  catch (e) { ok(name, re ? re.test(e.message) : true, e.message) }
}

const ALEX = '00000000-0000-0000-0000-00000000000a'
const BOB = '00000000-0000-0000-0000-00000000000b'
const MAL = '00000000-0000-0000-0000-00000000000c'
const ADMIN = '00000000-0000-0000-0000-0000000000ad'
const S1 = '10000000-0000-0000-0000-000000000001'
const S2 = '10000000-0000-0000-0000-000000000002'
const A1 = '20000000-0000-0000-0000-000000000001'
const sha = (t) => createHash('sha256').update(t).digest('hex')
const STORE = 'dorosdstv5ifoevu'
const blob = (path) => `https://${STORE}.public.blob.vercel-storage.com/${path}`

// --- Supabase stubs --------------------------------------------------------
const STUBS = `
  create role anon nologin; create role authenticated nologin;
  create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
  create schema extensions; create schema auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, last_sign_in_at timestamptz, banned_until timestamptz, encrypted_password text,
    raw_app_meta_data jsonb default '{}'::jsonb,
    raw_user_meta_data jsonb default '{}'::jsonb, is_anonymous boolean default false);
  create table auth.identities (
    provider text not null, provider_id text not null,
    user_id uuid not null references auth.users (id) on delete cascade, identity_data jsonb not null, id uuid not null default gen_random_uuid(), created_at timestamptz default now(),
    primary key (provider, provider_id)
  );
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users (id) on delete cascade, created_at timestamptz default now(), updated_at timestamptz default now(), refreshed_at timestamp);
  grant select, insert, update on auth.users, auth.identities to supabase_auth_admin;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  -- A fixture that sets only a subject, or claims without amr, is an ordinary password sign-in, as every session these checks
  -- stand for is (MIG-056 requires a primary credential in amr). A check of a link session sets its own amr, which wins.
  create function auth.jwt() returns jsonb language sql stable as
    $$ select jsonb_build_object('amr', jsonb_build_array(jsonb_build_object('method', 'password')))
         || coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema auth, extensions, public to anon, authenticated, service_role, supabase_auth_admin;
  grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role;
`
await db.exec(STUBS)

// --- 1. Canonical initialization ---------------------------------------------
console.log('Canonical initialization')
const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort()
const chainFiles = readdirSync(chain).filter(f => f.endsWith('.sql')).sort()
if (files[0] === '20261205000000_v2_baseline.sql') {
  ok('the V2 baseline is the first migration, followed only by timestamped roll-forward files',
    /^20261205000000_v2_baseline\.sql$/.test(files[0]) && files.slice(1).every(f => /^\d{14}_[a-z0-9_]+\.sql$/.test(f) && f > files[0]), files.join())
} else {
  // The consolidated baseline (the newest revision, or r1 from its archive): its three files, in order, then only timestamped incremental files.
  ok('the consolidated baseline is installed first (three files: structure, logic, security), followed only by timestamped incremental files',
    BASELINE_FILE.test(files[0]) && files.slice(0, 3).map((f) => f.replace(/^\d+_baseline_r\d+_/, '')).join() === 'schema.sql,logic.sql,security.sql' && files.slice(3).every(f => /^\d{14}_[a-z0-9_]+\.sql$/.test(f) && f > files[2]), files.join())
}
for (const file of files) {
  try { await db.exec(readFileSync(join(dir, file), 'utf8')); ok(`apply ${file} to ${file === files[0] ? 'an empty' : 'the'} database`, true) }
  catch (e) { ok(`apply ${file} to ${file === files[0] ? 'an empty' : 'the'} database`, false, e.message); throw e }
}

// Rows as a V1 import leaves them: identity is a display-name string, user_id is still NULL.
await db.exec(`
  insert into public.shows (id, title, date_time, venue, time_local) values
    ('${S1}', 'Show One', now() - interval '30 days', 'Venue A', '20:00'),
    ('${S2}', 'Show Two', now() + interval '30 days', 'Venue B', '21:00');
  insert into public.artists (id, artist_name, spotify_id) values ('${A1}', 'Artist', 'spOneAAAAAAAAAAAAAAAAA');
  insert into public.rsvps (show_id, name, status) values
    ('${S1}', 'Alex', 'going'), ('${S1}', 'alex', 'maybe'),
    ('${S2}', 'Alex', 'going'), ('${S1}', 'Sam', 'going');
  insert into public.show_costs (show_id, legacy_user_name, category, amount_minor) values
    ('${S1}', 'Alex', 'ticket', 5000), ('${S1}', 'Sam', 'ticket', 7000);
  insert into public.user_badges (legacy_user_name, badge_key) values
    ('Alex', 'first_show'), ('alex', 'first_show'), ('Sam', 'first_show');
  insert into public.merch_items (legacy_user_name, artist_name, name) values ('Alex', 'Artist', 'Shirt');
  insert into public.user_artists (legacy_user_name, artist_id) values ('Alex', '${A1}'), ('alex', '${A1}');
  insert into public.secret_badge_definitions (key, spotify_id, name, description)
    values ('secret_one', 'sp-secret', 'Secret', 'Hidden');
`)
ok('adding an artist writes no follow row (the auto-follow trigger is retired with the follow list)', (await q('select count(*)::int c from discord_artist_follows'))[0].c === 0)

console.log('Schema and security invariants')
ok('18 application tables + 5 V2 identity tables + 2 ticket tables (Phase 4A) + 1 series table (Phase 5C) + lineup, venue and username tables (Phase 6, MAINT-01) + member preferences (MAINT-07) + three attendance tables (MAINT-09) + slug history (MAINT-15) + venue aliases (MAINT-22) + artist identity decisions (MIG-053) + the attendance summary view (FT-0305) + presales, deliveries and subscribers (FT-0314) + show announcement jobs (FT-0306) + the event companion timetable, day-of information, planned sets and checklist (FT-0171) + guest counts (FT-0315) + the post-show review record (V2.1 Task 6) + notifications, preferences, settings, push devices, push deliveries and job runs (FT-0226, FT-0227, FT-0295) + the timetable "last edited by" stamp (MIG-082) + Live Mode arrivals (MIG-087) + festival-wide expenses (MIG-089) + festival information and branding (MIG-091) + the artist bucket list (MIG-092) and its earlier listings (MIG-107) + personal goals (MIG-093) + Explore progress and its Home dismissal (MIG-097) + artist popularity snapshots (MIG-100) + Journal cards and their photos (MIG-135) + Sets of the Night (FT-0391) + shared music references of Top Picks (MIG-165) + the creations of Studio in public', (await q(`select count(*)::int c from information_schema.tables where table_schema='public'`))[0].c === 69)
ok('dead V1 functions absent', (await q(`select count(*)::int c from pg_proc where proname in ('get_past_shows','get_upcoming_shows','get_show_rsvps','get_user_rsvp')`))[0].c === 0)
ok('RLS enabled on every public and private table', (await q(`select count(*)::int c from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ('public','private') and c.relkind='r' and not c.relrowsecurity`))[0].c === 0)
ok('anon holds no table privilege anywhere in public or private', (await q(`select count(*)::int c from information_schema.role_table_grants where grantee='anon' and table_schema in ('public','private')`))[0].c === 0)
ok('no API role holds TRUNCATE, REFERENCES or TRIGGER', (await q(`select count(*)::int c from information_schema.role_table_grants where grantee in ('anon','authenticated','public') and privilege_type in ('TRUNCATE','REFERENCES','TRIGGER') and table_schema in ('public','private')`))[0].c === 0)
ok('every SECURITY DEFINER function pins an empty search_path', (await q(`select count(*)::int c from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prosecdef and not coalesce(p.proconfig @> array['search_path=""'], false)`))[0].c === 0)
ok('no private function is executable by anon or PUBLIC', (await q(`select count(*)::int c from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('public', p.oid, 'execute'))`))[0].c === 0)
ok('the Before User Created hook is executable only by supabase_auth_admin', (await q(`select has_function_privilege('supabase_auth_admin','public.hook_before_user_created(jsonb)','execute') a,
  has_function_privilege('authenticated','public.hook_before_user_created(jsonb)','execute') b,
  has_function_privilege('anon','public.hook_before_user_created(jsonb)','execute') c,
  has_function_privilege('service_role','public.hook_before_user_created(jsonb)','execute') d`))[0].a === true &&
  (await q(`select has_function_privilege('authenticated','public.hook_before_user_created(jsonb)','execute') b`))[0].b === false)
ok('registration policy starts invite-only at revision 0 with no audit rows', JSON.stringify(await q('select mode, revision from private.registration_policy')) === '[{"mode":"invite_only","revision":0}]' &&
  (await q('select count(*)::int c from private.registration_policy_audit'))[0].c === 0)
ok('only the profile constraint for avatars, and it is the trusted-host check', JSON.stringify(await q(`select conname, convalidated from pg_constraint where conrelid='public.profiles'::regclass and conname like 'profiles_avatar_url%'`)) === '[{"conname":"profiles_avatar_url_trusted","convalidated":true}]')

console.log('Legacy identity register')
ok('legacy identities are registered by the explicit seed (Alex, alex, Sam)', (await q('select private.seed_legacy_identities() n'))[0].n === 3 && (await q('select count(*)::int c from legacy_identities'))[0].c === 3)
ok('seed is idempotent', (await q('select private.seed_legacy_identities() n'))[0].n === 0)
ok('legacy values preserved', (await q(`select count(*)::int c from show_costs where legacy_user_name in ('Alex','Sam')`))[0].c === 2)
await expectError('a row with neither a legacy name nor an owner is refused', `insert into show_costs (show_id, category, amount_minor) values ('${S1}', 'ticket', 100)`, /show_costs_identity_present/)

console.log('Invitation constraints')
await db.exec(`
  insert into public.invitations (email, token_hash, expires_at) values
    ('alex@example.com', '${sha('tok-alex')}', now() + interval '7 days'),
    ('bob@example.com',  '${sha('tok-bob')}',  now() + interval '7 days'),
    ('admin@example.com','${sha('tok-admin')}',now() + interval '7 days');
`)
await expectError('duplicate open invitation blocked', `insert into public.invitations (email, token_hash, expires_at) values ('alex@example.com', '${sha('x')}', now() + interval '1 day')`, /invitations_one_open_per_email/)
await expectError('invitation > 30 days rejected', `insert into public.invitations (email, token_hash, expires_at) values ('z@example.com', '${sha('z')}', now() + interval '31 days')`, /invitations_expiry_window/)

console.log('auth.users triggers')
await db.exec(`
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values
    ('${ALEX}', 'alex@example.com', '{"provider":"email"}', '{"invite_token":"tok-alex","display_name":"Alex"}'),
    ('${BOB}', 'bob@example.com', '{"provider":"google"}', '{"full_name":"Bob B","email_verified":true}'),
    ('${ADMIN}', 'admin@example.com', '{"provider":"google"}', '{"email_verified":true}');
  -- An account that exists in auth without a profile (for example, created while the registration triggers were
  -- bypassed). It must have no access to any application data.
  set session_replication_role = replica;
  insert into auth.users (id, email) values ('${MAL}', 'mallory@example.com');
  set session_replication_role = origin;
`)
ok('invite token never persisted', (await q(`select count(*)::int c from auth.users where raw_user_meta_data ? 'invite_token'`))[0].c === 0)
ok('invitation consumed (single use)', (await q(`select used_by from invitations where email='alex@example.com'`))[0].used_by === ALEX)
ok('profiles created for invited users only', (await q('select count(*)::int c from profiles'))[0].c === 3)
ok('no profile for the profile-less account', (await q(`select count(*)::int c from profiles where id='${MAL}'`))[0].c === 0)
ok('profile display name from metadata', (await q(`select display_name from profiles where id='${BOB}'`))[0].display_name === 'Bob B')
ok('profile starts with no theme and system appearance', JSON.stringify(await q(`select theme_id, appearance_mode, avatar_url from profiles where id='${BOB}'`)) === '[{"theme_id":null,"appearance_mode":"system","avatar_url":null}]')
await db.exec(`insert into app_admins (user_id) values ('${ADMIN}')`)

console.log('Legacy claims')
await db.exec(`
  insert into invitation_legacy_identities (invitation_id, legacy_identity_id)
  select i.id, li.id from invitations i, legacy_identities li
  where i.email = 'alex@example.com' and li.legacy_name in ('Alex', 'alex');
  insert into invitation_legacy_identities (invitation_id, legacy_identity_id)
  select i.id, li.id from invitations i, legacy_identities li
  where i.email = 'bob@example.com' and li.legacy_name = 'Sam';
`)
ok('unverified email cannot claim', (await q(`select private.apply_legacy_claims('${ALEX}') r`))[0].r.status === 'email_not_verified')
await db.exec(`update auth.users set email_confirmed_at = now()`)
// Confirming the address claims by itself (MIG-063); the counts are read back from the records.
const claimed = (await q(`select (select count(*) from legacy_identities where user_id='${ALEX}')::int identities,
  (select count(*) from rsvps where user_id='${ALEX}')::int rsvps, (select count(*) from show_costs where user_id='${ALEX}')::int show_costs,
  (select count(*) from user_badges where user_id='${ALEX}')::int user_badges, (select count(*) from merch_items where user_id='${ALEX}')::int merch_items,
  (select count(*) from user_artists where user_id='${ALEX}')::int user_artists`))[0]
ok('claim attaches records', claimed.identities === 2 && claimed.rsvps === 2 && claimed.show_costs === 1 && claimed.user_badges === 1 && claimed.merch_items === 1 && claimed.user_artists === 1, JSON.stringify(claimed))
const r1 = (await q(`select private.apply_legacy_claims('${ALEX}') r`))[0].r
ok('duplicates left unattached, not deleted', r1.unattached_duplicates === 3, JSON.stringify(r1))
const r2 = (await q(`select private.apply_legacy_claims('${ALEX}') r`))[0].r
ok('claim retry is idempotent', r2.identities_newly_claimed === 0 && r2.attached.rsvps === 0, JSON.stringify(r2))
ok('legacy names kept on claimed rows', (await q(`select count(*)::int c from rsvps where user_id='${ALEX}' and name is not null`))[0].c === 2)
await q(`select private.apply_legacy_claims('${BOB}')`)
// Admin mistakenly maps Sam to Alex too -> must not be reassigned
await db.exec(`insert into invitation_legacy_identities (invitation_id, legacy_identity_id)
  select i.id, li.id from invitations i, legacy_identities li where i.email='alex@example.com' and li.legacy_name='Sam'`)
const r3 = (await q(`select private.apply_legacy_claims('${ALEX}') r`))[0].r
ok('identity claimed by another account is not reassigned', r3.conflicting_identities.includes('Sam') && (await q(`select user_id from legacy_identities where legacy_name='Sam'`))[0].user_id === BOB, JSON.stringify(r3))
ok('uninvited account claims nothing', (await q(`select private.apply_legacy_claims('${MAL}') r`))[0].r.identities_owned === 0)

console.log('Discord RSVP synchronization is retired (MIG-054, DEC-352; the full checks are in the G-07a module)')
await db.exec(`
  insert into discord_user_mapping (discord_user_id, user_name, discord_username) values ('d1', 'Sam', 'samd');
  insert into discord_rsvps (show_id, discord_user_id, discord_guild_id, status) values ('${S2}', 'd1', 'g', 'maybe');
  update discord_rsvps set status = 'going' where discord_user_id = 'd1';
`)
ok('a Discord RSVP no longer writes the main rsvps table (retired no-op, MIG-054)', (await q(`select count(*)::int c from rsvps where show_id='${S2}' and name='Sam'`))[0].c === 0)

const ownedRecords = async (userId) => {
  const snapshot = {}
  for (const table of ['rsvps', 'show_costs', 'merch_items', 'user_badges', 'legacy_identities', 'app_admins']) {
    snapshot[table] = await q(`select * from public.${table} where user_id = '${userId}' order by 1`)
  }
  return JSON.stringify(snapshot)
}

// --- 2. RLS as API roles -------------------------------------------------------
const as = async (role, sub, fn) => {
  await db.exec(`set role ${role}`)
  await db.exec(`select set_config('request.jwt.claim.sub', '${sub ?? ''}', false), set_config('request.jwt.claims', '${sub ? JSON.stringify({ sub, role }) : '{}'}', false)`)
  try { return await fn() } finally { await db.exec('reset role') }
}
console.log('RLS / grants: anon')
await as('anon', null, async () => {
  await expectError('anon cannot read shows', 'select * from public.shows', /permission denied/)
  await expectError('anon cannot read profiles', 'select * from public.profiles', /permission denied/)
  await expectError('anon cannot call claim', 'select public.claim_my_legacy_identities()', /permission denied/)
  await expectError('anon cannot call hook', `select public.hook_before_user_created('{}'::jsonb)`, /permission denied/)
})
// B-22: a member's earned secret badge, with the metadata the evaluator stores for it.
await db.exec(`insert into public.user_badges (user_id, badge_key, metadata) values
  ('${BOB}', 'secret_fixture', '{"artist_name":"Fixture Artist","spotify_id":"sp-secret"}'::jsonb)`)
// B-43: another member's expense, which Alex must never be able to see, edit or delete.
await db.exec(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${S2}', '${BOB}', 'ticket', 777)`)
// Secret badges: administrators work on them through the server's key alone, so the refusal of everyone else is the database's own.
const secretBadgesClosed = async (who) => {
  for (const [what, sql, inside] of [
    ['create', "insert into public.secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_probe', 'sp-probe', 'Probe', 'Synthetic.', 'lifetime')"],
    ['edit', "update public.secret_badge_definitions set name = 'Changed'"], ['archive', 'update public.secret_badge_definitions set archived_at = now()'],
    ['delete', 'delete from public.secret_badge_definitions'],
    // MIG-157: these two are functions a signed-in person can call since a member may be given badges.revoke; without it the function refuses.
    ['revoke', `select public.revoke_secret_badge('${S1}', 'probe', 0, 0)`, true], ['reactivate', `select public.reactivate_secret_badge('${S1}', 'probe')`, true],
    ['reach the administrators of', `insert into public.app_admins (user_id) values ('${ALEX}')`],
  ]) await expectError(`${who} cannot ${what} secret badges directly`, sql, inside && who !== 'a visitor' ? /^This needs a permission you do not have\.$/ : /permission denied/)
}
await as('anon', null, () => secretBadgesClosed('a visitor'))
console.log('RLS / grants: member (Alex)')
await as('authenticated', ALEX, async () => {
  ok('member reads shows', (await q('select count(*)::int c from shows'))[0].c === 2)
  ok('member sees all community RSVPs incl. unclaimed legacy', (await q('select count(*)::int c from rsvps'))[0].c === 4)
  ok('member sees only own expenses', (await q('select count(*)::int c from show_costs'))[0].c === 1)
  ok('member sees only own merch', (await q('select count(*)::int c from merch_items'))[0].c === 1)
  ok('member reads profiles', (await q('select count(*)::int c from profiles'))[0].c === 3)
  ok('member reads only their own badge rows (B-22)', JSON.stringify(await q('select user_id, badge_key from user_badges')) === `[{"user_id":"${ALEX}","badge_key":"first_show"}]`)
  ok("member cannot read another member's secret badge key or metadata (B-22)", (await q(`select count(*)::int c from user_badges where user_id = '${BOB}' or badge_key like 'secret%' or metadata is not null`))[0].c === 0)
  ok('member cannot read unclaimed legacy badge rows (B-22)', (await q('select count(*)::int c from user_badges where user_id is null'))[0].c === 0)
  await expectError('member cannot write badges', `insert into user_badges (user_id, badge_key) values ('${ALEX}', 'shows_5')`, /permission denied/)
  await expectError('secret badge definitions hidden', 'select * from public.secret_badge_definitions', /permission denied/)
  await secretBadgesClosed('a member')
  await expectError('invitations hidden', 'select * from public.invitations', /permission denied/)
  await expectError('legacy identities hidden', 'select * from public.legacy_identities', /permission denied/)
  await expectError('discord tables hidden', 'select * from public.discord_rsvps', /permission denied/)
  // DR-175 (MIG-062): RSVPs are written only through set_my_rsvp; a member holds no direct insert or update.
  await expectError('cannot RSVP as another user', `insert into rsvps (show_id, user_id, status) values ('${S2}', '${BOB}', 'going')`, /permission denied/)
  await expectError('cannot insert an own RSVP directly', `insert into rsvps (show_id, user_id, status) values ('${S2}', '${ALEX}', 'maybe')`, /permission denied/)
  await expectError('cannot write legacy name column', `insert into rsvps (show_id, name, user_id, status) values ('${S2}', 'Bob', '${ALEX}', 'going')`, /permission denied/)
  await expectError('cannot reassign RSVP owner', `update rsvps set user_id = '${BOB}' where user_id = '${ALEX}'`, /permission denied/)
  await expectError('cannot update an own RSVP directly', `update rsvps set status = 'maybe' where show_id = '${S2}'`, /permission denied/)
  await db.exec(`select public.set_my_rsvp('${S2}', 'maybe')`)
  await db.exec(`select public.set_my_rsvp('${S2}', 'maybe')`)
  ok('the function changes only the own RSVP, and keeps one per show', (await q(`select count(*)::int c from rsvps where show_id='${S2}' and status='maybe'`))[0].c === 1)
  await db.exec(`insert into show_costs (show_id, user_id, category, amount_minor) values ('${S2}', '${ALEX}', 'travel', 1200)`)
  await expectError('cannot add expense for another user', `insert into show_costs (show_id, user_id, category, amount_minor) values ('${S2}', '${BOB}', 'travel', 1)`, /row-level security/)
  // B-43: expenses depend on ownership and membership only, never on an RSVP or attendance.
  await db.exec(`insert into shows (title, date_time, venue, time_local) values ('Expense only', now() - interval '1 day', 'V', '19:00')`)
  const expenseOnly = (await q(`select id from shows where title = 'Expense only'`))[0].id
  await db.exec(`insert into show_costs (show_id, user_id, category, amount_minor) values ('${expenseOnly}', '${ALEX}', 'ticket', 4500)`)
  ok('member can record an expense for a show with no RSVP', (await q(`select count(*)::int c from show_costs where show_id = '${expenseOnly}'`))[0].c === 1)
  await db.exec(`update show_costs set amount_minor = 5000 where show_id = '${expenseOnly}'`)
  ok('member can edit that expense', (await q(`select amount_minor from show_costs where show_id = '${expenseOnly}'`))[0].amount_minor === 5000)
  await db.exec(`select public.set_my_rsvp('${expenseOnly}', 'going')`)
  await db.exec(`delete from rsvps where show_id = '${expenseOnly}' and user_id = '${ALEX}'`)
  ok('removing the RSVP (attendance) leaves the expense readable', (await q(`select count(*)::int c from show_costs where show_id = '${expenseOnly}'`))[0].c === 1)
  await db.exec(`delete from show_costs where show_id = '${expenseOnly}'`)
  ok('member can delete that expense with no RSVP', (await q(`select count(*)::int c from show_costs where show_id = '${expenseOnly}'`))[0].c === 0)
  ok("another member's expense is invisible to edit or delete", (await q(`update show_costs set amount_minor = 1 where user_id = '${BOB}' returning id`)).length === 0
    && (await q(`delete from show_costs where user_id = '${BOB}' returning id`)).length === 0)
  await db.exec(`insert into shows (title, date_time, venue, time_local) values ('New', now(), 'V', '19:00')`)
  ok('member can create show', (await q(`select count(*)::int c from shows where title='New'`))[0].c === 1)
  await db.exec(`delete from shows where title = 'New'`)
  ok('non-admin delete affects 0 rows (row-level security filters it before the recycling-bin guard)', (await q(`select count(*)::int c from shows where title='New'`))[0].c === 1)
  await db.exec(`update profiles set display_name = 'Alex V2' where id = '${BOB}'`)
  ok('cannot edit another profile', (await q(`select display_name from profiles where id='${BOB}'`))[0].display_name === 'Bob B')
  ok('claim RPC callable by member', (await q('select public.claim_my_legacy_identities() r'))[0].r.status === 'ok')
  await expectError('admin RPC denied to member', `select public.admin_apply_legacy_claims('${ALEX}')`, /permission denied/)
  await expectError('cannot follow artist as another user', `insert into user_artists (user_id, artist_id) values ('${BOB}', '${A1}')`, /row-level security/)
})
console.log('RLS / grants: admin, profile-less account, service role')
await as('authenticated', ADMIN, async () => {
  await expectError('an administrator cannot delete a show directly either (FT-0304)', `delete from shows where title = 'New'`, /recycling bin/)
  const newShow = (await q(`select id from shows where title='New'`))[0].id
  ok('an administrator recycles, then permanently deletes, a show',
    (await q('select public.recycle_shows(array[$1::uuid]) r', [newShow]))[0].r.status === 'recycled'
    && (await q('select public.purge_recycled_shows(array[$1::uuid]) r', [newShow]))[0].r.status === 'purged'
    && (await q(`select count(*)::int c from shows where title='New'`))[0].c === 0)
})
await as('authenticated', BOB, async () => {
  ok('each member reads only their own badge rows, secret metadata included (B-22)',
    JSON.stringify(await q('select user_id, badge_key from user_badges order by badge_key')) === `[{"user_id":"${BOB}","badge_key":"first_show"},{"user_id":"${BOB}","badge_key":"secret_fixture"}]`)
})
await as('authenticated', MAL, async () => {
  ok('profile-less account sees no badges (B-22)', (await q('select count(*)::int c from user_badges'))[0].c === 0)
  ok('profile-less account sees no shows', (await q('select count(*)::int c from shows'))[0].c === 0)
  ok('profile-less account sees no RSVPs', (await q('select count(*)::int c from rsvps'))[0].c === 0)
  await expectError('profile-less account cannot insert show', `insert into shows (title, date_time, venue, time_local) values ('X', now(), 'V', '19:00')`, /row-level security/)
})
await as('service_role', null, async () => {
  ok("another member's expenses were not changed by a member (B-43)", (await q(`select sum(amount_minor)::int s, count(*)::int c from show_costs where user_id = '${BOB}'`))[0].s === 7777)
  ok('service_role still reads every badge row (B-22)', (await q('select count(*)::int c from user_badges'))[0].c === 4)
  ok('service_role reads secret badges', (await q('select count(*)::int c from secret_badge_definitions'))[0].c === 1)
  await q("insert into artists (artist_name, spotify_id) values ('Guard Test Artist', 'guardtest000000000000x')")
  await expectError('the service role can no longer read the retired follow list', 'select 1 from discord_artist_follows', /permission denied/)
})

ok('an artist added by the server gets no follow row either', (await q("select count(*)::int c from discord_artist_follows df join artists a on a.id = df.artist_id where a.spotify_id = 'guardtest000000000000x'"))[0].c === 0)

console.log('Profile editing and preferences')
const beforeRename = await ownedRecords(ALEX)
await as('authenticated', ALEX, async () => {
  const edited = await q(`update profiles set display_name = 'dj Fixture', avatar_url = '${blob('avatars/h/1.webp')}'
    where id = '${ALEX}' returning id, display_name, avatar_url`)
  ok('member can save their own name and avatar together',
    edited[0]?.id === ALEX && edited[0]?.display_name === 'dj Fixture' && edited[0]?.avatar_url === blob('avatars/h/1.webp'))
})
ok('renaming leaves UUID ownership, legacy mappings, and admin membership intact', beforeRename === await ownedRecords(ALEX))
await as('authenticated', ALEX, async () => {
  const saved = await q(`update profiles set theme_id = 'afterglow', appearance_mode = 'dark'
    where id = '${ALEX}' returning theme_id, appearance_mode`)
  ok('member can update both preferences on own profile', saved[0]?.theme_id === 'afterglow' && saved[0]?.appearance_mode === 'dark')
  ok('member cannot change another profile’s preferences', (await q(`update profiles set appearance_mode = 'light' where id = '${BOB}' returning id`)).length === 0)
  await expectError('member still cannot write profile ID', `update profiles set id = id where id = '${ALEX}'`, /permission denied/)
  await expectError('malformed preference theme ID rejected', `update profiles set theme_id = 'not valid' where id = '${ALEX}'`, /profiles_theme_id_format/)
  await expectError('invalid preference appearance rejected', `update profiles set appearance_mode = 'auto' where id = '${ALEX}'`, /profiles_appearance_mode_check/)
})
await as('authenticated', MAL, async () => {
  ok('non-member cannot read profile preferences', (await q('select theme_id from profiles')).length === 0)
  ok('non-member cannot write profile preferences', (await q("update profiles set appearance_mode = 'light' returning id")).length === 0)
})
await as('anon', null, async () => {
  await expectError('anon cannot read profile preferences', 'select theme_id from profiles', /permission denied/)
  await expectError('anon cannot write profile preferences', "update profiles set appearance_mode = 'light'", /permission denied/)
})

// --- 3. Registration policy ----------------------------------------------------
console.log('Registration policy and Discord Auth')
const ownedBefore = await ownedRecords(ALEX)
const hook = async (user) => (await q('select public.hook_before_user_created($1::jsonb) r', [JSON.stringify({ metadata: {}, user })]))[0].r
const u = (email, provider, meta = {}, anon = false) => ({ email, app_metadata: { provider, providers: [provider] }, user_metadata: meta, is_anonymous: anon })
const providers = ['email', 'google', 'discord']
const adminMode = (mode, revision) => as('authenticated', ADMIN, async () =>
  (await q('select public.set_registration_mode($1, $2) r', [mode, revision]))[0].r)
const account = (email, provider, metadata = {}, anonymous = false) => u(email, provider,
  { ...(provider === 'email' ? {} : { email_verified: true }), ...metadata }, anonymous)
const callHook = (user) => as('supabase_auth_admin', null, () => hook(user))
const insertUser = async (user) => (await q(`
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data, is_anonymous)
  values (gen_random_uuid(), $1, $2::jsonb, $3::jsonb, $4) returning id
`, [user.email, JSON.stringify(user.app_metadata), JSON.stringify(user.user_metadata), user.is_anonymous]))[0].id
const reject = async (name, user, message) => {
  const response = await callHook(user)
  ok(`${name}: hook rejects`, response.error?.http_code === 403 && message.test(response.error.message), response)
  try {
    await as('supabase_auth_admin', null, () => insertUser(user))
    ok(`${name}: insert rejects`, false, 'Unexpected account creation')
  } catch (error) {
    ok(`${name}: insert rejects`, message.test(error.message), error.message)
  }
}
const createInvite = async (email, token, state) => {
  await q(`insert into invitations (email, token_hash, created_at, expires_at, revoked_at)
    values ($1, $2, now() - interval '2 days', now() + $3::interval,
      case when $4 then now() else null end)`,
  [email, sha(token), state === 'expired' ? '-1 day' : '7 days', state === 'revoked'])
}

await as('anon', null, async () => {
  ok('anonymous UI can read only the initial mode', (await q('select public.get_registration_mode() mode'))[0].mode === 'invite_only')
  await expectError('anon cannot read settings attribution', 'select public.get_registration_settings()', /permission denied/)
  await expectError('anon cannot update registration', "select public.set_registration_mode('open', 0)", /permission denied/)
  await expectError('anon cannot list members', 'select public.list_registration_members(0)', /permission denied/)
})
await as('authenticated', ALEX, async () => {
  await expectError('member cannot call policy setter', "select public.set_registration_mode('open', 0)", /Administrator access required/)
  await expectError('member cannot read settings attribution', 'select public.get_registration_settings()', /Administrator access required/)
  await expectError('member cannot list members', 'select public.list_registration_members(0)', /Administrator access required/)
  await expectError('member cannot update policy table directly', "update private.registration_policy set mode = 'open'", /permission denied/)
})
await as('authenticated', ADMIN, async () => {
  await expectError('admin must use audited setter', "update private.registration_policy set mode = 'open'", /permission denied/)
  await expectError('admin cannot save an invalid mode', "select public.set_registration_mode('invalid', 0)", /Invalid registration mode/)
})

for (const provider of providers) {
  const email = `invite-${provider}@example.test`
  const inviteToken = `test-token-${provider}`
  const meta = provider === 'email' ? { invite_token: inviteToken } : {}
  await createInvite(email, inviteToken)
  await reject(`${provider} uninvited`, account(`uninvited-${provider}@example.test`, provider, meta), /valid invitation/)
  for (const state of ['expired', 'revoked']) {
    const deniedEmail = `${state}-${provider}@example.test`
    const deniedToken = `${state}-token-${provider}`
    await createInvite(deniedEmail, deniedToken, state)
    await reject(`${provider} ${state}`, account(deniedEmail, provider, { invite_token: deniedToken }), /valid invitation/)
  }
  if (provider === 'email') {
    await reject('invalid token on invited email', account(email, provider, { invite_token: 'invalid' }), /valid invitation/)
    await reject('missing token on invited email', account(email, provider), /valid invitation/)
  }
  const signup = account(email.toUpperCase(), provider, meta)
  ok(`${provider} invited: hook allows`, !(await callHook(signup)).error)
  const id = await as('supabase_auth_admin', null, () => insertUser(signup))
  const state = (await q(`
    select i.used_by, p.id as profile, u.raw_user_meta_data ? 'invite_token' as has_token
    from invitations i join profiles p on p.id = i.used_by join auth.users u on u.id = p.id where i.email = $1
  `, [email]))[0]
  ok(`${provider} invited: profile created and invitation consumed once`,
    state?.used_by === id && state?.profile === id && !state?.has_token)
  await reject(`${provider} consumed invitation`, signup, /valid invitation/)
}

const open = await adminMode('open', 0)
ok('open mode returns new revision and administrator attribution', open.mode === 'open' &&
  open.revision === 1 && open.changed_by_name === (await q('select display_name from profiles where id = $1', [ADMIN]))[0].display_name)
ok('no-op save does not add a policy revision', (await adminMode('open', 1)).revision === 1)
await as('authenticated', ADMIN, () =>
  expectError('stale administrator cannot overwrite newer mode', "select public.set_registration_mode('closed', 0)", /settings changed/))
await reject('anonymous account during open registration', account('anon@example.test', 'email', {}, true), /method is unavailable/)
await reject('unsupported provider during open registration', account('other@example.test', 'github'), /method is unavailable/)
for (const provider of ['google', 'discord']) {
  const email = `verified-${provider}@example.test`
  await reject(`${provider} unverified email`, account(email, provider, { email_verified: false }), /verified email/)
  await reject(`${provider} missing verification claim`, u(email, provider), /verified email/)
  await reject(`${provider} string verification claim`, account(email, provider, { email_verified: 'true' }), /verified email/)
  await reject(`${provider} missing email`, account(null, provider), /verified email/)
  await reject(`${provider} malformed email`, account('broken@', provider), /verified email/)
}

const legacyEmail = 'legacy-open@example.test'
await createInvite(legacyEmail, 'legacy-token')
await q("insert into legacy_identities (legacy_name) values ('Unclaimed Fixture')")
await q(`insert into invitation_legacy_identities (invitation_id, legacy_identity_id)
  select i.id, l.id from invitations i, legacy_identities l where i.email = $1 and l.legacy_name = 'Unclaimed Fixture'`, [legacyEmail])
for (const provider of providers) {
  const signup = account(`open-${provider}@example.test`, provider, { admin: true })
  ok(`${provider} uninvited in open mode: hook allows`, !(await callHook(signup)).error)
  const id = await as('supabase_auth_admin', null, () => insertUser(signup))
  ok(`${provider} open mode: ordinary profile provisioned`, (await q(`select exists(select 1 from profiles where id = $1)
    and not exists(select 1 from app_admins where user_id = $1) as ordinary`, [id]))[0].ordinary)
}
const legacyId = await insertUser(account(legacyEmail, 'email', { invite_token: 'legacy-token', display_name: 'Unclaimed Fixture' }))
await q('update auth.users set email_confirmed_at = now() where id = $1', [legacyId])
await as('authenticated', legacyId, () => q('select public.claim_my_legacy_identities()'))
const legacyAfterOpen = (await q(`select i.used_by, l.user_id from invitations i, legacy_identities l
  where i.email = $1 and l.legacy_name = 'Unclaimed Fixture'`, [legacyEmail]))[0]
ok('open registration preserves the mapped invitation and associates its approved history with the verified address (DEC-071 superseded for this only, MIG-063)',
  legacyAfterOpen.used_by === null && legacyAfterOpen.user_id === legacyId)

// Simulate Auth's verified automatic linking and returning-user updates to
// auth.identities. Supabase Auth owns account matching and the provider exchange.
async function returningMembers(mode) {
  await as('supabase_auth_admin', null, async () => {
    for (const provider of ['google', 'discord']) {
      await q(`insert into auth.identities (provider, provider_id, user_id, identity_data)
        values ($1, 'fixture-provider-subject', $2, '{"email":"alex@example.com","email_verified":true}')
        on conflict (provider, provider_id) do update set identity_data = excluded.identity_data`, [provider, ALEX])
      await expectError(`${provider} existing identity rejects an unverified email in ${mode}`,
        `update auth.identities set identity_data = '{"email":"alex@example.com","email_verified":false}' where provider = '${provider}'`, /verified email/)
    }
    await q('update auth.users set last_sign_in_at = now() where id = $1', [ALEX])
  })
  ok(`returning member retains one profile and existing UUID-owned records in ${mode}`,
    ownedBefore === await ownedRecords(ALEX) &&
    (await q(`select count(*)::int c from profiles where id = $1`, [ALEX]))[0].c === 1)
}
await returningMembers('open')

const started = account('started-open@example.test', 'discord')
ok('OAuth flow starts while open', !(await callHook(started)).error)
await adminMode('closed', 1)
await reject('in-flight signup after the policy closes', started, /currently closed/)
for (const provider of providers) {
  await reject(`${provider} denied when closed even with an outstanding invite`,
    account(legacyEmail, provider, { invite_token: 'legacy-token' }), /currently closed/)
}
await returningMembers('closed')
await adminMode('invite_only', 2)
await returningMembers('invite_only')
ok('switching back preserves the outstanding invitation', !(await callHook(account(legacyEmail, 'email', { invite_token: 'legacy-token' }))).error)
const audit = await q('select previous_mode, mode, changed_by from private.registration_policy_audit order by revision')
ok('audit records every transition with the authenticated actor', audit.length === 3 && audit.every((row) => row.changed_by === ADMIN) &&
  audit.map((row) => row.previous_mode + '>' + row.mode).join(',') === 'invite_only>open,open>closed,closed>invite_only')

await as('authenticated', ADMIN, async () => {
  const list = (await q('select public.list_registration_members(0) r'))[0].r
  const linked = list.members.find((entry) => entry.display_name === 'dj Fixture')
  ok('admin member list returns verified account stats and linked methods',
    linked?.email_verified && !linked.is_admin && typeof linked.last_sign_in_at === 'string' &&
    linked.providers.join(',') === 'discord,google' && list.members.some((entry) => entry.is_admin))
  ok('member list excludes auth-only users and sensitive auth fields',
    list.members.length === (await q('select count(*)::int c from profiles'))[0].c &&
    list.members.every((entry) => !('email' in entry) && !('identity_data' in entry) && typeof entry.id === 'string' && typeof entry.is_self === 'boolean'))
})

await db.exec('alter table private.registration_policy drop constraint registration_policy_mode_check')
for (const state of ['invalid', 'missing']) {
  await db.exec(state === 'invalid' ? "update private.registration_policy set mode = 'invalid'" : 'delete from private.registration_policy')
  await reject(`${state} policy`, account('fail-closed@example.test', 'email'), /temporarily unavailable/)
}
await db.exec(`
  insert into private.registration_policy (mode, revision) values ('invite_only', 3);
  alter table private.registration_policy add constraint registration_policy_mode_check
    check (mode in ('invite_only', 'open', 'closed'));
`)

await adminMode('open', 3)
await db.exec(`
  insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
  select gen_random_uuid(), 'page-' || n || '@example.test', '{"provider":"email"}',
    jsonb_build_object('display_name', 'Page fixture ' || n) from generate_series(1, 26) n;
`)
await as('authenticated', ADMIN, async () => {
  const first = (await q('select public.list_registration_members(0) r'))[0].r
  const second = (await q('select public.list_registration_members(25) r'))[0].r
  const firstNames = new Set(first.members.map((entry) => entry.display_name))
  ok('directory paginates with stable ordering and a next-page indicator',
    first.members.length === 25 && first.has_more && second.members.length > 0 &&
    !second.has_more && second.members.every((entry) => !firstNames.has(entry.display_name)))
})

console.log('Stale revision is reported as PT409')
await as('authenticated', ADMIN, async () => {
  const settings = (await q('select public.get_registration_settings() r'))[0].r
  let code = null, message = ''
  try { await q('select public.set_registration_mode($1, $2)', ['closed', settings.revision + 7]) } catch (e) { code = e.code; message = e.message }
  ok('a stale revision raises PT409 (HTTP 409 through PostgREST), not a retryable 40001', code === 'PT409' && /settings changed/.test(message), `${code} ${message}`)
})
await as('authenticated', ALEX, async () => {
  let code = null
  try { await q("select public.set_registration_mode('closed', 0)") } catch (e) { code = e.code }
  ok('a non-administrator is refused with 42501 before any revision check', code === '42501', String(code))
})
ok('the setter is security definer with an empty search_path, executable by members and not by anon',
  JSON.stringify(await q(`select prosecdef, proconfig from pg_proc where oid = 'private.set_registration_mode'::regproc`)) === JSON.stringify([{ prosecdef: true, proconfig: ['search_path=""'] }]) &&
  (await q(`select has_function_privilege('authenticated', 'public.set_registration_mode(text,integer)', 'execute') b`))[0].b === true &&
  (await q(`select has_function_privilege('anon', 'public.set_registration_mode(text,integer)', 'execute') a`))[0].a === false)

// --- 4. Trusted avatar hosts ---------------------------------------------------
console.log('Trusted avatar hosts (profiles_avatar_url_trusted)')
await db.exec(`update public.profiles set avatar_url = null`)
const setAvatar = (id, value) => db.query('update public.profiles set avatar_url = $1 where id = $2', [value, id])
const host = (id) => `https://${id}.public.blob.vercel-storage.com/`
const accepted = {
  'the shared Blob store (avatar path)': blob('avatars/hash/id.webp'),
  'the shared Blob store (poster path)': blob('posters/1700000000000-abc.png'),
  'the shared store, upper-case host': host(STORE).toUpperCase().replace('HTTPS', 'https') + 'avatars/x.webp',
  'Google photo': 'https://lh3.googleusercontent.com/a/ACg8ocXyZ=s96-c',
  'Google photo host lh1': 'https://lh1.googleusercontent.com/-abc/photo.jpg',
  'Google photo host lh6': 'https://lh6.googleusercontent.com/-abc/photo.jpg',
  'Google photo, upper-case host': 'https://LH3.GoogleUserContent.com/a/ACg8ocXyZ=s96-c',
  'a Blob URL with a query string': blob('avatars/hash/id.webp?v=2'),
  'null': null,
}
for (const [label, value] of Object.entries(accepted)) {
  await as('authenticated', BOB, async () => {
    ok(`accepts ${label}`, (await setAvatar(BOB, value)).affectedRows === 1)
  })
}
const refused = {
  'an arbitrary external image': 'https://tracker.example.test/pixel.png',
  'another Blob store (anyone can create one)': host('someoneelsestore') + 'a.webp',
  'a lookalike suffix on the store host': host(STORE).slice(0, -1) + '.evil.test/a.webp',
  'the store host as a path on another host': 'https://evil.test/' + STORE + '.public.blob.vercel-storage.com/a.webp',
  'a prefix of the store id': host('dorosdstv5ifoev') + 'a.webp',
  'a suffix added to the store id': host(STORE + 'x') + 'a.webp',
  'credentials in front of the store host': `https://user:pw@${STORE}.public.blob.vercel-storage.com/a.webp`,
  'a userinfo trick with the store host as the user': `https://${STORE}.public.blob.vercel-storage.com@evil.test/a.webp`,
  'a port on the store host': `https://${STORE}.public.blob.vercel-storage.com:8443/a.webp`,
  'http instead of https': host(STORE).replace('https', 'http') + 'a.webp',
  'a protocol-relative URL': host(STORE).slice(6) + 'a.webp',
  'the store host with no path': host(STORE).slice(0, -1),
  'a Discord CDN photo (never copied to a profile)': 'https://cdn.discordapp.com/avatars/1/abc.png',
  'a bare googleusercontent.com host': 'https://googleusercontent.com/a.png',
  'a googleusercontent host that is not a photo host (lh7)': 'https://lh7.googleusercontent.com/a.png',
  'a googleusercontent host that is not a photo host (lh0)': 'https://lh0.googleusercontent.com/a.png',
  'a googleusercontent host with no digit': 'https://lh.googleusercontent.com/a.png',
  'a two-digit lh host': 'https://lh33.googleusercontent.com/a.png',
  'a www googleusercontent host': 'https://www.googleusercontent.com/a.png',
  'a document-export googleusercontent host': 'https://doc-0k-docs.googleusercontent.com/docs/a',
  'a nested subdomain of a photo host': 'https://evil.lh3.googleusercontent.com/a.png',
  'a port on a Google photo host': 'https://lh3.googleusercontent.com:8443/a.png',
  'credentials on a Google photo host': 'https://user:pw@lh3.googleusercontent.com/a.png',
  'an upper-case scheme (shared store)': host(STORE).replace('https', 'HTTPS') + 'a.webp',
  'an upper-case scheme (Google)': 'HTTPS://lh3.googleusercontent.com/a.png',
  'a mixed-case scheme': 'Https://lh3.googleusercontent.com/a.png',
  'a googleusercontent lookalike': 'https://googleusercontent.com.evil.test/a.png',
  'a googleusercontent host as a path': 'https://evil.test/lh3.googleusercontent.com/a.png',
  'whitespace in the URL': blob('a b.webp'),
  'a newline after a valid URL': blob('a.webp\n'),
  'a data URL': 'data:image/png;base64,AAAA',
  'a javascript URL': 'javascript:alert(1)',
  'a URL over 2048 characters': blob('a'.repeat(2100)),
}
await as('authenticated', BOB, async () => { await setAvatar(BOB, null) })
for (const [label, value] of Object.entries(refused)) {
  await as('authenticated', BOB, async () => {
    let code = null
    try { await setAvatar(BOB, value) } catch (e) { code = /profiles_avatar_url_trusted/.test(e.message) ? 'check' : e.message }
    ok(`rejects ${label}`, code === 'check', String(code))
  })
}
ok('a rejected update changed nothing', (await q(`select avatar_url from public.profiles where id = '${BOB}'`))[0].avatar_url === null)
await as('service_role', null, async () => {
  await expectError('the CHECK applies to the service role too',
    `update public.profiles set avatar_url = 'https://tracker.example.test/pixel.png' where id = '${BOB}'`, /profiles_avatar_url_trusted/)
})
await as('authenticated', BOB, async () => {
  await expectError('an insert of an arbitrary avatar is refused (no insert grant or policy)',
    `insert into public.profiles (id, display_name, avatar_url) values ('00000000-0000-0000-0000-0000000000b1', 'x', 'https://tracker.example.test/p.png')`, /permission denied|row-level security|violates/)
})

console.log('A provider photo is never copied to a profile at sign-up')
const DISCORD = '00000000-0000-0000-0000-0000000000d1'
const discordPhoto = 'https://cdn.discordapp.com/avatars/123456789/abcdef.png'
await adminMode('open', (await q('select revision from private.registration_policy'))[0].revision)
await as('supabase_auth_admin', null, async () => {
  await db.query(`insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'discord.member@example.com',
    '{"provider":"discord","providers":["discord"]}'::jsonb, $2::jsonb)`,
  [DISCORD, JSON.stringify({ email_verified: true, full_name: 'Discord Member', name: 'discordmember', avatar_url: discordPhoto, picture: discordPhoto })])
})
const discordProfile = (await q(`select display_name, avatar_url from public.profiles where id = '${DISCORD}'`))[0]
ok('a Discord sign-up carrying a Discord photo creates the profile without an avatar', discordProfile?.display_name === 'Discord Member' && discordProfile?.avatar_url === null)
await as('authenticated', DISCORD, async () => {
  await expectError('a Discord photo URL cannot be written directly either', `update public.profiles set avatar_url = '${discordPhoto}' where id = '${DISCORD}'`, /profiles_avatar_url_trusted/)
})

// --- 5. Ticket management (Phase 4A: MIG-021, MIG-022) -----------------------------
console.log('Ticket management (Phase 4A)')
const T1 = '10000000-0000-0000-0000-0000000000f1' // upcoming show used by the ticket checks
const T2 = '10000000-0000-0000-0000-0000000000f2' // a show that is deleted and one that carries a provider
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local) values
  ('${T1}', 'Ticket Show', now() + interval '40 days', 'Venue T', '20:00'),
  ('${T2}', 'Doomed Show', now() + interval '41 days', 'Venue U', '20:00')`)
const fails = async (name, sql, params, re) => {
  try { await db.query(sql, params); ok(name, false, '(no error)') }
  catch (e) { ok(name, re ? re.test(e.message) || re.test(e.code ?? '') : true, e.message) }
}
const save = (show, status, provider = null, access = null) =>
  q('select public.save_my_ticket($1, $2, $3, $4)', [show, status, provider, access])
const tcount = async (table, where = 'true') => (await q(`select count(*)::int c from public.${table} where ${where}`))[0].c

// -- Show provider (MIG-021)
ok('existing shows have no provider and keep their ticket URL column untouched',
  (await q('select count(*)::int c from public.shows where ticket_provider is not null'))[0].c === 0)
for (const [label, value, good] of [['null', null, true], ['a registry-shaped key', 'ticketmaster', true], ['a key with a digit and underscore', 'see_tickets2', true],
  ['upper case', 'Ticketmaster', false], ['a hyphen', 'ticket-master', false], ['an empty string', '', false], ['a leading digit', '1axs', false], ['over 32 characters', 'a'.repeat(33), false], ['a space', 'ticket master', false]]) {
  await as('authenticated', ALEX, async () => {
    let refused = null
    try { await db.query('update public.shows set ticket_provider = $1 where id = $2', [value, T1]) } catch (e) { refused = /shows_ticket_provider_format/.test(e.message) }
    ok(`provider key shape: ${label} is ${good ? 'accepted' : 'refused'}`, good ? refused === null : refused === true, String(refused))
  })
}
await as('authenticated', ALEX, async () => {
  await db.query('update public.shows set ticket_provider = $1 where id = $2', ['ticketmaster', T1])
  ok('a member can set the provider with no purchase URL, and read it back', (await q('select ticket_provider, ticket_url from public.shows where id = $1', [T1]))[0].ticket_provider === 'ticketmaster')
  await db.query('update public.shows set ticket_provider = null where id = $1', [T1])
  ok('a member can clear the provider', (await q('select ticket_provider from public.shows where id = $1', [T1]))[0].ticket_provider === null)
  await db.query('update public.shows set ticket_url = $1 where id = $2', ['https://example.test/tickets', T1])
  ok('a purchase URL works with no provider', (await q('select ticket_provider, ticket_url from public.shows where id = $1', [T1]))[0].ticket_url === 'https://example.test/tickets')
  await db.query('update public.shows set ticket_url = null where id = $1', [T1])
})
await as('authenticated', ALEX, async () => {
  ok('the provider is part of a member insert (Add Show) and the show appears with it', (await db.query(`insert into public.shows (title, date_time, venue, time_local, ticket_provider) values ('With provider', now() + interval '5 days', 'V', '20:00', 'dice') returning ticket_provider`)).rows[0].ticket_provider === 'dice')
})
await db.exec(`delete from public.shows where title = 'With provider'`)
await as('anon', null, async () => { await expectError('anon cannot write the provider', `update public.shows set ticket_provider = 'axs'`, /permission denied/) })

// -- Privileges and catalog (MIG-022)
ok('both ticket tables have RLS on', (await q(`select count(*)::int c from pg_class where oid in ('public.show_ticket_status'::regclass, 'public.show_ticket_private'::regclass) and relrowsecurity`))[0].c === 2)
const grants = async (table) => JSON.stringify(await q(`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = $1 and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role') order by 1, 2`, [table]))
ok('status: members select and delete at table level; nobody else holds anything', await grants('show_ticket_status') === JSON.stringify([{ grantee: 'authenticated', privilege_type: 'DELETE' }, { grantee: 'authenticated', privilege_type: 'SELECT' }]))
ok('private: members select at table level and nothing else (no delete, so a member cannot reopen the question)', await grants('show_ticket_private') === JSON.stringify([{ grantee: 'authenticated', privilege_type: 'SELECT' }]))
ok('column grants are the minimum: status insert (3) and update (1); private insert (5) and update (4: question state, provider, access method, timestamp)',
  JSON.stringify(await q(`select table_name, privilege_type, count(*)::int n from information_schema.column_privileges where table_schema = 'public' and table_name in ('show_ticket_status','show_ticket_private') and grantee = 'authenticated' and privilege_type in ('INSERT','UPDATE') group by 1, 2 order by 1, 2`)) ===
  JSON.stringify([{ table_name: 'show_ticket_private', privilege_type: 'INSERT', n: 5 }, { table_name: 'show_ticket_private', privilege_type: 'UPDATE', n: 4 },
    { table_name: 'show_ticket_status', privilege_type: 'INSERT', n: 3 }, { table_name: 'show_ticket_status', privilege_type: 'UPDATE', n: 1 }]))
ok('the exact community-visible columns: members may select show_id, user_id and status of the shared table, and nothing else',
  JSON.stringify(await q(`select column_name, privilege_type from information_schema.column_privileges where table_schema = 'public' and table_name = 'show_ticket_status' and grantee = 'authenticated' and privilege_type = 'SELECT' order by column_name`)) ===
  JSON.stringify([{ column_name: 'show_id', privilege_type: 'SELECT' }, { column_name: 'status', privilege_type: 'SELECT' }, { column_name: 'user_id', privilege_type: 'SELECT' }]))
ok('save_my_ticket is SECURITY INVOKER with an empty search_path, executable by members only',
  JSON.stringify(await q(`select prosecdef, proconfig from pg_proc where oid = 'public.save_my_ticket(uuid,text,text,text)'::regprocedure`)) === JSON.stringify([{ prosecdef: false, proconfig: ['search_path=""'] }]) &&
  (await q(`select has_function_privilege('authenticated','public.save_my_ticket(uuid,text,text,text)','execute') m, has_function_privilege('anon','public.save_my_ticket(uuid,text,text,text)','execute') a,
    has_function_privilege('service_role','public.save_my_ticket(uuid,text,text,text)','execute') s, has_function_privilege('public','public.save_my_ticket(uuid,text,text,text)','execute') p`))
    .every((r) => r.m === true && r.a === false && r.s === false && r.p === false))
ok('neither ticket table references rsvps or show_costs (independence by construction)',
  (await q(`select count(*)::int c from pg_constraint where contype = 'f' and conrelid in ('public.show_ticket_status'::regclass, 'public.show_ticket_private'::regclass) and confrelid in ('public.rsvps'::regclass, 'public.show_costs'::regclass)`))[0].c === 0)
ok('the shared table holds only the approved columns', JSON.stringify(await q(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'show_ticket_status' order by ordinal_position`)) ===
  JSON.stringify([{ column_name: 'show_id' }, { column_name: 'user_id' }, { column_name: 'status' }]))
ok('no view exposes ticket tables', (await q(`select count(*)::int c from pg_views where schemaname = 'public' and definition ilike '%show_ticket%'`))[0].c === 0)
ok('the legacy claim function never touches ticket tables', !(await q(`select pg_get_functiondef('private.apply_legacy_claims(uuid)'::regprocedure) d`))[0].d.includes('show_ticket'))

// -- Anonymous, non-member and service-role denial
await as('anon', null, async () => {
  await expectError('anon cannot read ticket status', 'select * from public.show_ticket_status', /permission denied/)
  await expectError('anon cannot read private ticket details', 'select * from public.show_ticket_private', /permission denied/)
  await expectError('anon cannot call save_my_ticket', `select public.save_my_ticket('${T1}', 'secured', null, null)`, /permission denied/)
})
await as('service_role', null, async () => {
  await expectError('the service role holds no ticket privilege (no bypass for ordinary operations)', 'select * from public.show_ticket_status', /permission denied/)
  await expectError('the service role cannot read private details either', 'select * from public.show_ticket_private', /permission denied/)
})
await as('authenticated', MAL, async () => {
  ok('a non-member (account without a profile) reads no ticket status', (await tcount('show_ticket_status')) === 0)
  await fails('a non-member cannot save a ticket (row-level security)', 'select public.save_my_ticket($1, $2, null, null)', [T1, 'secured'], /row-level security|42501/)
})

// -- Owner writes; atomic save; private details
await as('authenticated', ALEX, async () => {
  await save(T1, 'secured', 'axs')
  ok('Alex saves Secured with a private provider: one shared row and one private row (question answered)',
    JSON.stringify(await q('select status from public.show_ticket_status where user_id = auth.uid()')) === '[{"status":"secured"}]' &&
    JSON.stringify(await q('select question_state, provider_override, access_method from public.show_ticket_private where user_id = auth.uid()')) === '[{"question_state":"answered","provider_override":"axs","access_method":null}]')
  await save(T1, 'secured', 'axs')
  ok('saving again creates no duplicate row', (await tcount('show_ticket_status')) === 1 && (await tcount('show_ticket_private')) === 1)
  await fails('a duplicate status row is refused by the key', `insert into public.show_ticket_status (show_id, user_id, status) values ($1, auth.uid(), 'not_yet')`, [T1], /duplicate key|23505/)
  await fails('an invalid status is refused', `insert into public.show_ticket_status (show_id, user_id, status) values ($1, auth.uid(), 'bought')`, [T2], /show_ticket_status_status_check|check constraint/)
  await fails('an invalid access method is refused', 'select public.save_my_ticket($1, $2, null, $3)', [T2, 'secured', 'carrier_pigeon'], /show_ticket_private_access_check|check constraint/)
  await fails('a provider and an access method together are refused', 'select public.save_my_ticket($1, $2, $3, $4)', [T2, 'secured', 'axs', 'email'], /show_ticket_private_one_source|check constraint/)
  await fails('a malformed provider key is refused', 'select public.save_my_ticket($1, $2, $3, null)', [T2, 'secured', 'Not A Key'], /show_ticket_private_provider_format|check constraint/)
})
ok('partial failure is safe: a refused save leaves neither a status nor a private row behind (one transaction)',
  (await tcount('show_ticket_private', `show_id = '${T2}'`)) === 0 && (await tcount('show_ticket_status', `show_id = '${T2}'`)) === 0)
await as('authenticated', ALEX, async () => {
  await fails('a save for a show that does not exist is refused and writes nothing', 'select public.save_my_ticket($1, $2, null, null)', ['10000000-0000-0000-0000-0000000000ee', 'secured'], /foreign key|23503/)
  await fails('a status row cannot be written for another member (ownership comes from the session)', `insert into public.show_ticket_status (show_id, user_id, status) values ($1, $2, 'secured')`, [T2, BOB], /row-level security|42501/)
  await fails('a private row cannot be written for another member', `insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, $2, 'dismissed')`, [T2, BOB], /row-level security|42501/)
})
ok('nothing was written for the refused attempts', (await tcount('show_ticket_status', `show_id = '${T2}'`)) === 0 && (await tcount('show_ticket_private', `show_id = '${T2}'`)) === 0)

// -- Community status is readable; private details and other members' rows are not writable or readable
await as('authenticated', BOB, async () => {
  const seen = await q(`select user_id, status from public.show_ticket_status where show_id = $1`, [T1])
  ok('Bob reads Alex\'s status through the shared relation', seen.length === 1 && seen[0].user_id === ALEX && seen[0].status === 'secured')
  ok('Bob reads none of Alex\'s private details (provider override, access method, question state)', (await tcount('show_ticket_private')) === 0 &&
    (await tcount('show_ticket_private', `user_id = '${ALEX}'`)) === 0)
  ok('Bob cannot see a private column by naming it', (await q(`select provider_override from public.show_ticket_private where provider_override is not null`)).length === 0)
  ok('Bob reads exactly show_id, user_id and status from the shared relation', JSON.stringify(Object.keys((await q('select * from public.show_ticket_status where show_id = $1', [T1]))[0])) === '["show_id","user_id","status"]')
  await expectError('the shared relation carries no timestamp, so nobody can read when a member changed their status', 'select updated_at from public.show_ticket_status', /column .*updated_at.* does not exist/)
  await expectError('a timestamp cannot be written into the shared relation', `insert into public.show_ticket_status (show_id, user_id, status, updated_at) values ('${T2}', auth.uid(), 'secured', now())`, /column .*updated_at.* does not exist/)
  ok('no private timestamp of Alex is visible to Bob (owner-only rows, created_at and updated_at included)', (await q(`select created_at, updated_at from public.show_ticket_private where user_id = '${ALEX}'`)).length === 0)
  ok('Bob\'s query for the private relation returns only his own rows with their timestamps', (await q('select created_at, updated_at, user_id from public.show_ticket_private')).every((r) => r.user_id === BOB && r.created_at && r.updated_at))
})
await as('authenticated', BOB, async () => {
  ok('Bob cannot update Alex\'s status (0 rows)', (await db.query(`update public.show_ticket_status set status = 'not_yet' where user_id = $1`, [ALEX])).affectedRows === 0)
  ok('Bob cannot delete Alex\'s status (0 rows)', (await db.query(`delete from public.show_ticket_status where user_id = $1`, [ALEX])).affectedRows === 0)
  ok('Bob cannot update Alex\'s private details (0 rows)', (await db.query(`update public.show_ticket_private set provider_override = null where user_id = $1`, [ALEX])).affectedRows === 0)
  await save(T1, 'not_yet', null, 'email')
  ok('Bob saves his own record; Alex\'s record is unchanged', (await tcount('show_ticket_status', `user_id = '${BOB}' and status = 'not_yet'`)) === 1)
})
await as('authenticated', ALEX, async () => {
  ok('Alex\'s own record is intact and Bob\'s private details are invisible to Alex', JSON.stringify(await q('select status from public.show_ticket_status where user_id = $1', [ALEX])) === '[{"status":"secured"}]' &&
    (await tcount('show_ticket_private', `user_id = '${BOB}'`)) === 0 && (await tcount('show_ticket_private')) === 1)
})
await as('authenticated', ADMIN, async () => {
  ok('an administrator has no automatic access to personal ticket details', (await tcount('show_ticket_private')) === 0)
  ok('an administrator cannot change another member\'s status', (await db.query(`update public.show_ticket_status set status = 'not_yet' where user_id = $1`, [ALEX])).affectedRows === 0)
})
ok('the stored values are exactly what each member saved', JSON.stringify(await q(`select user_id = '${ALEX}' as alex, status from public.show_ticket_status where show_id = '${T1}' order by 1 desc`)) === '[{"alex":true,"status":"secured"},{"alex":false,"status":"not_yet"}]')

// -- Clearing, dismissal and the persistent question state
await as('authenticated', ALEX, async () => {
  await save(T1, null)
  ok('clearing the status deletes only the shared row; the private row, and the answered question, stay',
    (await tcount('show_ticket_status', `user_id = '${ALEX}'`)) === 0 && JSON.stringify(await q('select question_state, provider_override from public.show_ticket_private')) === '[{"question_state":"answered","provider_override":null}]')
  await save(T1, 'not_yet', null, 'physical')
  ok('Alex can switch from a provider to a non-provider access method', JSON.stringify(await q('select provider_override, access_method from public.show_ticket_private')) === '[{"provider_override":null,"access_method":"physical"}]')
  await save(T1, 'secured')
  ok('returning to the inherited provider clears both private choices', JSON.stringify(await q('select provider_override, access_method from public.show_ticket_private')) === '[{"provider_override":null,"access_method":null}]')
  await fails('the owner cannot delete the private row, so the question cannot be reopened', 'delete from public.show_ticket_private', [], /permission denied/)
})
await as('authenticated', BOB, async () => { await db.query('select public.save_my_ticket($1, null, null, null)', [T1]) })
const dismissed = '10000000-0000-0000-0000-0000000000f3'
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local) values ('${dismissed}', 'Dismiss Show', now() + interval '42 days', 'V', '20:00')`)
await as('authenticated', ALEX, async () => {
  await db.query(`insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, auth.uid(), 'dismissed') on conflict (show_id, user_id) do nothing`, [dismissed])
  ok('dismissing records the state and creates no ticket status', (await tcount('show_ticket_status', `show_id = '${dismissed}'`)) === 0 && (await tcount('show_ticket_private', `show_id = '${dismissed}' and question_state = 'dismissed'`)) === 1)
  await db.query(`insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, auth.uid(), 'dismissed') on conflict (show_id, user_id) do nothing`, [dismissed])
  ok('dismissing twice is harmless', (await tcount('show_ticket_private', `show_id = '${dismissed}'`)) === 1)
  await save(dismissed, 'secured')
  ok('a later manual save never changes a dismissed question to answered, and the status is stored',
    (await tcount('show_ticket_private', `show_id = '${dismissed}' and question_state = 'dismissed'`)) === 1 && (await tcount('show_ticket_status', `show_id = '${dismissed}' and status = 'secured'`)) === 1)
  // MIG-025: the question state is a granted column (the invoker functions and a reopened dismissal write it), limited to the caller's own row and to the allowed values.
  await fails('the question state accepts only the three defined values', `update public.show_ticket_private set question_state = 'bogus' where show_id = $1`, [dismissed], /check constraint|question_check/)
  await fails('a member cannot rewrite ownership', `update public.show_ticket_private set user_id = $1 where show_id = $2`, [BOB, dismissed], /permission denied/)
})

// -- Independence from RSVPs, expenses and attendance
await db.exec(`insert into public.rsvps (show_id, user_id, status) values ('${T1}', '${ALEX}', 'going')`)
const ticketSnapshot = async () => JSON.stringify([await q(`select * from public.show_ticket_status where show_id = '${T1}' order by user_id`), await q(`select * from public.show_ticket_private where show_id = '${T1}' order by user_id`)])
const before = await as('authenticated', ALEX, ticketSnapshot)
await as('authenticated', ALEX, async () => {
  await db.query(`select public.set_my_rsvp($1, 'maybe')`, [T1])
  await db.query(`delete from public.rsvps where show_id = $1 and user_id = auth.uid()`, [T1])
  ok('changing and then removing an RSVP leaves status, details and question state exactly as they were', await ticketSnapshot() === before)
  await db.query(`select public.set_my_rsvp($1, 'going')`, [T1])
  ok('restoring the RSVP brings back the same ticket record, with the question still resolved', await ticketSnapshot() === before)
  const costs = await tcount('show_costs')
  await db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'ticket', 7000)`, [T1])
  await save(T1, null)
  ok('changing ticket status never creates, changes or deletes an expense', (await tcount('show_costs')) === costs + 1)
  await db.query(`delete from public.show_costs where show_id = $1 and user_id = auth.uid()`, [T1])
  await save(T1, 'secured')
  ok('deleting an expense never touches ticket status (a secured ticket may have no expense)', (await tcount('show_ticket_status', `user_id = '${ALEX}' and show_id = '${T1}'`)) === 1 && (await tcount('show_costs', `show_id = '${T1}'`)) === 0)
  ok('ticket status does not alter attendance or the RSVP', (await tcount('rsvps', `show_id = '${T1}' and user_id = '${ALEX}' and status = 'going'`)) === 1)
})
ok('B-22 stays in force: another member still reads none of Alex\'s earned badges', await as('authenticated', BOB, async () => (await tcount('user_badges', `user_id = '${ALEX}'`)) === 0))

// -- Not Going resets the shared ticket status (DEC-126, MIG-023): one atomic function, owner only
console.log('Not Going ticket reset (MIG-023)')
const NG = '10000000-0000-0000-0000-0000000000f4'
const NG2 = '10000000-0000-0000-0000-0000000000f5'
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local) values
  ('${NG}', 'Not Going Show', now() + interval '50 days', 'V', '20:00'), ('${NG2}', 'Never Asked Show', now() + interval '51 days', 'V', '20:00')`)
const rsvp = (show, status) => q('select * from public.set_my_rsvp($1, $2)', [show, status])
const myStatus = async (show) => JSON.stringify(await q('select status from public.show_ticket_status where show_id = $1 and user_id = auth.uid()', [show]))
const myPrivate = async (show) => JSON.stringify(await q('select question_state, provider_override, access_method from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [show]))
const myRsvp = async (show) => JSON.stringify(await q('select status from public.rsvps where show_id = $1 and user_id = auth.uid()', [show]))
ok('set_my_rsvp is SECURITY DEFINER (MIG-062) with an empty search_path, executable by signed-in users only',
  JSON.stringify(await q(`select prosecdef, proconfig from pg_proc where oid = 'public.set_my_rsvp(uuid,text)'::regprocedure`)) === JSON.stringify([{ prosecdef: true, proconfig: ['search_path=""'] }]) &&
  (await q(`select has_function_privilege('authenticated','public.set_my_rsvp(uuid,text)','execute') m, has_function_privilege('anon','public.set_my_rsvp(uuid,text)','execute') a,
    has_function_privilege('service_role','public.set_my_rsvp(uuid,text)','execute') s, has_function_privilege('public','public.set_my_rsvp(uuid,text)','execute') p`))
    .every((r) => r.m === true && r.a === false && r.s === false && r.p === false))
await as('anon', null, async () => { await expectError('anon cannot call set_my_rsvp', `select public.set_my_rsvp('${NG}', 'not_going')`, /permission denied/) })
await as('service_role', null, async () => { await expectError('the service role cannot call set_my_rsvp', `select public.set_my_rsvp('${NG}', 'not_going')`, /permission denied/) })
await as('authenticated', MAL, async () => {
  await fails('a non-member cannot RSVP through the function: the show is not readable to them, so it is refused as not found', 'select public.set_my_rsvp($1, $2)', [NG, 'going'], /Show not found|P0002/)
  await fails('a non-member cannot RSVP to Not Going either', 'select public.set_my_rsvp($1, $2)', [NG, 'not_going'], /Show not found|P0002/)
})
await as('authenticated', BOB, async () => { await save(NG, 'not_yet', null, 'email'); await db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'ticket', 2500)`, [NG]) })
await as('authenticated', ALEX, async () => {
  await save(NG, 'secured', 'axs')
  await db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'ticket', 9000)`, [NG])
  const first = await rsvp(NG, 'going')
  ok('Going stores the RSVP for the session member and keeps the ticket status', first.length === 1 && first[0].user_id === ALEX && first[0].status === 'going' && await myStatus(NG) === '[{"status":"secured"}]')
  await rsvp(NG, 'maybe')
  ok('Going to Maybe preserves the ticket status and the RSVP is updated in place', await myStatus(NG) === '[{"status":"secured"}]' && await myRsvp(NG) === '[{"status":"maybe"}]' && (await tcount('rsvps', `show_id = '${NG}' and user_id = '${ALEX}'`)) === 1)
  const snapshot = await myPrivate(NG)
  const costsBefore = JSON.stringify(await q(`select id, amount_minor, category from public.show_costs where show_id = '${NG}' and user_id = '${ALEX}' order by id`))
  await rsvp(NG, 'not_going')
  ok('Maybe to Not Going resets the ticket status to Unspecified (the shared row is gone)', await myStatus(NG) === '[]' && await myRsvp(NG) === '[{"status":"not_going"}]')
  ok('Not Going keeps the private provider override and reopens the question (DEC-129)', snapshot === '[{"question_state":"answered","provider_override":"axs","access_method":null}]' && await myPrivate(NG) === '[{"question_state":"reopened","provider_override":"axs","access_method":null}]')
  ok('Not Going leaves every expense unchanged', JSON.stringify(await q(`select id, amount_minor, category from public.show_costs where show_id = '${NG}' and user_id = '${ALEX}' order by id`)) === costsBefore)
  ok('the community no longer shows a ticket indicator for Alex on this show', (await tcount('show_ticket_status', `show_id = '${NG}' and user_id = '${ALEX}'`)) === 0)
  await rsvp(NG, 'going')
  ok('Not Going to Going does not restore the previous status; the question stays reopened so it is asked again, with the private provider kept', await myStatus(NG) === '[]' && await myPrivate(NG) === '[{"question_state":"reopened","provider_override":"axs","access_method":null}]')
  await save(NG, 'not_yet', null, 'guest_list')
  await rsvp(NG, 'not_going')
  ok('Going with a manually set status (which resolves the reopened question), then Not Going, resets both again and keeps the private access method', await myStatus(NG) === '[]' && await myPrivate(NG) === '[{"question_state":"reopened","provider_override":null,"access_method":"guest_list"}]')
  await rsvp(NG, 'going')
  await save(NG, 'secured', null, 'guest_list')
  await db.query(`delete from public.rsvps where show_id = $1 and user_id = auth.uid()`, [NG])
  ok('clearing an RSVP (a delete, not a Not Going) preserves the ticket status and the resolved question', await myStatus(NG) === '[{"status":"secured"}]' && await myRsvp(NG) === '[]' && (await myPrivate(NG)).includes('"answered"'))
  await rsvp(NG, 'not_going')
  ok('No RSVP to Not Going resets the ticket status and reopens the question', await myStatus(NG) === '[]' && await myRsvp(NG) === '[{"status":"not_going"}]' && (await myPrivate(NG)).includes('"reopened"'))
  await rsvp(NG, 'not_going')
  ok('an unspecified status followed by Not Going is a harmless no-op for the ticket record', await myStatus(NG) === '[]' && (await tcount('rsvps', `show_id = '${NG}' and user_id = '${ALEX}'`)) === 1)
  await fails('an invalid RSVP status is refused', 'select public.set_my_rsvp($1, $2)', [NG, 'bogus'], /Invalid RSVP status|22023/)
  await fails('a NULL RSVP status is refused (the table check alone would accept it)', 'select public.set_my_rsvp($1, null)', [NG], /Invalid RSVP status|22023/)
  await fails('an RSVP for a show that does not exist is refused as not found', 'select public.set_my_rsvp($1, $2)', ['10000000-0000-0000-0000-0000000000ee', 'not_going'], /Show not found|P0002/)
  await fails('a NULL show is refused as not found', 'select public.set_my_rsvp(null, $1)', ['going'], /Show not found|P0002/)
  // A never-asked member: Not Going creates no private row, so the first Going still gets the one-time question.
  await rsvp(NG2, 'not_going')
  ok('Not Going for a never-asked member creates no ticket rows, so the first-Going question is unaffected', (await tcount('show_ticket_private', `show_id = '${NG2}'`)) === 0 && (await tcount('show_ticket_status', `show_id = '${NG2}'`)) === 0)
})
await as('authenticated', BOB, async () => {
  ok('another member\'s status, private details, expenses and RSVPs were untouched by all of Alex\'s calls',
    await myStatus(NG) === '[{"status":"not_yet"}]' && await myPrivate(NG) === '[{"question_state":"answered","provider_override":null,"access_method":"email"}]' &&
    (await tcount('show_costs', `show_id = '${NG}' and user_id = '${BOB}'`)) === 1 && (await tcount('rsvps', `show_id = '${NG}' and user_id = '${BOB}'`)) === 0)
  const spoof = await rsvp(NG, 'going')
  ok('the RSVP is always the caller\'s own: no parameter can name another member', spoof[0].user_id === BOB && (await tcount('rsvps', `show_id = '${NG}' and user_id = '${ALEX}' and status = 'not_going'`)) === 1)
  await rsvp(NG, 'not_going')
  ok('Bob\'s own Not Going resets only Bob\'s status', await myStatus(NG) === '[]' && (await tcount('show_ticket_status', `show_id = '${NG}'`)) === 0)
})
// Atomicity: if the reset cannot run, the RSVP write is rolled back with it (no Not Going RSVP with a stale indicator).
await as('authenticated', ALEX, async () => {
  await save(NG, 'secured', null, 'guest_list')
  await rsvp(NG, 'going')
})
// The function runs as its owner, so a failure is injected with a temporary trigger rather than a revoked grant.
await db.exec(`create function public.injected_failure() returns trigger language plpgsql as $$ begin raise exception 'injected failure'; end $$`)
let atomicRefused = false
await db.exec('create trigger injected_failure before delete on public.show_ticket_status for each row execute function public.injected_failure()')
try { await as('authenticated', ALEX, async () => { await db.query('select public.set_my_rsvp($1, $2)', [NG, 'not_going']) }) } catch (e) { atomicRefused = /injected failure/.test(e.message) }
finally { await db.exec('drop trigger injected_failure on public.show_ticket_status') }
ok('a failed reset aborts the whole call: the function reports the error', atomicRefused)
await as('authenticated', ALEX, async () => {
  ok('after the failed call the RSVP is still Going and the ticket status is still secured (nothing partial persisted)', await myRsvp(NG) === '[{"status":"going"}]' && await myStatus(NG) === '[{"status":"secured"}]')
})
await as('authenticated', ADMIN, async () => {
  const adminBefore = await tcount('show_ticket_status')
  await rsvp(NG, 'not_going')
  ok('an administrator\'s Not Going is just their own: no other member\'s status changes', (await tcount('show_ticket_status')) === adminBefore)
})

// -- The one-time question reopens on Not Going (MIG-025, DEC-129): private details survive, atomically, ownership intact
console.log('Question reopens on Not Going (MIG-025)')
const Q1 = '10000000-0000-0000-0000-0000000000fa'
const Q2 = '10000000-0000-0000-0000-0000000000fb'
const Q3 = '10000000-0000-0000-0000-0000000000fc'
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local) values
  ('${Q1}', 'Question One', now() + interval '60 days', 'V', '20:00'), ('${Q2}', 'Question Two', now() + interval '61 days', 'V', '20:00'),
  ('${Q3}', 'Question Three', now() + interval '62 days', 'V', '20:00')`)
const qstate = async (show) => (await q('select question_state from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [show]))[0]?.question_state ?? null
const dismiss = (show) => db.query(`insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, auth.uid(), 'dismissed') on conflict (show_id, user_id) do nothing`, [show])
const costRows = (show) => q('select id, amount_minor, category from public.show_costs where show_id = $1 and user_id = auth.uid() order by id', [show]).then(JSON.stringify)
await as('authenticated', ALEX, async () => {
  // Going, Yes, Not Going, Going: the question is unresolved again; the provider and expense survive.
  await db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'ticket', 6100)`, [Q1])
  const costs = await costRows(Q1)
  await rsvp(Q1, 'going'); await save(Q1, 'secured', 'dice')
  ok('Going then Yes: secured and the question is answered', await myStatus(Q1) === '[{"status":"secured"}]' && await qstate(Q1) === 'answered')
  await rsvp(Q1, 'maybe')
  ok('Going to Maybe preserves the status and the resolved question', await myStatus(Q1) === '[{"status":"secured"}]' && await qstate(Q1) === 'answered')
  await rsvp(Q1, 'going')
  ok('Maybe back to Going keeps the status and the resolved question (no question is due)', await myStatus(Q1) === '[{"status":"secured"}]' && await qstate(Q1) === 'answered')
  const updatedBefore = (await q('select updated_at from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [Q1]))[0].updated_at
  await rsvp(Q1, 'not_going')
  ok('Going to Not Going resets the status and reopens the question, keeping the private provider', await myStatus(Q1) === '[]' && await myPrivate(Q1) === '[{"question_state":"reopened","provider_override":"dice","access_method":null}]')
  ok('the reset advances only the private timestamp, and expenses are unchanged', (await q('select updated_at > $2::timestamptz as moved, created_at < updated_at as aged from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [Q1, updatedBefore]))[0].moved === true && await costRows(Q1) === costs)
  const reopenedStamp = (await q('select updated_at from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [Q1]))[0].updated_at
  await rsvp(Q1, 'not_going')
  ok('a repeated Not Going on a reopened question changes nothing (no timestamp churn)', (await q('select updated_at = $2::timestamptz as same from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [Q1, reopenedStamp]))[0].same === true)
  await rsvp(Q1, 'going')
  ok('Not Going back to Going: still no status and the question is still reopened (the application asks it)', await myStatus(Q1) === '[]' && await qstate(Q1) === 'reopened')
  await save(Q1, 'secured', 'dice')
  ok('answering Yes again restores the secured status, resolves the question as answered and keeps the same provider', await myStatus(Q1) === '[{"status":"secured"}]' && await myPrivate(Q1) === '[{"question_state":"answered","provider_override":"dice","access_method":null}]')
  await db.query(`delete from public.rsvps where show_id = $1 and user_id = auth.uid()`, [Q1])
  await rsvp(Q1, 'going')
  ok('clearing the RSVP and choosing Going again keeps the status and the answered question', await myStatus(Q1) === '[{"status":"secured"}]' && await qstate(Q1) === 'answered')

  // Not yet, then Not Going: the status is gone, the question reopens, the access method is kept; Not yet answer again.
  await rsvp(Q2, 'going'); await save(Q2, 'not_yet', null, 'email')
  await rsvp(Q2, 'not_going')
  ok('Not yet then Not Going reopens the question and keeps the access method', await myStatus(Q2) === '[]' && await myPrivate(Q2) === '[{"question_state":"reopened","provider_override":null,"access_method":"email"}]')
  await rsvp(Q2, 'going'); await save(Q2, 'not_yet', null, 'email')
  ok('answering Not yet again records the status and resolves the question, keeping the access method', await myStatus(Q2) === '[{"status":"not_yet"}]' && await myPrivate(Q2) === '[{"question_state":"answered","provider_override":null,"access_method":"email"}]')

  // Dismiss, then Not Going: a dismissed question also reopens; dismissing again resolves it without creating a status.
  await rsvp(Q3, 'going'); await dismiss(Q3)
  ok('a dismissed question stays dismissed through Maybe', (await rsvp(Q3, 'maybe'), await qstate(Q3)) === 'dismissed')
  await rsvp(Q3, 'not_going')
  ok('Dismiss then Not Going reopens the question', await qstate(Q3) === 'reopened' && await myStatus(Q3) === '[]')
  await db.query(`update public.show_ticket_private set question_state = 'dismissed', updated_at = now() where show_id = $1 and user_id = auth.uid() and question_state = 'reopened'`, [Q3])
  ok('dismissing the reopened question moves it to dismissed without creating a status', await qstate(Q3) === 'dismissed' && await myStatus(Q3) === '[]')
  await rsvp(Q3, 'not_going')
  ok('and a later Not Going reopens a dismissed question again', await qstate(Q3) === 'reopened')
  await save(Q3, null, null, null)
  ok('a manual edit resolves a reopened question (as answered) without inventing a status', await qstate(Q3) === 'answered' && await myStatus(Q3) === '[]')
  ok('a never-asked member has no private row after Not Going, so the first Going still asks', (await rsvp(NG2, 'not_going'), await qstate(NG2)) === null)
})
await as('authenticated', BOB, async () => {
  ok('Bob cannot change or reopen Alex\'s question state (0 rows), and sees none of her rows', (await db.query(`update public.show_ticket_private set question_state = 'reopened' where user_id = $1`, [ALEX])).affectedRows === 0 && (await tcount('show_ticket_private', `user_id = '${ALEX}'`)) === 0)
  await fails('Bob cannot forge a private row for Alex', `insert into public.show_ticket_private (show_id, user_id, question_state) values ('${Q1}', '${ALEX}', 'reopened')`, [], /row-level/)
  await rsvp(Q1, 'going'); await save(Q1, 'secured', 'axs')
})
await as('authenticated', ALEX, async () => {
  await rsvp(Q1, 'not_going')
})
await as('authenticated', BOB, async () => {
  ok('Alex\'s Not Going left Bob\'s status, question state, provider and RSVP exactly as they were', await myStatus(Q1) === '[{"status":"secured"}]' && await myPrivate(Q1) === '[{"question_state":"answered","provider_override":"axs","access_method":null}]' && await myRsvp(Q1) === '[{"status":"going"}]')
})
// Atomicity: if the question reset cannot run, the RSVP and the status delete roll back with it.
await as('authenticated', ALEX, async () => { await rsvp(Q2, 'going'); await save(Q2, 'secured', null, 'email') })
let reopenRefused = false
await db.exec('create trigger injected_failure before update on public.show_ticket_private for each row execute function public.injected_failure()')
try { await as('authenticated', ALEX, async () => { await db.query('select public.set_my_rsvp($1, $2)', [Q2, 'not_going']) }) } catch (e) { reopenRefused = /injected failure/.test(e.message) }
finally { await db.exec('drop trigger injected_failure on public.show_ticket_private; drop function public.injected_failure()') }
await as('authenticated', ALEX, async () => {
  ok('a failed question reset aborts the whole call: the RSVP is still Going, the status row (deleted earlier in the same call) is back, and the question state is unchanged',
    reopenRefused && await myRsvp(Q2) === '[{"status":"going"}]' && await myStatus(Q2) === '[{"status":"secured"}]' && await qstate(Q2) === 'answered')
})
ok('the ticket and RSVP functions still carry a fixed search_path and no execute grant for anon, service_role or PUBLIC after MIG-025 and MIG-062',
  (await q(`select count(*)::int c from pg_proc where pronamespace = 'public'::regnamespace and proname in ('save_my_ticket','set_my_rsvp') and prosecdef = (proname = 'set_my_rsvp') and proconfig = array['search_path=""']`))[0].c === 2 &&
  (await q(`select bool_and(has_function_privilege('authenticated', f, 'execute') and not has_function_privilege('anon', f, 'execute') and not has_function_privilege('service_role', f, 'execute') and not has_function_privilege('public', f, 'execute')) ok
    from unnest(array['public.save_my_ticket(uuid,text,text,text)','public.set_my_rsvp(uuid,text)']) f`))[0].ok === true)

// -- Past-show validation inside the function (MIG-023): same rule as the RSVP API, enforced by the database
console.log('Past-show RSVP validation (MIG-023)')
const PAST = '10000000-0000-0000-0000-0000000000f6'
const SOON = '10000000-0000-0000-0000-0000000000f7'
const JUST_PAST = '10000000-0000-0000-0000-0000000000f8'
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local) values
  ('${PAST}', 'Past Show', now() - interval '3 days', 'V', '20:00'), ('${SOON}', 'Soon Show', now() + interval '2 minutes', 'V', '20:00'),
  ('${JUST_PAST}', 'Just Past Show', now() - interval '2 minutes', 'V', '20:00')`)
const tickets = (show) => q('select (select count(*)::int from public.show_ticket_status where show_id = $1 and user_id = auth.uid()) st, (select count(*)::int from public.show_ticket_private where show_id = $1 and user_id = auth.uid()) pr', [show]).then((r) => JSON.stringify(r))
await as('authenticated', ALEX, async () => {
  await save(PAST, 'secured', 'axs')
  const ticketBefore = await tickets(PAST)
  const privBefore = await myPrivate(PAST)
  const costBefore = (await db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'ticket', 4000) returning id`, [PAST])).rows[0].id
  ok('Going on a past show is accepted (historical attendance) and stores the caller\'s RSVP', (await rsvp(PAST, 'going'))[0].user_id === ALEX && await myRsvp(PAST) === '[{"status":"going"}]')
  ok('historical Going does not touch the ticket status or private details', await myStatus(PAST) === '[{"status":"secured"}]' && await myPrivate(PAST) === privBefore && await tickets(PAST) === ticketBefore)
  await fails('Maybe on a past show is refused', 'select public.set_my_rsvp($1, $2)', [PAST, 'maybe'], /Cannot RSVP to past shows|55000/)
  await fails('Not Going on a past show is refused', 'select public.set_my_rsvp($1, $2)', [PAST, 'not_going'], /Cannot RSVP to past shows|55000/)
  ok('the refused calls left attendance and the ticket status exactly as they were (Not Going never reached the reset)',
    await myRsvp(PAST) === '[{"status":"going"}]' && await myStatus(PAST) === '[{"status":"secured"}]' && await myPrivate(PAST) === privBefore && await tickets(PAST) === ticketBefore)
  ok('the refused calls left the expense alone', (await tcount('show_costs', `id = '${costBefore}'`)) === 1)
  await fails('a past show without a prior RSVP: Not Going creates no RSVP', 'select public.set_my_rsvp($1, $2)', [JUST_PAST, 'not_going'], /Cannot RSVP to past shows|55000/)
  await fails('a past show without a prior RSVP: Maybe creates no RSVP', 'select public.set_my_rsvp($1, $2)', [JUST_PAST, 'maybe'], /Cannot RSVP to past shows|55000/)
  ok('a show that started two minutes ago is past: no RSVP row exists after the refusals', await myRsvp(JUST_PAST) === '[]')
  ok('a show that started two minutes ago still accepts historical Going', (await rsvp(JUST_PAST, 'going')).length === 1 && await myRsvp(JUST_PAST) === '[{"status":"going"}]')
  await fails('an invalid status on a past show is still refused as invalid, with nothing written', 'select public.set_my_rsvp($1, $2)', [PAST, 'bogus'], /Invalid RSVP status|22023/)
  // Upcoming shows keep all three statuses, including the atomic reset, right up to the start instant.
  await save(SOON, 'secured', null, 'email')
  await rsvp(SOON, 'going')
  await rsvp(SOON, 'maybe')
  ok('a show starting in two minutes is upcoming: Going and Maybe are accepted and keep the ticket status', await myRsvp(SOON) === '[{"status":"maybe"}]' && await myStatus(SOON) === '[{"status":"secured"}]')
  await rsvp(SOON, 'not_going')
  ok('upcoming Not Going stores the RSVP and atomically resets the ticket status, keeping private details', await myRsvp(SOON) === '[{"status":"not_going"}]' && await myStatus(SOON) === '[]' &&
    await myPrivate(SOON) === '[{"question_state":"reopened","provider_override":null,"access_method":"email"}]')
})
// The result must not depend on the session time zone: only absolute instants are compared.
const zoneResults = []
for (const zone of ['UTC', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/New_York']) {
  await db.exec(`set time zone '${zone}'`)
  try {
    await as('authenticated', ALEX, async () => {
      const refused = async (show, status) => { try { await db.query('select public.set_my_rsvp($1, $2)', [show, status]); return 'accepted' } catch (e) { return /55000/.test(e.code ?? '') || /past shows/.test(e.message) ? 'past' : e.message } }
      zoneResults.push([zone, await refused(PAST, 'not_going'), await refused(JUST_PAST, 'maybe'), await refused(SOON, 'maybe'), await refused(PAST, 'going')])
    })
  } finally { await db.exec('reset time zone') }
}
ok('past and upcoming are decided identically in every session time zone (UTC, UTC+14, UTC-11, US Eastern)',
  JSON.stringify(zoneResults.map((r) => r.slice(1))) === JSON.stringify(zoneResults.map(() => ['past', 'past', 'accepted', 'accepted'])), JSON.stringify(zoneResults))
await as('authenticated', ALEX, async () => { await rsvp(SOON, 'not_going') })
// Ownership and membership still apply on past shows.
await as('authenticated', BOB, async () => {
  const attendance = await rsvp(PAST, 'going')
  ok('Bob\'s historical Going is his own row; Alex\'s attendance and ticket status are untouched', attendance[0].user_id === BOB && (await tcount('rsvps', `show_id = '${PAST}' and user_id = '${ALEX}' and status = 'going'`)) === 1 && (await tcount('show_ticket_status', `show_id = '${PAST}' and user_id = '${ALEX}'`)) === 1)
  await fails('Bob cannot turn his past attendance into Not Going', 'select public.set_my_rsvp($1, $2)', [PAST, 'not_going'], /Cannot RSVP to past shows|55000/)
  ok('Bob\'s attendance survived the refusal', await myRsvp(PAST) === '[{"status":"going"}]')
})
await as('authenticated', MAL, async () => { await fails('a non-member cannot record attendance on a past show', 'select public.set_my_rsvp($1, $2)', [PAST, 'going'], /Show not found|P0002/) })
await as('anon', null, async () => { await expectError('anon cannot call set_my_rsvp for a past show', `select public.set_my_rsvp('${PAST}', 'going')`, /permission denied/) })
ok('no RSVP or ticket row exists for a non-member', (await tcount('rsvps', `show_id = '${PAST}' and user_id = '${MAL}'`)) === 0)
// DR-175 (MIG-062): the past-show rule cannot be bypassed by writing the table.
await as('authenticated', ALEX, async () => {
  await expectError('a direct update cannot change past attendance (DR-175)', `update public.rsvps set status = 'maybe' where show_id = '${PAST}' and user_id = auth.uid()`, /permission denied/)
  await expectError('a direct insert cannot record a past Maybe (DR-175)', `insert into public.rsvps (show_id, user_id, status) values ('${JUST_PAST}', '${ALEX}', 'maybe')`, /permission denied/)
  ok('the past RSVP is unchanged', await myRsvp(PAST) === '[{"status":"going"}]')
})
ok('authenticated holds no insert or update on rsvps, and the own-row write policies are gone',
  (await q(`select has_any_column_privilege('authenticated', 'public.rsvps', 'insert') i, has_any_column_privilege('authenticated', 'public.rsvps', 'update') u,
    has_table_privilege('authenticated', 'public.rsvps', 'select') s, has_table_privilege('authenticated', 'public.rsvps', 'delete') d`))
    .every((r) => !r.i && !r.u && r.s && r.d) &&
  JSON.stringify((await q(`select policyname from pg_policies where schemaname = 'public' and tablename = 'rsvps' order by 1`)).map((r) => r.policyname)) === '["rsvps_delete_own","rsvps_hide_leaving","rsvps_hide_recycled_show","rsvps_select_members"]')
ok('set_my_rsvp keeps a fixed search_path, and no trigger other than the badge-input one, the guest-count cleanup (FT-0315) and the recycled-show refusal (FT-0304) stands on rsvps',
  JSON.stringify(await q(`select prosecdef, proconfig from pg_proc where oid = 'public.set_my_rsvp(uuid,text)'::regprocedure`)) === JSON.stringify([{ prosecdef: true, proconfig: ['search_path=""'] }]) &&
  (await q(`select count(*)::int c from pg_trigger where tgrelid = 'public.rsvps'::regclass
    and not tgisinternal and tgfoid not in ('private.bump_badge_input_epoch()'::regprocedure, 'private.clear_rsvp_guests()'::regprocedure, 'private.refuse_recycled_show_reference()'::regprocedure)`))[0].c === 0)

// -- Show and account deletion; show duplication shape
await as('authenticated', ALEX, async () => { await save(T2, 'secured') })
await as('authenticated', BOB, async () => { await save(T2, 'not_yet', 'dice') })
await as('authenticated', ALEX, async () => {
  ok('a member cannot delete a show', (await db.query(`delete from public.shows where id = $1`, [T2])).affectedRows === 0)
})
await removeShowsPermanently(db, ADMIN, T2)
ok('deleting a show removes every member\'s status and private rows for that show only',
  (await tcount('show_ticket_status', `show_id = '${T2}'`)) === 0 && (await tcount('show_ticket_private', `show_id = '${T2}'`)) === 0 && (await tcount('show_ticket_status', `show_id = '${T1}'`)) === 1)
ok('account removal is deliberate: both ticket tables restrict deleting an auth user, as rsvps and show_costs do, and cascade only from the show',
  JSON.stringify(await q(`select conrelid::regclass::text t, confrelid::regclass::text r, confdeltype d from pg_constraint where contype = 'f' and conrelid in ('public.show_ticket_status'::regclass, 'public.show_ticket_private'::regclass) order by 1, 2`)) ===
  JSON.stringify([{ t: 'show_ticket_private', r: 'auth.users', d: 'r' }, { t: 'show_ticket_private', r: 'shows', d: 'c' }, { t: 'show_ticket_status', r: 'auth.users', d: 'r' }, { t: 'show_ticket_status', r: 'shows', d: 'c' }]))
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local, ticket_provider) select gen_random_uuid(), title || ' copy', date_time, venue, time_local, ticket_provider from public.shows where id = '${T1}'`)
ok('a duplicated show starts with no ticket rows of any member', (await tcount('show_ticket_status', `show_id in (select id from public.shows where title = 'Ticket Show copy')`)) === 0 &&
  (await tcount('show_ticket_private', `show_id in (select id from public.shows where title = 'Ticket Show copy')`)) === 0)

// -- Show series (MIG-028, DEC-130): a member-managed container that never changes what a show is or how anything is counted.
console.log('Show series (MIG-028)')
const SA = '10000000-0000-0000-0000-000000000051', SB = '10000000-0000-0000-0000-000000000052', SC = '10000000-0000-0000-0000-000000000053'
let SER1
await db.exec(`insert into public.shows (id, title, date_time, venue, time_local, city) values
  ('${SA}', 'Tour Night 1', now() + interval '20 days', 'Arena', '20:00', 'Boston'),
  ('${SB}', 'Tour Night 2', now() + interval '21 days', 'Arena', '20:00', 'Boston'),
  ('${SC}', 'Tour Night 0', now() - interval '20 days', 'Arena', '20:00', 'Boston')`)
await as('authenticated', ALEX, async () => {
  await db.query(`select public.set_my_rsvp($1, 'going'), public.set_my_rsvp($2, 'going')`, [SA, SC])
  await db.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'ticket', 9100)`, [SA])
})
const seriesRecords = async () => JSON.stringify({
  rsvps: await q('select t.* from public.rsvps t order by t::text'),
  costs: await q('select t.* from public.show_costs t order by t::text'),
  badges: await q('select t.* from public.user_badges t order by t::text'),
  tickets: await q('select * from public.show_ticket_status order by show_id, user_id'),
  private: await q('select * from public.show_ticket_private order by show_id, user_id'),
  shows: await q(`select to_jsonb(s) - 'series_id' j from public.shows s order by id`),
})
const seriesBefore = await seriesRecords()
const seriesColumns = await q(`select column_name, data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'show_series' order by ordinal_position`)
ok('show_series keeps its existing columns and adds a nullable text type (MIG-038) and a required slug (MIG-043)',
  JSON.stringify(seriesColumns.map((c) => c.column_name)) === '["id","name","description","artwork_url","created_at","type","slug"]' &&
  seriesColumns[0].is_nullable === 'NO' && seriesColumns[1].is_nullable === 'NO' &&
  seriesColumns[5].data_type === 'text' && seriesColumns[5].is_nullable === 'YES' && seriesColumns[6].is_nullable === 'NO')
ok('shows.series_id is a nullable uuid whose foreign key detaches (ON DELETE SET NULL), with a partial index',
  JSON.stringify(await q(`select data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'shows' and column_name = 'series_id'`)) === '[{"data_type":"uuid","is_nullable":"YES"}]' &&
  (await q(`select confdeltype d from pg_constraint where conname = 'shows_series_id_fkey'`))[0].d === 'n' &&
  (await q(`select indexdef from pg_indexes where indexname = 'idx_shows_series_id'`))[0].indexdef.includes('WHERE (series_id IS NOT NULL)'))
ok('RLS is on, anon holds nothing and service_role only reads id and type (MIG-040) on show_series, and its only functions and triggers belong to the audit log, the badge epoch, the slug (MIG-043) and repeated requests (MIG-172); the MAINT-22 data overview only counts and lists groups (MIG-052), a directory import changes a group only for an administrator (V2.2.5), and corrections and groups.manage use it behind their own checks (MIG-159, MIG-163)',
  (await q(`select relrowsecurity r from pg_class where oid = 'public.show_series'::regclass`))[0].r === true &&
  (await q(`select count(*)::int c from information_schema.role_table_grants where table_schema = 'public' and table_name = 'show_series' and grantee in ('anon', 'service_role', 'PUBLIC')`))[0].c === 0 &&
  JSON.stringify(await q(`select grantee, privilege_type p, column_name c from information_schema.column_privileges where table_schema = 'public' and table_name = 'show_series' and grantee in ('anon', 'service_role', 'PUBLIC') order by 1, 2, 3`)) ===
    JSON.stringify([{ grantee: 'service_role', p: 'SELECT', c: 'id' }, { grantee: 'service_role', p: 'SELECT', c: 'type' }]) &&
  (await q(`select count(*)::int c from pg_trigger where tgrelid = 'public.show_series'::regclass and not tgisinternal and tgname not in ('audit_write', 'audit_delete', 'badge_input_changed', 'zz_entity_slug', 'show_series_guard_recycled', 'aa_created_once')`))[0].c === 0 &&
  (await q(`select count(*)::int c from pg_proc where prosecdef and pg_get_functiondef(oid) ilike '%show_series%' and not (pronamespace = 'private'::regnamespace and starts_with(proname, 'audit_')) and not (pronamespace = 'public'::regnamespace and proname = 'admin_data_overview')
    and not (pronamespace = 'private'::regnamespace and proname in ('apply_directory_change', 'correction_record', 'correction_current', 'correction_topics'))
    and not (pronamespace = 'public'::regnamespace and proname = 'delete_group' and prosrc like '%private.require_permission(''groups.delete'')%')`))[0].c === 0)
const seriesWritePrivileges = await q(`select privilege_type, array_agg(column_name order by column_name) columns
  from information_schema.column_privileges where table_schema = 'public' and table_name = 'show_series'
  and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE') group by privilege_type order by privilege_type`)
ok('only name, description, artwork and type are writable under authenticated member policies',
  JSON.stringify(seriesWritePrivileges) === JSON.stringify(['INSERT', 'UPDATE'].map((privilege_type) => ({
    privilege_type, columns: ['artwork_url', 'description', 'name', 'type'],
  }))))
await as('anon', null, async () => {
  await expectError('anon cannot read series', 'select * from public.show_series', /permission denied/)
})
await as('authenticated', MAL, async () => {
  ok('a signed-in account without a profile reads no series and cannot create one', (await db.query('select * from public.show_series')).rows.length === 0)
  await expectError('a non-member cannot create a typed group', `insert into public.show_series (name, type) values ('Nope', 'tour')`, /row-level security/)
})
await as('authenticated', ALEX, async () => {
  SER1 = (await db.query(`insert into public.show_series (name, description, type) values ('  Tour 2027  ', 'Three nights', 'tour') returning id`)).rows[0].id
  ok('a member creates a typed group', (await db.query('select type from public.show_series where id = $1', [SER1])).rows[0].type === 'tour')
  await expectError('an unknown type is refused by the database', `update public.show_series set type = 'residency' where id = '${SER1}'`, /show_series_type_check/)
  await expectError('a name must have text', `insert into public.show_series (name) values ('   ')`, /show_series_name_length/)
  await expectError('a name is limited to 120 characters', `insert into public.show_series (name) values ('${'x'.repeat(121)}')`, /show_series_name_length/)
  await expectError('a description is limited to 2000 characters', `insert into public.show_series (name, description) values ('Ok', '${'d'.repeat(2001)}')`, /show_series_description_length/)
  for (const [label, url] of [['another host', 'https://example.com/a.png'], ['another Vercel Blob store', 'https://otherstore123.public.blob.vercel-storage.com/a.png'],
    ['plain http', `http://${STORE}.public.blob.vercel-storage.com/a.png`], ['a look-alike host', `https://${STORE}.public.blob.vercel-storage.com.evil.test/a.png`], ['a URL with whitespace', `https://${STORE}.public.blob.vercel-storage.com/a b.png`]]) {
    await expectError(`artwork from ${label} is refused`, `insert into public.show_series (name, artwork_url) values ('Art', '${url}')`, /show_series_artwork_trusted/)
  }
  await db.query(`update public.show_series set artwork_url = $2 where id = $1`, [SER1, blob('series/art.png')])
  ok('artwork from this application\'s own store is accepted', (await db.query('select artwork_url from public.show_series where id = $1', [SER1])).rows[0].artwork_url === blob('series/art.png'))
  await expectError('a member cannot rewrite created_at', `update public.show_series set created_at = now() where id = '${SER1}'`, /permission denied/)
  // Since MIG-143 the group of an existing show is an administrator's decision (tests/db/features/group-membership-database.mjs).
  await expectError('a member cannot put existing shows into a series', `update public.shows set series_id = '${SER1}' where id in ('${SA}', '${SB}', '${SC}')`, /Only administrators can change the group/)
})
await as('authenticated', ADMIN, async () => {
  ok('an administrator assigning shows to a series is an ordinary show update', (await db.query(`update public.shows set series_id = $1 where id in ($2, $3, $4)`, [SER1, SA, SB, SC])).affectedRows === 3)
})
await as('authenticated', BOB, async () => {
  ok('a second member can edit and reclassify the first member\'s group',
    (await db.query(`update public.show_series set description = 'Edited by Bob', type = 'festival' where id = $1 returning type`, [SER1])).rows[0].type === 'festival')
  await expectError('a second member cannot detach a show', `update public.shows set series_id = null where id = '${SB}'`, /Only administrators can change the group/)
  await expectError('a member cannot delete a series from the table', `delete from public.show_series where id = '${SER1}'`, /permission denied/)
})
await as('authenticated', ADMIN, async () => {
  ok('an administrator detaches a show', (await db.query(`update public.shows set series_id = null where id = $1`, [SB])).affectedRows === 1)
  ok('an administrator re-attaches it', (await db.query(`update public.shows set series_id = $1 where id = $2`, [SER1, SB])).affectedRows === 1)
  await expectError('a show cannot point at a series that does not exist', `update public.shows set series_id = '30000000-0000-0000-0000-0000000000ff' where id = '${SA}'`, /shows_series_id_fkey/)
})
await as('authenticated', MAL, async () => {
  ok('an account without a profile cannot reclassify a group', (await db.query(`update public.show_series set type = 'other' where id = $1`, [SER1])).affectedRows === 0)
  ok('an account without a profile cannot assign a show to a series', (await db.query(`update public.shows set series_id = null where id = $1`, [SA])).affectedRows === 0)
})
ok('assigning shows to a series, and editing the series, changed no RSVP, attendance, expense, badge, ticket record or show detail', await seriesRecords() === seriesBefore)
await as('authenticated', ADMIN, async () => {
  await expectError('nor can an administrator (MIG-176)', `delete from public.show_series where id = '${SER1}'`, /permission denied/)
  ok('an administrator deletes the series through its function', (await db.query('select public.delete_group($1) r', [SER1])).rows[0].r !== null && (await db.query('select 1 from public.show_series where id = $1', [SER1])).rows.length === 0)
})
ok('deleting the series detached its shows and deleted nothing else: all three shows remain with no series',
  (await q(`select count(*)::int c from public.shows where id in ('${SA}', '${SB}', '${SC}') and series_id is null`))[0].c === 3)
ok('deleting the series changed no RSVP, attendance, expense, badge, ticket record or show detail, so every count is the same', await seriesRecords() === seriesBefore)

// -- Artwork trust: the application rule (lib/blob-store.ts isTrustedBlobUrl) and the MIG-028 CHECK against one matrix.
// The CHECK is the backstop for writes that bypass the route. Invariant: whatever EITHER side accepts, the WHATWG URL parser
// must read as https, no credentials, no port, and exactly the trusted host. The sides may differ only where listed:
// MIG-028 is applied on hosted V2 and is not edited, and its CHECK has no case-sensitive scheme test (unlike
// profiles_avatar_url_trusted), so it also accepts an upper-case scheme that the application refuses. That difference is
// one-directional (the application is stricter) and still names the trusted host. The same holds for non-ASCII whitespace
// in the path (a no-break space): JavaScript \S refuses it, the database [[:space:]] class is locale dependent.
const { isTrustedBlobUrl } = await import('../../lib/blob-store.ts')
const H = `${STORE}.public.blob.vercel-storage.com`
const artworkMatrix = [
  `https://${H}/a.png`, `https://${H}/`, `https://${H}/series/a%20b.png?x=1#y`, `https://${H.toUpperCase()}/a.png`, `https://${H}/@evil.test/a.png`, `https://${H}/\\evil.test`,
  `https://${H}/${'a'.repeat(2048 - `https://${H}/`.length)}`, `https://${H}/${'a'.repeat(2049 - `https://${H}/`.length)}`,
  `https://otherstore123.public.blob.vercel-storage.com/a.png`, `https://public.blob.vercel-storage.com/a.png`, 'https://example.com/a.png', 'https://example.com/https://' + H + '/a.png',
  `https://${H}.evil.test/a.png`, `https://x${H}/a.png`, `https://evil-${H}/a.png`, `https://${H.replace('dorosdstv5', 'dorosdstv5x')}/a.png`, `https://${H}./a.png`,
  `https://evil.test@${H}/a.png`, `https://user:pass@${H}/a.png`, `https://${H}@evil.test/a.png`, `https://${H}:evil@evil.test/a.png`, `https://${H}%2eevil.test/a.png`,
  `https://${H}:443/a.png`, `https://${H}:8443/a.png`, `https://${H}`, `https://${H}\\@evil.test/a.png`, `https:\\\\${H}/a.png`, `https:/${H}/a.png`, `https:${H}/a.png`, `//${H}/a.png`,
  `http://${H}/a.png`, `ftp://${H}/a.png`, `file://${H}/a.png`, `javascript:alert(1)//${H}/`, `data:image/png;base64,AAAA`, `blob:https://${H}/x`, `wss://${H}/a`, 'https://',
  `HTTPS://${H}/a.png`, `Https://${H}/a.png`, ` https://${H}/a.png`, `https://${H}/a.png `, `https://${H}/a b.png`, `https://${H}/a\tb.png`, `https://${H}/a\nb.png`, `https://${H}/a.png\n`, `\thttps://${H}/a.png`,
  `https://${H.replace('o', 'о')}/a.png`, `https://${H}/a b.png`, 'not a url', '', 'dorosdstv5ifoevu.public.blob.vercel-storage.com/a.png',
]
const knownAppStricter = new Set([`HTTPS://${H}/a.png`, `Https://${H}/a.png`, `https://${H}/a b.png`])
const asUrl = (value) => { try { return new URL(value) } catch { return null } }
const trustedByParser = (value) => { const u = asUrl(value); return Boolean(u) && u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname === H }
const artworkRows = []
for (const url of artworkMatrix) {
  let dbAccepts
  try {
    const id = (await db.query('insert into public.show_series (name, artwork_url) values ($1, $2) returning id', ['Matrix', url])).rows[0].id
    await db.query('delete from public.show_series where id = $1', [id])
    dbAccepts = true
  } catch (e) { dbAccepts = false; if (!/show_series_artwork_trusted/.test(e.message)) throw e }
  artworkRows.push({ url, app: isTrustedBlobUrl(url), db: dbAccepts })
}
const label = (value) => JSON.stringify(value.length > 90 ? value.slice(0, 60) + `...(${value.length})` : value)
ok(`every URL either side accepts is https on exactly the trusted host with no credentials or port (${artworkRows.length} URLs)`,
  artworkRows.filter((r) => (r.app || r.db) && !trustedByParser(r.url)).length === 0,
  JSON.stringify(artworkRows.filter((r) => (r.app || r.db) && !trustedByParser(r.url)).map((r) => label(r.url))))
ok('the application never accepts a URL the database would refuse', artworkRows.filter((r) => r.app && !r.db).length === 0, JSON.stringify(artworkRows.filter((r) => r.app && !r.db).map((r) => label(r.url))))
const differing = artworkRows.filter((r) => r.app !== r.db)
ok('the only URLs the sides treat differently are the known upper-case scheme and non-ASCII whitespace forms (database looser, application stricter)',
  differing.every((r) => !r.app && r.db && knownAppStricter.has(r.url)) && differing.length === knownAppStricter.size, JSON.stringify(differing.map((r) => label(r.url))))
const mustReject = [`https://${H}.evil.test/a.png`, `https://x${H}/a.png`, `https://evil.test@${H}/a.png`, `https://user:pass@${H}/a.png`, `https://${H}@evil.test/a.png`, `https://${H}%2eevil.test/a.png`, `https://${H}:443/a.png`,
  `http://${H}/a.png`, `javascript:alert(1)//${H}/`, 'https://example.com/a.png', `https://otherstore123.public.blob.vercel-storage.com/a.png`, 'not a url', '']
ok('look-alike hosts, suffix and prefix tricks, embedded credentials, ports, other schemes, other stores and malformed input are refused by BOTH sides',
  artworkRows.filter((r) => mustReject.includes(r.url)).every((r) => !r.app && !r.db) && mustReject.every((u) => artworkRows.some((r) => r.url === u)))
ok('valid trusted URLs are accepted by BOTH sides, including the 2048-character limit and a refused 2049',
  [artworkMatrix[0], artworkMatrix[1], artworkMatrix[2], artworkMatrix[3], artworkMatrix[6]].every((u) => artworkRows.find((r) => r.url === u && r.app && r.db)) &&
  artworkRows.find((r) => r.url === artworkMatrix[7] && !r.app && !r.db) !== undefined)

// -- Upgrade path: the two migrations applied to a database that already holds data (compatibility, recovery)
const db2 = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await db2.exec(STUBS)
for (const file of chainFiles.filter((f) => f <= '20261205120000_user_badges_own_rows.sql')) await db2.exec(readFileSync(join(chain, file), 'utf8'))
await db2.exec(`insert into public.shows (id, title, date_time, venue, time_local, ticket_url) values ('${S1}', 'Legacy', now() - interval '3 days', 'V', '20:00', 'https://example.test/t');
  insert into public.rsvps (show_id, name, status) values ('${S1}', 'Legacy Name', 'going')`)
const digest = async () => sha(JSON.stringify([(await db2.query('select * from public.shows order by id')).rows, (await db2.query('select * from public.rsvps order by id')).rows]).replace(/,?"(ticket_provider|series_id|venue_id|entry_id)":(null|"[0-9a-f-]{36}")/g, '').replace(/,"slug":"[a-z0-9-]+"/g, '').replace(/,"lineup_revision":0/g, ''))
const legacyBefore = await digest()
for (const file of chainFiles.filter((f) => f > '20261205120000_user_badges_own_rows.sql')) {
  try { await db2.exec(readFileSync(join(chain, file), 'utf8')); ok(`apply ${file} to a migrated database that already holds data`, true) } catch (e) { ok(`apply ${file} to a migrated database that already holds data`, false, e.message) }
}
ok('existing shows, ticket URLs and RSVPs are unchanged and every show starts with no provider', await digest() === legacyBefore &&
  (await db2.query('select count(*)::int c from public.shows where ticket_provider is null')).rows[0].c === 1)
ok('no ticket row exists after the upgrade: nothing is inferred from RSVPs or expenses',
  (await db2.query('select (select count(*) from public.show_ticket_status) + (select count(*) from public.show_ticket_private) n')).rows[0].n === 0)
await db2.exec(`begin;
  drop function public.save_my_ticket(uuid, text, text, text); drop table public.show_ticket_private; drop table public.show_ticket_status;
  revoke insert (ticket_provider), update (ticket_provider) on public.shows from authenticated;
  alter table public.shows drop column ticket_provider;
  rollback;`)
ok('the documented recovery statements run cleanly (tested inside a rolled-back transaction)', true)
await db2.close()

// -- Recovery and roll-forward (MIG-024, DEC-127): hosted V2 already holds the ORIGINAL MIG-021 to MIG-023, so the corrections
// ship as one new migration. Build a database through the original MIG-023, fill it with synthetic records, apply MIG-024, and
// prove that data survives, behavior is corrected, and the result equals the fresh install of the whole chain.
console.log('MIG-024 upgrade of a database holding the original MIG-021 to MIG-023')
const MIG24 = '20261205160000_ticket_status_minimize_rsvp_validation.sql'
const ORIGINAL_END = '20261205150000_rsvp_not_going_resets_ticket.sql'
const MIG25 = '20261205170000_ticket_question_reopens_on_not_going.sql'
const MIG28 = '20261205180000_show_series.sql'
const PHASE6 = ['20261206000000_artist_identities.sql', '20261206010000_venue_identities.sql', '20261206020000_member_usernames.sql', '20261206030000_member_profiles.sql']
const MAINT07 = ['20261206040000_member_badges_unlocked_secrets.sql', '20261206050000_member_preferences.sql']
const BADGE_READ = '20261207051159_badge_lineup_read.sql'
const MAINT09 = ['20261207120000_lineup_entry_ids.sql', '20261207130000_attendance_selections.sql']
const SEARCH = '20261207140000_global_search.sql'
const EVENT_GROUP_TYPE = '20261207162728_event_group_type.sql'
const AUDIT_LOG = '20261207174410_audit_log.sql'
const BADGE_REDESIGN = '20261207230000_badge_redesign.sql'
// MAINT-15 (MIG-041 to MIG-043): applied to hosted V2 and pinned in tests/infrastructure/migration-integrity.test.mjs.
const MAINT15 = ['20261208120000_release_credits.sql', '20261208130000_badge_date_corrections.sql', '20261208140000_entity_slugs.sql']
// MAINT-16 (MIG-044): prepared locally, not applied to hosted V2 and not pinned.
const MAINT16 = '20261208150000_member_introduction.sql'
// MAINT-17 (MIG-045): prepared locally, not applied to hosted V2 and not pinned.
const MAINT17 = '20261208170000_show_import.sql'
// MAINT-17B (MIG-046): prepared locally, not applied to hosted V2 and not pinned.
const MAINT17B = '20261208180000_show_import_enrichment.sql'
// MAINT-19 (MIG-047, MIG-048 applied to hosted V2 by the owner, not yet pinned) and the acceptance correction MIG-049
// (reactivation, local only).
const MAINT19 = ['20261209120000_show_cost_batch_save.sql', '20261209130000_secret_badge_revocation.sql', '20261209140000_secret_badge_reactivation.sql']
// MAINT-20 (MIG-050): prepared locally, not applied to hosted V2 and not pinned.
const MAINT20 = '20261209150000_artist_apple_music.sql'
// MAINT-21 (MIG-051): prepared locally, not applied to hosted V2 and not pinned.
const MAINT21 = '20261209170000_release_apple_music.sql'
// MAINT-22 (MIG-052): prepared locally, not applied to hosted V2 and not pinned.
const MAINT22 = '20261209190000_administration_expansion.sql'
// WP-02 (MIG-053) and G-07a (MIG-054): prepared locally, not applied to hosted V2 and not pinned.
const WP02 = '20261210120000_artist_identity_guard.sql'
const G07A = '20261210130000_close_discord_rsvp_sync.sql'
// Bundle 2 (MIG-055): prepared locally as a candidate, not applied to hosted V2 and not pinned.
const HISTORY = '20261210150000_historical_reconciliation.sql'
// Phase 9 parallel assignment A (MIG-056): prepared locally as a candidate, not applied to hosted V2 and not pinned.
const SESSION_GATE = '20261210160000_primary_session_gate.sql'
// Phase 9 Bundle 3 (MIG-057): IMP-P01 and IMP-P02, prepared locally as a candidate, not applied to hosted V2 and not pinned.
const PERF_INDEXES = '20261210170000_performance_indexes.sql'
// Phase 9 Bundle 4 (MIG-058, MIG-059, MIG-060): production finalization, member removal lifecycle and deployment identity; local candidates, not applied to hosted V2 and not pinned.
const PROD_FINAL = '20261211120000_production_finalization.sql'
const MEMBER_REMOVAL = '20261211130000_member_removal_lifecycle.sql'
const DEPLOY_IDENTITY = '20261211140000_deployment_identity.sql'
const rollForward = [ORIGINAL_END, MIG24, MIG25, MIG28, ...PHASE6, ...MAINT07, BADGE_READ, ...MAINT09, SEARCH, EVENT_GROUP_TYPE, AUDIT_LOG, BADGE_REDESIGN, ...MAINT15, MAINT16, MAINT17, MAINT17B, ...MAINT19, MAINT20, MAINT21, MAINT22, WP02, G07A, HISTORY, SESSION_GATE, PERF_INDEXES, PROD_FINAL, MEMBER_REMOVAL, DEPLOY_IDENTITY]
ok('the badge redesign, MAINT-15, MAINT-16, MAINT-17, MAINT-17B, MAINT-19, MAINT-20, MAINT-21, MAINT-22, WP-02, G-07a, Bundle 2, session gate, performance index and Bundle 4 migrations follow the immutable chain in order',
  chainFiles.slice(-rollForward.length).join() === rollForward.join(), chainFiles.slice(-rollForward.length).join())
// Schema fingerprints of the ticket objects, hash of canonical catalog text per group. HOSTED_ORIGINAL was captured with this same
// read-only query on hosted V2 (2026-12-05, before any correction); the original chain must reproduce it exactly. The
// `contype <> 'n'` filter only hides NOT NULL constraints, which PGlite lists in pg_constraint and the hosted Postgres does not.
const TICKET_FINGERPRINT = `select k, md5(string_agg(x, '|' order by x)) h, count(*)::int n from (
  select 'columns' k, table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') x
    from information_schema.columns
    where table_schema = 'public' and (table_name in ('show_ticket_status', 'show_ticket_private') or (table_name = 'shows' and column_name = 'ticket_provider'))
  union all
  select 'constraints', conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid)
    from pg_constraint
    where contype <> 'n' and (conrelid in ('public.show_ticket_status'::regclass, 'public.show_ticket_private'::regclass) or conname = 'shows_ticket_provider_format')
  union all
  select 'indexes', tablename || '.' || indexname || ':' || indexdef
    from pg_indexes where schemaname = 'public' and tablename in ('show_ticket_status', 'show_ticket_private')
  union all
  select 'policies', tablename || '.' || policyname || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '')
    from pg_policies where schemaname = 'public' and tablename in ('show_ticket_status', 'show_ticket_private')
  union all
  select 'table_acl', relname || ':' || relrowsecurity::text || ':' || relforcerowsecurity::text || ':' || coalesce(relacl::text, '')
    from pg_class where relnamespace = 'public'::regnamespace and relname in ('show_ticket_status', 'show_ticket_private')
  union all
  select 'column_acl', c.relname || '.' || a.attname || ':' || a.attacl::text
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = 'public'::regnamespace and a.attnum > 0 and not a.attisdropped and a.attacl is not null
      and (c.relname in ('show_ticket_status', 'show_ticket_private') or (c.relname = 'shows' and a.attname = 'ticket_provider'))
  union all
  select 'comments', relname || ':' || coalesce(obj_description(oid, 'pg_class'), '')
    from pg_class where relnamespace = 'public'::regnamespace and relname in ('show_ticket_status', 'show_ticket_private')
  union all
  select 'comments', 'shows.ticket_provider:' || coalesce(col_description('public.shows'::regclass, (select attnum from pg_attribute where attrelid = 'public.shows'::regclass and attname = 'ticket_provider')), '')
  union all
  select 'functions', p.oid::regprocedure::text || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, '') || ':' || md5(replace(pg_get_functiondef(p.oid), E'\\r', ''))
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('save_my_ticket', 'set_my_rsvp')
) s group by k order by k`
const HOSTED_ORIGINAL = JSON.stringify([
  { k: 'column_acl', h: '666591af4c21d1e2192f9f1d05497635', n: 11 }, { k: 'columns', h: '7804d5b7877efd113a5ba84ca5a18182', n: 12 },
  { k: 'comments', h: 'deedf8e6327140066d4947f2ca55e06c', n: 3 }, { k: 'constraints', h: 'ac47ceca3b83d412f3b36259ae783540', n: 12 },
  { k: 'functions', h: '6b3845499373da647a90ff113f99009f', n: 2 }, { k: 'indexes', h: '6d01de43949fe084d84ba134cf733a5b', n: 4 },
  { k: 'policies', h: 'eb9412083c99eba5039dbf9ec92a30a2', n: 7 }, { k: 'table_acl', h: '9e480e9c8dec3e7a92a912c79f990dae', n: 2 }])
// Whole application schema (public and private), for fresh-install versus upgrade equivalence.
const SCHEMA_DIGEST = `select k, md5(string_agg(x, '|' order by x)) h, count(*)::int n from (
  select 'columns' k, table_schema || '.' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') x
    from information_schema.columns where table_schema in ('public', 'private')
  union all select 'constraints', conrelid::regclass::text || '.' || conname || ':' || pg_get_constraintdef(oid) from pg_constraint where contype <> 'n' and connamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select 'indexes', schemaname || '.' || indexname || ':' || indexdef from pg_indexes where schemaname in ('public', 'private')
  union all select 'policies', schemaname || '.' || tablename || '.' || policyname || ':' || cmd || ':' || roles::text || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') from pg_policies where schemaname in ('public', 'private')
  union all select 'relations', relnamespace::regnamespace::text || '.' || relname || ':' || relkind::text || ':' || relrowsecurity::text || ':' || relforcerowsecurity::text || ':' || coalesce(relacl::text, '') || ':' || coalesce(reloptions::text, '') || ':' || coalesce(obj_description(oid, 'pg_class'), '')
    from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace) and relkind in ('r', 'v', 'm', 'S', 'p')
  union all select 'column_acl', c.relnamespace::regnamespace::text || '.' || c.relname || '.' || a.attname || ':' || a.attacl::text
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and a.attnum > 0 and not a.attisdropped and a.attacl is not null
  union all select 'column_comments', c.relname || '.' || a.attname || ':' || coalesce(col_description(c.oid, a.attnum), '')
    from pg_attribute a join pg_class c on c.oid = a.attrelid where c.relnamespace in ('public'::regnamespace, 'private'::regnamespace) and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
  union all select 'functions', p.oid::regprocedure::text || ':' || p.prosecdef::text || ':' || p.provolatile::text || ':' || coalesce(p.proconfig::text, '') || ':' || coalesce(p.proacl::text, '') || ':' || md5(replace(pg_get_functiondef(p.oid), E'\\r', ''))
    from pg_proc p where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace)
  union all select 'triggers', tgrelid::regclass::text || '.' || tgname || ':' || pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgrelid::regclass::text in (select relnamespace::regnamespace::text || '.' || relname from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace) union select 'auth.users')
) s group by k order by k`
const fingerprint = async (conn, sql = TICKET_FINGERPRINT) => JSON.stringify((await conn.query(sql)).rows)

const U = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await U.exec(STUBS)
const asOn = async (conn, role, sub, fn) => {
  await conn.exec(`set role ${role}`)
  await conn.exec(`select set_config('request.jwt.claim.sub', '${sub ?? ''}', false), set_config('request.jwt.claims', '${sub ? JSON.stringify({ sub, role }) : '{}'}', false)`)
  try { return await fn() } finally { await conn.exec('reset role') }
}
for (const file of chainFiles.filter((f) => f <= ORIGINAL_END)) await U.exec(readFileSync(join(chain, file), 'utf8'))
ok('the original MIG-021 to MIG-023 chain reproduces the hosted V2 ticket schema fingerprint exactly (columns, constraints, indexes, policies, grants, comments, both functions)',
  await fingerprint(U) === HOSTED_ORIGINAL, await fingerprint(U))

// Synthetic members and records, as they would exist on hosted V2 after use of the original objects.
const [UP1, UP2, PST, UP3] = ['10000000-0000-0000-0000-0000000000a1', '10000000-0000-0000-0000-0000000000a2', '10000000-0000-0000-0000-0000000000a3', '10000000-0000-0000-0000-0000000000a4']
await U.exec(`
  set session_replication_role = replica;
  insert into auth.users (id, email) values ('${ALEX}', 'alex@example.test'), ('${BOB}', 'bob@example.test'), ('${MAL}', 'mallory@example.test');
  set session_replication_role = origin;
  insert into public.profiles (id, display_name) values ('${ALEX}', 'Alex'), ('${BOB}', 'Bob');
  insert into public.shows (id, title, date_time, venue, time_local, ticket_provider) values
    ('${UP1}', 'Upcoming One', now() + interval '10 days', 'V', '20:00', 'axs'), ('${UP2}', 'Upcoming Two', now() + interval '11 days', 'V', '20:00', null),
    ('${UP3}', 'Upcoming Three', now() + interval '12 days', 'V', '20:00', null), ('${PST}', 'Past One', now() - interval '9 days', 'V', '20:00', null);`)
await asOn(U, 'authenticated', ALEX, async () => {
  await U.query(`select public.save_my_ticket($1, 'secured', 'axs', null)`, [UP1])                    // shared status + private provider
  await U.query(`insert into public.show_ticket_private (show_id, user_id, question_state) values ($1, auth.uid(), 'dismissed')`, [UP2]) // dismissed question, no status
  await U.query(`select public.save_my_ticket($1, 'not_yet', null, 'physical')`, [UP3])               // private access method
  await U.query(`insert into public.rsvps (show_id, user_id, status) values ($1, auth.uid(), 'going'), ($2, auth.uid(), 'going')`, [UP1, PST])
  await U.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'ticket', 7500)`, [UP1])
})
await asOn(U, 'authenticated', BOB, async () => {
  await U.query(`select public.save_my_ticket($1, 'not_yet', null, 'email')`, [UP1])
  await U.query(`select public.save_my_ticket($1, 'secured', null, null)`, [UP3])
  await U.query(`select public.save_my_ticket($1, null, 'dice', null)`, [UP2])                        // answered, status cleared: a private row with no shared row
  await U.query(`insert into public.rsvps (show_id, user_id, status) values ($1, auth.uid(), 'maybe'), ($2, auth.uid(), 'going')`, [UP1, PST])
  await U.query(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ($1, auth.uid(), 'merch', 3200)`, [UP1])
})
const records = async (conn) => ({
  status: (await conn.query('select show_id, user_id, status from public.show_ticket_status order by show_id, user_id')).rows,
  private: (await conn.query('select * from public.show_ticket_private order by show_id, user_id')).rows,
  rsvps: (await conn.query('select * from public.rsvps order by show_id, user_id')).rows,
  costs: (await conn.query('select * from public.show_costs order by show_id, user_id, category')).rows,
  shows: (await conn.query('select * from public.shows order by id')).rows,
})
const beforeRecords = await records(U)
ok('the synthetic fixture holds 4 shared status rows, 6 private rows (answered, dismissed, provider and access method), 4 RSVPs and 2 expenses',
  beforeRecords.status.length === 4 && beforeRecords.private.length === 6 && beforeRecords.rsvps.length === 4 && beforeRecords.costs.length === 2 &&
  beforeRecords.private.some((r) => r.question_state === 'dismissed') && beforeRecords.private.some((r) => r.provider_override === 'axs') && beforeRecords.private.some((r) => r.access_method === 'physical'))
ok('before the migration the shared table still carries updated_at and the original functions let a past Maybe through (the hosted defect)',
  (await U.query(`select count(*)::int c from information_schema.columns where table_name = 'show_ticket_status' and column_name = 'updated_at'`)).rows[0].c === 1 &&
  await asOn(U, 'authenticated', ALEX, async () => (await U.query('select (public.set_my_rsvp($1, $2)).status', [PST, 'maybe'])).rows[0].status === 'maybe'))
await asOn(U, 'authenticated', ALEX, async () => { await U.query('select public.set_my_rsvp($1, $2)', [PST, 'going']) })
const upgradeFixture = await records(U)

// Atomicity: a failure anywhere in the file, even after the column drop, leaves every earlier statement undone.
const sql24 = readFileSync(join(chain, MIG24), 'utf8')
ok('MIG-024 runs inside one explicit transaction', /^begin;$/m.test(sql24) && /^commit;$/m.test(sql24) && sql24.indexOf('begin;') < sql24.indexOf('create or replace function') && sql24.lastIndexOf('commit;') > sql24.indexOf('drop column'))
const beforeFingerprint = await fingerprint(U)
let aborted = false
try { await U.exec(sql24.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
await U.exec('rollback').catch(() => {})
ok('a failure after the column drop and both function replacements rolls the whole file back (schema fingerprint and every record unchanged)',
  aborted && await fingerprint(U) === beforeFingerprint && JSON.stringify(await records(U)) === JSON.stringify(upgradeFixture))

try { await U.exec(sql24); ok(`apply ${MIG24} to the upgraded database`, true) } catch (e) { ok(`apply ${MIG24} to the upgraded database`, false, e.message); throw e }
const afterRecords = await records(U)

// Schema after the upgrade
ok('the shared relation exposes exactly show_id, user_id and status', JSON.stringify((await U.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'show_ticket_status' order by ordinal_position`)).rows) === JSON.stringify([{ column_name: 'show_id' }, { column_name: 'user_id' }, { column_name: 'status' }]))
ok('column grants on the shared relation are INSERT on three columns and UPDATE on status; members still SELECT and DELETE at table level, and nobody else holds anything',
  JSON.stringify((await U.query(`select privilege_type, count(*)::int n from information_schema.column_privileges where table_schema = 'public' and table_name = 'show_ticket_status' and grantee = 'authenticated' and privilege_type in ('INSERT', 'UPDATE') group by 1 order by 1`)).rows) === JSON.stringify([{ privilege_type: 'INSERT', n: 3 }, { privilege_type: 'UPDATE', n: 1 }]) &&
  JSON.stringify((await U.query(`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = 'show_ticket_status' and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role') order by 1, 2`)).rows) === JSON.stringify([{ grantee: 'authenticated', privilege_type: 'DELETE' }, { grantee: 'authenticated', privilege_type: 'SELECT' }]))
ok('private ticket timestamps are preserved on the owner-only relation', JSON.stringify((await U.query(`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'show_ticket_private' order by ordinal_position`)).rows.map((r) => r.column_name)) === '["show_id","user_id","question_state","provider_override","access_method","created_at","updated_at"]')
ok('both functions are SECURITY INVOKER with a fixed search_path and executable by members only',
  JSON.stringify((await U.query(`select proname, prosecdef, proconfig from pg_proc where pronamespace = 'public'::regnamespace and proname in ('save_my_ticket', 'set_my_rsvp') order by 1`)).rows) === JSON.stringify([{ proname: 'save_my_ticket', prosecdef: false, proconfig: ['search_path=""'] }, { proname: 'set_my_rsvp', prosecdef: false, proconfig: ['search_path=""'] }]) &&
  (await U.query(`select has_function_privilege('authenticated','public.save_my_ticket(uuid,text,text,text)','execute') a, has_function_privilege('anon','public.save_my_ticket(uuid,text,text,text)','execute') b, has_function_privilege('service_role','public.save_my_ticket(uuid,text,text,text)','execute') c, has_function_privilege('public','public.save_my_ticket(uuid,text,text,text)','execute') d,
    has_function_privilege('authenticated','public.set_my_rsvp(uuid,text)','execute') e, has_function_privilege('anon','public.set_my_rsvp(uuid,text)','execute') f, has_function_privilege('service_role','public.set_my_rsvp(uuid,text)','execute') g, has_function_privilege('public','public.set_my_rsvp(uuid,text)','execute') h`))
    .rows.every((r) => r.a && r.e && !r.b && !r.c && !r.d && !r.f && !r.g && !r.h))
ok('RLS is on for both ticket tables and the seven policies are unchanged', (await U.query(`select count(*)::int c from pg_policies where schemaname = 'public' and tablename in ('show_ticket_status', 'show_ticket_private')`)).rows[0].c === 7 &&
  (await U.query(`select count(*)::int c from pg_class where relname in ('show_ticket_status', 'show_ticket_private') and relrowsecurity`)).rows[0].c === 2)

// Data preservation
ok('every shared status value survives (same show, member and status; only the change time is gone)', JSON.stringify(afterRecords.status) === JSON.stringify(upgradeFixture.status) && afterRecords.status.length === 4)
ok('every private ticket record survives byte for byte: provider overrides, access methods, answered and dismissed question history, and their timestamps', JSON.stringify(afterRecords.private) === JSON.stringify(upgradeFixture.private) && afterRecords.private.length === 6)
ok('RSVPs, attendance, expenses and shows are unchanged by the migration', JSON.stringify(afterRecords.rsvps) === JSON.stringify(upgradeFixture.rsvps) && JSON.stringify(afterRecords.costs) === JSON.stringify(upgradeFixture.costs) && JSON.stringify(afterRecords.shows) === JSON.stringify(upgradeFixture.shows))

// Corrected behavior on the upgraded database
const state = async (show) => JSON.stringify([(await U.query('select status from public.rsvps where show_id = $1 and user_id = auth.uid()', [show])).rows, (await U.query('select status from public.show_ticket_status where show_id = $1 and user_id = auth.uid()', [show])).rows, (await U.query('select question_state, provider_override, access_method from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [show])).rows])
const refuses = async (show, status, re) => { try { await U.query('select public.set_my_rsvp($1, $2)', [show, status]); return false } catch (e) { return re.test(e.message) || re.test(e.code ?? '') } }
await asOn(U, 'authenticated', ALEX, async () => {
  const pastBefore = await state(PST)
  ok('past show: Maybe and Not Going are refused and the RSVP, ticket status and private record are unchanged', await refuses(PST, 'maybe', /55000|past shows/) && await refuses(PST, 'not_going', /55000|past shows/) && await state(PST) === pastBefore)
  ok('past show: historical Going is still accepted', (await U.query('select (public.set_my_rsvp($1, $2)).status', [PST, 'going'])).rows[0].status === 'going')
  ok('a missing show is refused and nothing is written', await refuses('10000000-0000-0000-0000-0000000000ee', 'going', /P0002|Show not found/) && (await U.query(`select count(*)::int c from public.rsvps where show_id = '10000000-0000-0000-0000-0000000000ee'`)).rows[0].c === 0)
  const upBefore = await state(UP1)
  ok('upcoming: Going to Maybe keeps the shared status', (await U.query('select (public.set_my_rsvp($1, $2)).status', [UP1, 'maybe'])).rows[0].status === 'maybe' && JSON.stringify((await U.query('select status from public.show_ticket_status where show_id = $1 and user_id = auth.uid()', [UP1])).rows) === '[{"status":"secured"}]' && upBefore.includes('"secured"'))
  const privateBefore = JSON.stringify((await U.query('select * from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP1])).rows)
  const costsBefore = JSON.stringify((await U.query('select * from public.show_costs where show_id = $1 and user_id = auth.uid()', [UP1])).rows)
  await U.query('select public.set_my_rsvp($1, $2)', [UP1, 'not_going'])
  ok('upcoming Not Going resets only the shared ticket status, atomically with the RSVP, and keeps the private record and the expense',
    JSON.stringify((await U.query('select status from public.rsvps where show_id = $1 and user_id = auth.uid()', [UP1])).rows) === '[{"status":"not_going"}]' &&
    (await U.query('select count(*)::int c from public.show_ticket_status where show_id = $1 and user_id = auth.uid()', [UP1])).rows[0].c === 0 &&
    JSON.stringify((await U.query('select * from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP1])).rows) === privateBefore &&
    JSON.stringify((await U.query('select * from public.show_costs where show_id = $1 and user_id = auth.uid()', [UP1])).rows) === costsBefore)
  const privateTime = (await U.query('select updated_at from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP3])).rows[0].updated_at
  await U.query(`select public.save_my_ticket($1, 'secured', null, 'other')`, [UP3])
  ok('save_my_ticket works without the shared timestamp: it updates the status, replaces the private choice, advances only the private timestamp and keeps the question state',
    JSON.stringify((await U.query('select status from public.show_ticket_status where show_id = $1 and user_id = auth.uid()', [UP3])).rows) === '[{"status":"secured"}]' &&
    JSON.stringify((await U.query('select question_state, provider_override, access_method from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP3])).rows) === '[{"question_state":"answered","provider_override":null,"access_method":"other"}]' &&
    (await U.query('select updated_at > $2::timestamptz as moved from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP3, privateTime])).rows[0].moved === true)
  await U.query('select public.save_my_ticket($1, null, null, null)', [UP3])
  ok('clearing a status through save_my_ticket still deletes only the shared row', (await U.query('select count(*)::int c from public.show_ticket_status where show_id = $1 and user_id = auth.uid()', [UP3])).rows[0].c === 0 && (await U.query('select count(*)::int c from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP3])).rows[0].c === 1)
})
await asOn(U, 'authenticated', BOB, async () => {
  ok('another member\'s status stayed readable and untouched by Alex\'s calls, and Bob still sees none of Alex\'s private rows',
    JSON.stringify((await U.query('select status from public.show_ticket_status where show_id = $1 and user_id = $2', [UP1, BOB])).rows) === '[{"status":"not_yet"}]' &&
    (await U.query('select count(*)::int c from public.show_ticket_private where user_id = $1', [ALEX])).rows[0].c === 0)
  try { await U.query('select updated_at from public.show_ticket_status'); ok('the shared relation has no timestamp to read', false, '(no error)') } catch (e) { ok('the shared relation has no timestamp to read', /updated_at/.test(e.message)) }
  ok('Bob\'s own past attendance is protected the same way', await refuses(PST, 'not_going', /55000|past shows/))
  ok('Bob cannot update or delete Alex\'s shared status (0 rows)', (await U.query(`update public.show_ticket_status set status = 'not_yet' where user_id = $1`, [ALEX])).affectedRows === 0 && (await U.query('delete from public.show_ticket_status where user_id = $1', [ALEX])).affectedRows === 0)
})
await asOn(U, 'authenticated', MAL, async () => { ok('a non-member is refused (the show is invisible to them)', await refuses(UP1, 'going', /P0002|Show not found/)) })
await asOn(U, 'anon', null, async () => { ok('anonymous callers cannot execute either function', await refuses(UP1, 'going', /permission denied/)) })

// Rerunning MIG-024 by mistake is refused and harmless.
const afterFingerprint = await fingerprint(U)
let reran = false
try { await U.exec(sql24) } catch (e) { reran = /updated_at/.test(e.message) }
await U.exec('rollback').catch(() => {})
ok('applying MIG-024 a second time fails and leaves the schema exactly as it was', reran && await fingerprint(U) === afterFingerprint)

// -- Upgrade to MIG-025 (DEC-129): the database as it stands after MIG-024 (hosted V2 today), holding resolved question states.
console.log('MIG-025 upgrade of a database holding MIG-021 to MIG-024')
const sql25 = readFileSync(join(chain, MIG25), 'utf8')
const preMig25 = await records(U)
const preMig25Fingerprint = await fingerprint(U)
ok('MIG-025 runs inside one explicit transaction and only after the check, grant and both functions are prepared', /^begin;$/m.test(sql25) && /^commit;$/m.test(sql25) && sql25.indexOf('begin;') < sql25.indexOf('drop constraint') && sql25.lastIndexOf('commit;') > sql25.lastIndexOf('grant execute'))
ok('before MIG-025 a member cannot write the question state and the check rejects reopened',
  await asOn(U, 'authenticated', ALEX, async () => { try { await U.query(`update public.show_ticket_private set question_state = 'answered' where show_id = $1`, [UP2]); return false } catch (e) { return /permission denied/.test(e.message) } }))
let aborted25 = false
try { await U.exec(sql25.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted25 = /division by zero/.test(e.message) }
await U.exec('rollback').catch(() => {})
ok('a failure after the check, grant and both function replacements rolls the whole file back (schema fingerprint and every record unchanged)',
  aborted25 && await fingerprint(U) === preMig25Fingerprint && JSON.stringify(await records(U)) === JSON.stringify(preMig25))
try { await U.exec(sql25); ok(`apply ${MIG25} to the upgraded database`, true) } catch (e) { ok(`apply ${MIG25} to the upgraded database`, false, e.message); throw e }
const postMig25 = await records(U)
ok('the migration rewrites no data: every shared status, private ticket record (answered and dismissed history, providers, access methods, timestamps), RSVP, expense and show is byte for byte unchanged',
  JSON.stringify(postMig25) === JSON.stringify(preMig25) && postMig25.private.length === 6 && postMig25.private.some((r) => r.question_state === 'dismissed') && postMig25.private.every((r) => r.question_state === 'answered' || r.question_state === 'dismissed'))
ok('the question check now allows exactly answered, dismissed and reopened',
  /answered.*dismissed.*reopened/.test((await U.query(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'show_ticket_private_question_check'`)).rows[0].d))
ok('private update grants are the four expected columns, the shared relation is unchanged, and nobody else holds update on the private relation',
  JSON.stringify((await U.query(`select column_name from information_schema.column_privileges where table_schema = 'public' and table_name = 'show_ticket_private' and grantee = 'authenticated' and privilege_type = 'UPDATE' order by 1`)).rows.map((r) => r.column_name)) === '["access_method","provider_override","question_state","updated_at"]' &&
  (await U.query(`select count(*)::int c from information_schema.column_privileges where table_schema = 'public' and table_name = 'show_ticket_private' and grantee in ('PUBLIC', 'anon', 'service_role')`)).rows[0].c === 0 &&
  (await U.query(`select count(*)::int c from pg_policies where schemaname = 'public' and tablename in ('show_ticket_status', 'show_ticket_private')`)).rows[0].c === 7)
await asOn(U, 'authenticated', ALEX, async () => {
  const keep = JSON.stringify((await U.query('select provider_override, access_method, created_at from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP1])).rows)
  await U.query('select public.set_my_rsvp($1, $2)', [UP1, 'going'])
  ok('an existing answered record keeps its state through Going (no reopening without Not Going)', JSON.stringify((await U.query('select question_state from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP1])).rows) === '[{"question_state":"answered"}]')
  await U.query('select public.save_my_ticket($1, $2, $3, null)', [UP1, 'secured', 'axs'])
  await U.query('select public.set_my_rsvp($1, $2)', [UP1, 'not_going'])
  ok('after the upgrade, Not Going on an existing answered record resets the status, reopens the question and preserves provider, access method and creation time',
    (await U.query('select count(*)::int c from public.show_ticket_status where show_id = $1 and user_id = auth.uid()', [UP1])).rows[0].c === 0 &&
    JSON.stringify((await U.query('select question_state from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP1])).rows) === '[{"question_state":"reopened"}]' &&
    JSON.stringify((await U.query('select provider_override, access_method, created_at from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP1])).rows) === keep)
  await U.query('select public.set_my_rsvp($1, $2)', [UP2, 'going'])
  await U.query('select public.set_my_rsvp($1, $2)', [UP2, 'not_going'])
  ok('a dismissed record reopens on Not Going as well and keeps its (empty) details', JSON.stringify((await U.query('select question_state, provider_override, access_method from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP2])).rows) === '[{"question_state":"reopened","provider_override":null,"access_method":null}]')
  await U.query('select public.save_my_ticket($1, $2, $3, null)', [UP1, 'secured', 'axs'])
  ok('answering again resolves the question and keeps the same provider', JSON.stringify((await U.query('select question_state, provider_override from public.show_ticket_private where show_id = $1 and user_id = auth.uid()', [UP1])).rows) === '[{"question_state":"answered","provider_override":"axs"}]')
  ok('Alex expenses are unchanged by every call above', JSON.stringify((await U.query('select * from public.show_costs order by show_id, user_id, category')).rows) === JSON.stringify(preMig25.costs.filter((c) => c.user_id === ALEX)))
})
await asOn(U, 'authenticated', BOB, async () => {
  ok('Bob\'s records are untouched by Alex\'s Not Going calls', JSON.stringify((await U.query('select * from public.show_ticket_private where user_id = auth.uid() order by show_id')).rows) === JSON.stringify(preMig25.private.filter((r) => r.user_id === BOB)))
  ok('Bob cannot change Alex\'s question state', (await U.query(`update public.show_ticket_private set question_state = 'reopened' where user_id = $1`, [ALEX])).affectedRows === 0)
})
await asOn(U, 'authenticated', MAL, async () => {
  ok('a non-member is refused by row-level security and the show check', await refuses(UP1, 'not_going', /P0002|Show not found/))
})
await U.exec('rollback').catch(() => {})
const afterFingerprint25 = await fingerprint(U)
let reran25 = false
try { await U.exec(sql25) ; reran25 = true } catch { reran25 = false }
await U.exec('rollback').catch(() => {})
ok('re-applying MIG-025 is safe: the file is idempotent in effect on the schema', reran25 && await fingerprint(U) === afterFingerprint25)

// -- Upgrade to MIG-028 (DEC-130): the database as it stands after MIG-025 (hosted V2 today), holding real-looking data.
console.log('MIG-028 upgrade of a database holding MIG-021 to MIG-025')
const sql28 = readFileSync(join(chain, MIG28), 'utf8')
const recordsWithoutSeries = async (conn) => {
  const r = await records(conn)
  return JSON.stringify({ ...r, shows: r.shows.map((show) => Object.fromEntries(Object.entries(show).filter(([key]) => key !== 'series_id'))) })
}
const preMig28 = await recordsWithoutSeries(U)
const preMig28Digest = await fingerprint(U, SCHEMA_DIGEST)
ok('MIG-028 runs inside one explicit transaction, creates the table before the column that references it, and commits last',
  /^begin;$/m.test(sql28) && /^commit;$/m.test(sql28) && sql28.indexOf('create table public.show_series') < sql28.indexOf('add column series_id') && sql28.lastIndexOf('commit;') > sql28.lastIndexOf('create policy'))
ok('before MIG-028 neither the table nor the column exists', (await U.query(`select to_regclass('public.show_series') r`)).rows[0].r === null &&
  (await U.query(`select count(*)::int c from information_schema.columns where table_name = 'shows' and column_name = 'series_id'`)).rows[0].c === 0)
let aborted28 = false
try { await U.exec(sql28.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted28 = /division by zero/.test(e.message) }
await U.exec('rollback').catch(() => {})
ok('a failure at the end of MIG-028 rolls the whole file back: no table, no column, no grant, no policy; every record unchanged',
  aborted28 && (await U.query(`select to_regclass('public.show_series') r`)).rows[0].r === null &&
  await fingerprint(U, SCHEMA_DIGEST) === preMig28Digest && await recordsWithoutSeries(U) === preMig28)
try { await U.exec(sql28); ok(`apply ${MIG28} to the upgraded database`, true) } catch (e) { ok(`apply ${MIG28} to the upgraded database`, false, e.message); throw e }
ok('the migration rewrites no data: RSVPs, attendance, expenses, ticket records, badges and every show detail are byte for byte unchanged',
  await recordsWithoutSeries(U) === preMig28)
ok('every existing show starts with no series (nothing is inferred from titles, artists or venues) and no series exists',
  (await U.query('select count(*)::int c from public.shows where series_id is not null')).rows[0].c === 0 && (await U.query('select count(*)::int c from public.show_series')).rows[0].c === 0)
let UPSER
await asOn(U, 'authenticated', ALEX, async () => {
  UPSER = (await U.query(`insert into public.show_series (name) values ('Upgraded series') returning id`)).rows[0].id
  ok('after the upgrade a member creates a series and assigns two existing shows', (await U.query('update public.shows set series_id = $1 where id in ($2, $3)', [UPSER, UP1, PST])).affectedRows === 2)
})
await asOn(U, 'authenticated', BOB, async () => {
  ok('after the upgrade a second member cannot delete the series', (await U.query('delete from public.show_series where id = $1', [UPSER])).affectedRows === 0)
})
ok('assignment changed no record that already existed', await recordsWithoutSeries(U) === preMig28)
await U.exec(`delete from public.show_series where id = '${UPSER}'`)
ok('deleting the series detaches the two shows and removes nothing else',
  (await U.query('select count(*)::int c from public.shows where series_id is not null')).rows[0].c === 0 && await recordsWithoutSeries(U) === preMig28)
await U.exec('rollback').catch(() => {})
const afterMig28Digest = await fingerprint(U, SCHEMA_DIGEST)
let reran28 = true
try { await U.exec(sql28) } catch { reran28 = false }
await U.exec('rollback').catch(() => {})
ok('re-applying MIG-028 fails safely because the table already exists, and leaves the schema exactly as it was', !reran28 && await fingerprint(U, SCHEMA_DIGEST) === afterMig28Digest)

// -- Phase 6, MAINT-01 and Phase 6A (MIG-029, MIG-030, MIG-020, MIG-026) ---------------------------------------------
// Upgrade: the database as hosted V2 holds it today (all eight applied migrations), with synthetic historical records
// covering every normalization rule, then the four new files in order.
console.log('Phase 6 upgrade: artist and venue normalization of historical records')
const SPA = 'trackedAAAAAAAAAAAAAAA', SPB = 'trackedBBBBBBBBBBBBBBB', SPN = 'untrackedNNNNNNNNNNNNN'
const [H1, H2, H3, H4, H5] = ['50000000-0000-0000-0000-0000000000b1', '50000000-0000-0000-0000-0000000000b2', '50000000-0000-0000-0000-0000000000b3',
  '50000000-0000-0000-0000-0000000000b4', '50000000-0000-0000-0000-0000000000b5']
const [TA, TB] = ['60000000-0000-0000-0000-0000000000a1', '60000000-0000-0000-0000-0000000000a2']
const lineupJson = (entries) => `'${JSON.stringify(entries).replace(/'/g, "''")}'::jsonb`
const CUSTOM_IMG = blob('placeholder.jpg')
await U.exec(`
  insert into public.artists (id, artist_name, spotify_id, spotify_url, image_url, is_active) values
    ('${TA}', 'Aurora Lane', '${SPA}', 'https://open.spotify.com/artist/${SPA}', 'https://i.scdn.co/image/a', true),
    ('${TB}', 'Basswave', '${SPB}', 'https://open.spotify.com/artist/${SPB}', null, true);
  insert into public.releases (artist_id, spotify_id, name, release_type, release_date) values
    ('${TA}', 'rel-a', 'Aurora Single', 'single', current_date - 10), ('${TB}', 'rel-b', 'Bass EP', 'ep', current_date - 20);
  insert into public.shows (id, title, date_time, venue, city, time_local, show_artists) values
    ('${H1}', 'Hist One', now() - interval '400 days', 'The Hall', 'Boston', '20:00', ${lineupJson([
      { artist: 'Aurora Lane', position: 'Headliner', spotify_id: SPA, spotify_url: `https://open.spotify.com/artist/${SPA}`, image_url: 'https://i.scdn.co/image/a' },
      { artist: 'DJ Nova', position: 'Support', spotify_id: '', spotify_url: '', image_url: CUSTOM_IMG },
      { artist: 'Untracked Act (old billing)', position: 'Local', spotify_id: SPN, spotify_url: '', image_url: 'https://evil.example/x.png' },
    ])}),
    ('${H2}', 'Hist Two', now() - interval '30 days', '  the   HALL ', 'boston', '21:00', ${lineupJson([
      { artist: 'Aurora Lane (DJ set)', position: 'Headliner', spotify_id: SPA, spotify_url: '', image_url: '' },
      { artist: 'Aurora Lane (DJ set)', position: 'Headliner', spotify_id: SPA, spotify_url: '', image_url: '' },
      { artist: 'DJ Nova', position: 'Support', spotify_id: '', spotify_url: '' },
      { artist: 'Basswave', position: 'Support', spotify_id: '', spotify_url: '' },
      { artist: 'Untracked Act', position: 'Opener', spotify_id: SPN },
      'not an object',
      { position: 'Support', spotify_id: '' },
    ])}),
    ('${H3}', 'Hist Three', now() - interval '20 days', 'The Hall', 'Cambridge', '20:00', '[]'::jsonb),
    ('${H4}', 'Hist Four', now() + interval '20 days', 'TBA', 'Boston', '20:00', ${lineupJson([{ artist: 'Basswave', position: 'Headliner', spotify_id: SPB, spotify_url: '' }])}),
    ('${H5}', 'Hist Five', now() - interval '5 days', 'Royale Boston', 'Boston', '20:00', null);
  insert into public.rsvps (show_id, name, status) values ('${H1}', 'Legacy Fan', 'going');
  insert into public.user_badges (legacy_user_name, badge_key) values ('Legacy Fan', 'first_show');
`)
await asOn(U, 'authenticated', ALEX, async () => {
  await U.query(`insert into public.rsvps (show_id, user_id, status) values ($1, auth.uid(), 'going'), ($2, auth.uid(), 'going')`, [H1, H2])
})
await U.exec(`insert into public.user_badges (user_id, badge_key) values ('${ALEX}', 'first_show'), ('${ALEX}', 'secret_fixture')`)
const phase6Records = async (conn) => JSON.stringify({
  rsvps: (await conn.query('select * from public.rsvps order by id')).rows,
  costs: (await conn.query('select * from public.show_costs order by id')).rows,
  badges: (await conn.query('select * from public.user_badges order by 1, 2, 6')).rows,
  releases: (await conn.query('select * from public.releases order by spotify_id')).rows,
  tickets: [(await conn.query('select * from public.show_ticket_status order by 1, 2')).rows, (await conn.query('select * from public.show_ticket_private order by 1, 2')).rows],
  tracked: (await conn.query('select id, artist_name, spotify_id, spotify_url, image_url, is_active, last_checked, created_at from public.artists order by id')).rows,
  follows: (await conn.query('select * from public.discord_artist_follows order by id')).rows,
  showText: (await conn.query('select id, title, date_time, venue, city, time_local from public.shows order by id')).rows,
})
// The JSON with the additive artist_id key removed must equal the original JSON exactly.
const stripArtistIds = (value) => Array.isArray(value) ? value.map((e) => (e && typeof e === 'object') ? Object.fromEntries(Object.entries(e).filter(([k]) => k !== 'artist_id')) : e) : value
const showJson = async (conn) => (await conn.query('select id, show_artists from public.shows order by id')).rows
const preP6 = await phase6Records(U)
const preJson = await showJson(U)
const preP6Digest = await fingerprint(U, SCHEMA_DIGEST)
const p6Sql = PHASE6.map((f) => readFileSync(join(chain, f), 'utf8'))
ok('each Phase 6 file is one explicit transaction (begin first, commit last)', p6Sql.every((sql) => /^begin;$/m.test(sql) && /^commit;$/m.test(sql) && sql.lastIndexOf('commit;') > sql.lastIndexOf('create')))
let abortedP6 = false
try { await U.exec(p6Sql[0].replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { abortedP6 = /division by zero/.test(e.message) }
await U.exec('rollback').catch(() => {})
ok('a failure at the end of the artist migration (after normalization) rolls everything back: no identity, lineup row, JSON change or trigger change',
  abortedP6 && await fingerprint(U, SCHEMA_DIGEST) === preP6Digest && await phase6Records(U) === preP6 && JSON.stringify(await showJson(U)) === JSON.stringify(preJson))
for (const [i, file] of PHASE6.entries()) {
  try { await U.exec(p6Sql[i]); ok(`apply ${file} to the upgraded database (eight applied migrations plus historical data)`, true) }
  catch (e) { ok(`apply ${file} to the upgraded database (eight applied migrations plus historical data)`, false, e.message); throw e }
}
const postP6 = JSON.parse(await phase6Records(U)), prevP6 = JSON.parse(preP6)
ok('no RSVP, expense, badge, release, ticket record, Discord follow or show text changed; tracked artists keep identity, tracking and release history',
  JSON.stringify({ ...postP6, tracked: postP6.tracked.filter((a) => [TA, TB].includes(a.id)) }) === JSON.stringify({ ...prevP6, tracked: prevP6.tracked }))
const postJson = await showJson(U)
ok('show_artists keeps every original billing name, position, field and order; the only change is an artist_id key on linked elements',
  JSON.stringify(postJson.map((r) => ({ ...r, show_artists: stripArtistIds(r.show_artists) }))) === JSON.stringify(preJson))
const lineup = (await U.query('select l.show_id, l.slot, l.billed_name, l.billing, l.artist_id, a.spotify_id from public.show_lineup l left join public.artists a on a.id = l.artist_id order by l.show_id, l.slot')).rows
const created = (await U.query(`select * from public.artists where spotify_id = '${SPN}'`)).rows
ok('a Spotify ID with no identity gets exactly one identity, untracked, named after its most recent billing, with a canonical Spotify URL and no untrusted artwork, and no Discord follow',
  created.length === 1 && created[0].is_active === false && created[0].artist_name === 'Untracked Act' && created[0].spotify_url === `https://open.spotify.com/artist/${SPN}` && created[0].image_url === null &&
  (await U.query('select count(*)::int c from public.discord_artist_follows where artist_id = $1', [created[0].id])).rows[0].c === 0)
ok('entries are linked only by exact Spotify ID: both Aurora Lane billings (including a duplicate on one show) link to the tracked identity and keep their own billed names',
  lineup.filter((l) => l.artist_id === TA).map((l) => l.billed_name).join('|') === 'Aurora Lane|Aurora Lane (DJ set)|Aurora Lane (DJ set)')
ok('entries without a Spotify ID are never matched by name: both DJ Nova entries and the "Basswave" custom entry (same name as a tracked artist) stay unresolved',
  lineup.filter((l) => l.artist_id === null).map((l) => l.billed_name).sort().join('|') === 'Basswave|DJ Nova|DJ Nova')
ok('an unknown historical position is kept as text in the JSON and stored as NULL billing; malformed elements get no row and are left in the JSON',
  lineup.find((l) => l.billed_name === 'Untracked Act')?.billing === null && lineup.filter((l) => l.show_id === H2).map((l) => l.slot).join() === '0,1,2,3,4' &&
  postJson.find((r) => r.id === H2).show_artists.length === 7)
ok('a show with an empty or NULL lineup gets no rows; the upcoming tracked headliner links', lineup.filter((l) => l.show_id === H3 || l.show_id === H5).length === 0 && lineup.find((l) => l.show_id === H4)?.artist_id === TB)
const venues = (await U.query('select v.name, v.city, count(s.id)::int shows from public.venues v left join public.shows s on s.venue_id = v.id group by v.id order by v.city, v.name')).rows
ok('venues group by venue text AND city, ignoring case and spacing; the same name in another city is another venue; the newest spelling names the group',
  JSON.stringify(venues.map((v) => [v.name, v.city, v.shows]).sort()) === JSON.stringify([['Royale Boston', 'Boston', 1], ['The Hall', 'Cambridge', 1], ['V', 'Boston', 4], ['the HALL', 'boston', 2]]),
  JSON.stringify(venues))
ok('placeholder venue text (TBA) is never turned into a venue: that show stays unresolved', (await U.query('select venue_id from public.shows where id = $1', [H4])).rows[0].venue_id === null)
ok('existing members have no username after the upgrade (onboarding asks them) and no bio', (await U.query('select count(*)::int c from public.profiles where username is not null or bio is not null')).rows[0].c === 0)
const legacyCandidates = (await U.query(`select l.billed_name from public.show_lineup l where l.artist_id is null and exists (select 1 from public.artists a where lower(a.artist_name) = lower(l.billed_name))`)).rows
ok('the reconciliation report lists unresolved entries that share a name with an identity for manual review (Basswave), without linking them', legacyCandidates.map((r) => r.billed_name).join() === 'Basswave')

console.log('Artist identities (MIG-029)')
const LN = '70000000-0000-0000-0000-0000000000c1'
await db.exec(`insert into public.shows (id, title, date_time, venue, city, time_local) values ('${LN}', 'Lineup Show', now() + interval '40 days', 'Lineup Venue', 'Boston', '20:00')`)
let localArtist, spotifyIdentity
spotifyIdentity = (await q(`insert into public.artists (artist_name, spotify_id, spotify_url, image_url, is_active) values ('Spotify Act', 'spotifyActAAAAAAAAAAAA', 'https://open.spotify.com/artist/spotifyActAAAAAAAAAAAA', 'https://i.scdn.co/image/x', false) returning id`))[0]
await as('authenticated', ALEX, async () => {
  localArtist = (await q(`insert into public.artists (artist_name, disambiguation, is_active) values ('DJ Local', 'Boston', false) returning id, spotify_id, is_active`))[0]
  ok('a member creates an identity without a Spotify profile, untracked', localArtist.spotify_id === null && localArtist.is_active === false)
  await q(`insert into public.artists (artist_name, disambiguation, is_active) values ('DJ Local', 'Providence', false)`)
  ok('two identities may share a name (told apart by the optional note)', (await q(`select count(*)::int c from public.artists where artist_name = 'DJ Local'`))[0].c === 2)
  await expectError('a member cannot create a tracked identity', `insert into public.artists (artist_name, is_active) values ('Tracked', true)`, /row-level security/)
  await expectError('omitting is_active (default true, tracked) is refused for members', `insert into public.artists (artist_name) values ('Default')`, /row-level security/)
  await expectError('a member cannot change tracking', `update public.artists set is_active = true where id = '${localArtist.id}'`, /permission denied/)
  await expectError('a member cannot delete an identity directly', `delete from public.artists where id = '${localArtist.id}'`, /permission denied/)
  await expectError('a member cannot write a Spotify ID without its matching link (MIG-053, MIG-081 allows only a complete link or replacement; the format checks are exercised as an administrator in the WP-02 module)', `update public.artists set spotify_id = '../me/x' where id = '${localArtist.id}'`, /Only administrators can link/)
  await expectError('a member cannot write a Spotify link without its matching ID (MIG-053, MIG-081)', `update public.artists set spotify_url = 'https://evil.example/artist' where id = '${localArtist.id}'`, /Only administrators can link/)
  await expectError('artwork from an untrusted host is refused', `update public.artists set image_url = 'https://evil.example/a.png' where id = '${localArtist.id}'`, /artists_image_url_trusted/)
  await expectError('a blank name is refused', `update public.artists set artist_name = '  ' where id = '${localArtist.id}'`, /artists_name_length/)
  await db.exec(`update public.artists set artist_name = 'DJ Local (renamed)', image_url = '${blob('artist.png')}' where id = '${localArtist.id}'`)
  ok('a member renames an identity and adds artwork from the trusted store', (await q(`select artist_name from public.artists where id = '${localArtist.id}'`))[0].artist_name === 'DJ Local (renamed)')
  await expectError('a member cannot clear a Spotify ID (MIG-053, unchanged by MIG-081; a tracked artist also cannot lose it: checked as an administrator in the WP-02 module)', `update public.artists set spotify_id = null where id = '${A1}'`, /Only administrators can link/)

  const saved = (await q(`select public.set_show_lineup('${LN}', $1::jsonb) r`, [JSON.stringify([
    { name: 'Headline Billing', position: 'Headliner', artist_id: spotifyIdentity.id },
    { name: 'DJ Local', position: 'Local', artist_id: localArtist.id },
    { name: 'Unknown Opener', position: 'Support', artist_id: null, spotify_url: 'https://evil.example/x', image_url: 'https://evil.example/x.png', spotify_id: 'bad' },
    { name: 'Kept Custom', position: 'Support', image_url: CUSTOM_IMG },
  ])]))[0].r
  const rows = await q(`select slot, billed_name, billing, artist_id from public.show_lineup where show_id = '${LN}' order by slot`)
  ok('set_show_lineup writes the lineup rows and the JSON in one call, in order, with billed names kept as entered',
    rows.map((r) => `${r.slot}:${r.billed_name}:${r.billing}:${r.artist_id ?? '-'}`).join('|') === `0:Headline Billing:Headliner:${spotifyIdentity.id}|1:DJ Local:Local:${localArtist.id}|2:Unknown Opener:Support:-|3:Kept Custom:Support:-` &&
    JSON.stringify((await q(`select show_artists from public.shows where id = '${LN}'`))[0].show_artists) === JSON.stringify(saved))
  ok('linked JSON elements take Spotify fields and artwork from the identity; unresolved ones keep only trusted values',
    saved[0].artist_id === spotifyIdentity.id && saved[0].spotify_id === 'spotifyActAAAAAAAAAAAA' && saved[0].image_url === 'https://i.scdn.co/image/x' &&
    saved[1].spotify_id === '' && saved[1].image_url === blob('artist.png') &&
    saved[2].spotify_url === '' && saved[2].spotify_id === '' && !('image_url' in saved[2]) && !('artist_id' in saved[2]) && saved[3].image_url === CUSTOM_IMG)
  await expectError('an unknown position is refused', `select public.set_show_lineup('${LN}', '[{"name":"X","position":"Opener"}]', (select lineup_revision from public.shows where id = '${LN}'))`, /billing position/)
  await expectError('a missing artist is refused (no dead link)', `select public.set_show_lineup('${LN}', '[{"name":"X","position":"Support","artist_id":"00000000-0000-4000-8000-000000000999"}]', (select lineup_revision from public.shows where id = '${LN}'))`, /no longer exists/)
  await expectError('a lineup of more than 200 is refused', `select public.set_show_lineup('${LN}', '${JSON.stringify(Array.from({ length: 201 }, (_, i) => ({ name: 'A' + i, position: 'Support' })))}')`, /at most 200/)
  await expectError('a missing show is refused', `select public.set_show_lineup('00000000-0000-4000-8000-000000000998', '[]')`, /Show not found/)
  ok('a refused save changes nothing (atomic)', (await q(`select count(*)::int c from public.show_lineup where show_id = '${LN}'`))[0].c === 4)
})
await as('authenticated', MAL, async () => {
  await expectError('a profile-less account cannot save a lineup', `select public.set_show_lineup('${LN}', '[]')`, /Only members/)
  ok('a profile-less account reads no lineup or identity', (await q('select count(*)::int c from public.show_lineup'))[0].c === 0 && (await q('select count(*)::int c from public.artists'))[0].c === 0)
})
await as('anon', null, async () => {
  await expectError('anonymous callers cannot read lineups', 'select * from public.show_lineup', /permission denied/)
  await expectError('anonymous callers cannot read artists', 'select * from public.artists', /permission denied/)
  await expectError('anonymous callers cannot save a lineup', `select public.set_show_lineup('${LN}', '[]')`, /permission denied/)
  await expectError('anonymous callers cannot delete an artist', `select public.delete_unused_artist('${localArtist.id}')`, /permission denied/)
})
ok('creating an untracked identity with a Spotify ID adds no Discord follow (tracking is separate)', (await q(`select count(*)::int c from public.discord_artist_follows where artist_id = '${spotifyIdentity.id}'`))[0].c === 0)
const unused = (await q(`insert into public.artists (artist_name, is_active) values ('Unused Identity', false) returning id`))[0].id
await as('authenticated', ALEX, async () => {
  await expectError('a member cannot delete even an unused identity', `select public.delete_unused_artist('${unused}')`, /^This needs a permission you do not have\.$/)
})
await as('authenticated', ADMIN, async () => {
  await expectError('an administrator cannot delete an identity on a lineup', `select public.delete_unused_artist('${localArtist.id}')`, /on a show lineup/)
  await expectError('an administrator cannot delete a tracked identity', `select public.delete_unused_artist('${A1}')`, /tracked/)
  await expectError('a missing identity is reported as such', `select public.delete_unused_artist('00000000-0000-4000-8000-000000000997')`, /not found/)
})
await db.exec(`insert into public.releases (artist_id, spotify_id, name, release_date) values ('${unused}', 'rel-unused', 'R', current_date)`)
await as('authenticated', ADMIN, async () => {
  await expectError('an administrator cannot delete an identity with release history', `select public.delete_unused_artist('${unused}')`, /release history/)
})
await db.exec(`delete from public.releases where spotify_id = 'rel-unused'; insert into public.merch_items (user_id, artist_name, artist_id, name) values ('${BOB}', 'Unused Identity', '${unused}', 'Private Shirt')`)
await as('authenticated', ADMIN, async () => {
  await expectError('an administrator cannot delete an identity referenced by another member\'s private merchandise (which they cannot read)', `select public.delete_unused_artist('${unused}')`, /Merchandise/)
})
await db.exec(`delete from public.merch_items where name = 'Private Shirt'; insert into public.user_artists (user_id, artist_id) values ('${BOB}', '${unused}')`)
await as('authenticated', ADMIN, async () => {
  await expectError('an administrator cannot delete an identity members follow', `select public.delete_unused_artist('${unused}')`, /follow/)
})
await db.exec(`delete from public.user_artists where artist_id = '${unused}'`)
await as('authenticated', ADMIN, async () => {
  await q(`select public.delete_unused_artist('${unused}')`)
  ok('an administrator deletes an unused identity', (await q(`select count(*)::int c from public.artists where id = '${unused}'`))[0].c === 0)
})
ok('SECURITY DEFINER among these: delete_unused_artist, member_badges and the single lineup writer (MIG-034)',
  JSON.stringify((await q(`select p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef and p.proname in ('delete_unused_artist', 'member_badges', 'set_show_lineup', 'set_my_username', 'save_show') order by 1`)).map((r) => r.proname)) === '["delete_unused_artist","member_badges","set_show_lineup"]')

console.log('Venue identities (MIG-030)')
let venue
await as('authenticated', ALEX, async () => {
  venue = (await q(`insert into public.venues (name, city, address) values ('The Room', 'Boston', '1 Main St') returning id`))[0].id
  await q(`insert into public.venues (name, city) values ('The Room', 'Boston')`)
  ok('a member creates venues; two may share a name and city', (await q(`select count(*)::int c from public.venues where name = 'The Room'`))[0].c === 2)
  await db.exec(`update public.shows set venue_id = '${venue}', venue = 'The Room', city = 'Boston' where id = '${LN}'`)
  await db.exec(`update public.venues set name = 'The Room (renamed)' where id = '${venue}'`)
  ok('renaming a venue keeps the show\'s historical venue text', (await q(`select venue from public.shows where id = '${LN}'`))[0].venue === 'The Room')
  await expectError('venue artwork must be in the trusted store', `update public.venues set image_url = 'https://evil.example/v.png' where id = '${venue}'`, /venues_image_url_trusted/)
  await expectError('a member cannot delete a venue from the table', `delete from public.venues where id = '${venue}'`, /permission denied/)
})
await as('authenticated', ADMIN, async () => {
  await expectError('nor can an administrator (MIG-176)', `delete from public.venues where id = '${venue}'`, /permission denied/)
  ok('an administrator cannot delete a venue a show references', (await q(`select public.delete_unused_venue('${venue}') r`))[0].r === 'in_use')
  ok('an administrator deletes an unused venue', (await q(`select public.delete_unused_venue((select id from public.venues where name = 'The Room' and id <> '${venue}')) r`))[0].r === 'deleted')
})
await as('anon', null, async () => { await expectError('anonymous callers cannot read venues', 'select * from public.venues', /permission denied/) })

console.log('Atomic show save (save_show, B-54)')
const saveShowSql = (id, show, lineup) => [`select * from public.save_show(${id ? `'${id}'` : 'null'}, $1::jsonb, $2::jsonb, ${id ? `(select lineup_revision from public.shows where id = '${id}')` : 'null'})`, [JSON.stringify(show), lineup === null ? null : JSON.stringify(lineup)]]
const runSave = (id, show, lineup) => q(...saveShowSql(id, show, lineup))
const expectSaveError = async (name, id, show, lineup, re) => {
  try { await runSave(id, show, lineup); ok(name, false, '(no error)') }
  catch (e) { ok(name, re.test(e.message), e.message) }
}
const GHOST = '00000000-0000-4000-8000-000000000996'
const baseShow = { title: 'Atomic Show', date_time: '2031-03-01T01:00:00Z', time_local: '20:00', venue: 'The Room', city: 'Boston', notes: 'n1' }
let atomic, saveSeries
await as('authenticated', ALEX, async () => {
  saveSeries = (await q(`insert into public.show_series (name) values ('Save Series') returning id`))[0].id
  atomic = (await runSave(null, { ...baseShow, series_id: saveSeries, venue_id: venue }, [
    { name: 'Billed Headliner', position: 'Headliner', artist_id: spotifyIdentity.id },
    { name: 'Opener Text', position: 'Support' },
  ]))[0]
  const atomicLineup = await q(`select slot, billed_name, billing, artist_id from public.show_lineup where show_id = '${atomic.id}' order by slot`)
  ok('save_show creates the show and its lineup in one call and returns the saved row',
    atomic.title === 'Atomic Show' && atomic.series_id === saveSeries && atomic.venue_id === venue && atomic.city === 'Boston' &&
    atomicLineup.map((r) => `${r.slot}:${r.billed_name}:${r.billing}:${r.artist_id ?? '-'}`).join('|') === `0:Billed Headliner:Headliner:${spotifyIdentity.id}|1:Opener Text:Support:-` &&
    atomic.show_artists.length === 2 && atomic.show_artists[0].artist === 'Billed Headliner' && atomic.show_artists[0].artist_id === spotifyIdentity.id)
  const noLineup = (await runSave(null, { ...baseShow, title: 'No Lineup Show' }, null))[0]
  ok('a new show saved without a lineup starts with none (and the column defaults apply)',
    JSON.stringify(noLineup.show_artists) === '[]' && noLineup.series_id === null && noLineup.venue_id === null &&
    (await q(`select count(*)::int c from public.show_lineup where show_id = '${noLineup.id}'`))[0].c === 0)
  const edited = (await runSave(atomic.id, { title: 'Atomic Show (edited)', notes: null }, null))[0]
  ok('an edit writes only the keys it names: series, venue link, other fields and the lineup stay as they were',
    edited.title === 'Atomic Show (edited)' && edited.notes === null && edited.series_id === saveSeries && edited.venue_id === venue &&
    edited.time_local === '20:00' && edited.show_artists.length === 2 &&
    (await q(`select count(*)::int c from public.show_lineup where show_id = '${atomic.id}'`))[0].c === 2)
  await expectSaveError('a member’s edit that would change the group is refused (MIG-143)', atomic.id, { title: 'Must Not Stick', series_id: null }, null, /Only administrators can change the group/)
})
await as('authenticated', ADMIN, async () => {
  const unlinked = (await runSave(atomic.id, { series_id: null, venue_id: null }, []))[0]
  ok('an edit that names series_id and venue_id as null clears them, and an empty lineup clears the lineup',
    unlinked.series_id === null && unlinked.venue_id === null && unlinked.venue === 'The Room' && JSON.stringify(unlinked.show_artists) === '[]' &&
    (await q(`select count(*)::int c from public.show_lineup where show_id = '${atomic.id}'`))[0].c === 0)
  await runSave(atomic.id, { series_id: saveSeries, venue_id: venue }, [{ name: 'Billed Headliner', position: 'Headliner', artist_id: spotifyIdentity.id }])
  await expectSaveError('an edit linking a deleted series is refused', atomic.id, { title: 'Must Not Stick', series_id: GHOST }, [], /series_id_fkey/)
})
await as('authenticated', ALEX, async () => {
  const before = JSON.stringify(await q(`select * from public.shows where id = '${atomic.id}'`)) + JSON.stringify(await q(`select * from public.show_lineup where show_id = '${atomic.id}' order by slot`))
  const unchanged = async () => JSON.stringify(await q(`select * from public.shows where id = '${atomic.id}'`)) + JSON.stringify(await q(`select * from public.show_lineup where show_id = '${atomic.id}' order by slot`)) === before
  await expectSaveError('an edit with an invalid lineup position is refused', atomic.id, { title: 'Must Not Stick' }, [{ name: 'X', position: 'Opener' }], /billing position/)
  ok('... and the show details in the same call are rolled back', await unchanged())
  await expectSaveError('an edit whose lineup links a deleted artist is refused', atomic.id, { title: 'Must Not Stick' }, [{ name: 'X', position: 'Support', artist_id: GHOST }], /no longer exists/)
  ok('... and nothing of the edit is kept', await unchanged())
  await expectSaveError('an edit with a lineup of more than 200 is refused', atomic.id, { title: 'Must Not Stick' }, Array.from({ length: 201 }, (_, i) => ({ name: 'A' + i, position: 'Support' })), /at most 200/)
  await expectSaveError('an edit linking a deleted venue is refused', atomic.id, { title: 'Must Not Stick', venue_id: GHOST }, [], /shows_venue_id_fkey/)
  await expectSaveError('an edit with an invalid date is refused', atomic.id, { title: 'Must Not Stick', date_time: 'not a date' }, [], /invalid input syntax/)
  ok('... and every refused edit left the show and its lineup exactly as they were', await unchanged())
  const countAtomic = async () => (await q(`select count(*)::int c from public.shows where title = 'Never Created'`))[0].c
  await expectSaveError('a new show with an invalid lineup is refused', null, { ...baseShow, title: 'Never Created' }, [{ name: '', position: 'Support' }], /name/)
  await expectSaveError('a new show whose lineup links a deleted artist is refused', null, { ...baseShow, title: 'Never Created' }, [{ name: 'X', position: 'Support', artist_id: GHOST }], /no longer exists/)
  await expectSaveError('a new show linking a deleted venue is refused', null, { ...baseShow, title: 'Never Created', venue_id: GHOST }, [], /shows_venue_id_fkey/)
  await expectSaveError('a new show in a deleted series is refused', null, { ...baseShow, title: 'Never Created', series_id: GHOST }, [], /series_id_fkey/)
  ok('... and no refused create left a show behind (no show without its lineup)', (await countAtomic()) === 0)
  await expectSaveError('a new show without a title is refused', null, { date_time: '2031-03-01T01:00:00Z', venue: 'V' }, null, /null value|not-null/)
  await expectSaveError('a field outside the show allowlist is refused (the lineup never travels in p_show)', atomic.id, { show_artists: [] }, null, /Unknown show field: show_artists/)
  await expectSaveError('a field members cannot write is refused by name, never written', atomic.id, { id: GHOST }, null, /Unknown show field: id/)
  await expectSaveError('show details that are not an object are refused', atomic.id, [], null, /must be an object/)
  await expectSaveError('a missing show is reported as such', GHOST, { title: 'Ghost' }, null, /Show not found/)
  ok('... and a refused edit of a missing show creates nothing', (await q(`select count(*)::int c from public.shows where id = '${GHOST}' or title = 'Ghost'`))[0].c === 0)
})
await as('authenticated', MAL, async () => {
  await expectSaveError('a profile-less account cannot create a show', null, baseShow, null, /Only members/)
  await expectSaveError('a profile-less account cannot edit a show', atomic.id, { title: 'Hijack' }, null, /Only members/)
})
await as('anon', null, async () => {
  await expectSaveError('anonymous callers cannot save a show', null, baseShow, null, /permission denied/)
})
ok('after the refused calls the show is unchanged and no other show was created',
  (await q(`select title from public.shows where id = '${atomic.id}'`))[0].title === 'Atomic Show (edited)' &&
  (await q(`select count(*)::int c from public.shows where title in ('Hijack', 'Atomic Show') and id <> '${atomic.id}'`))[0].c === 0)
const saveShowDef = (await q(`select p.prosecdef, p.proconfig, p.proacl::text acl from pg_proc p where p.oid = 'public.save_show(uuid, jsonb, jsonb, integer)'::regprocedure`))[0]
ok('save_show is SECURITY INVOKER with an empty search_path, executable by authenticated only',
  saveShowDef.prosecdef === false && JSON.stringify(saveShowDef.proconfig) === '["search_path=\\"\\""]' &&
  /authenticated=X/.test(saveShowDef.acl) && !/(^|[{,])=X/.test(saveShowDef.acl) && !/anon=/.test(saveShowDef.acl) && !/service_role=/.test(saveShowDef.acl),
  JSON.stringify(saveShowDef))

console.log('Usernames (MIG-020)')
const setName = (name) => q('select public.set_my_username($1) u', [name])
await as('authenticated', ALEX, async () => {
  ok('a member chooses a username; input is trimmed and lower-cased', (await setName('  Alex_V2 '))[0].u === 'alex_v2' && (await q(`select username from public.profiles where id = '${ALEX}'`))[0].username === 'alex_v2')
  for (const [bad, why] of [['ab', 'too short'], ['a'.repeat(25), 'too long'], ['alex v2', 'whitespace'], ['alex-v2', 'hyphen'], ['álex', 'non-ASCII'], ['', 'empty']]) {
    await expectError(`a username that is ${why} is refused`, `select public.set_my_username('${bad}')`, /3 to 24/)
  }
  await expectError('a reserved name is refused (any case)', `select public.set_my_username('Admin')`, /reserved/)
  await expectError('the reserved list is enforced on direct writes too', `insert into public.member_usernames (username, user_id, claim_number) values ('support', '${ALEX}', 5)`, /member_usernames_not_reserved/)
  await expectError('a malformed name is refused on direct writes', `insert into public.member_usernames (username, user_id, claim_number) values ('UPPER', '${ALEX}', 5)`, /member_usernames_format/)
  await expectError('a member cannot claim a name for another account', `insert into public.member_usernames (username, user_id, claim_number) values ('for_bob', '${BOB}', 1)`, /row-level security/)
  await expectError('a member cannot point their profile at a name they do not own', `update public.profiles set username = 'nobody_owns' where id = '${ALEX}'`, /profiles_username_owned/)
  ok('changing the username keeps the previous one reserved for the same account', (await setName('alex_new'))[0].u === 'alex_new' &&
    JSON.stringify((await q(`select username from public.member_usernames where user_id = '${ALEX}' order by claim_number`)).map((r) => r.username)) === '["alex_v2","alex_new"]')
  ok('switching back to a previous own username reuses it without a new claim', (await setName('alex_v2'))[0].u === 'alex_v2' && (await q(`select count(*)::int c from public.member_usernames where user_id = '${ALEX}'`))[0].c === 2)
})
await as('authenticated', BOB, async () => {
  await expectError('another member cannot take a current username, in any case', `select public.set_my_username('ALEX_V2')`, /taken/)
  await expectError('another member cannot take a previous username (old links never reach someone else)', `select public.set_my_username('alex_new')`, /taken/)
  for (let i = 1; i <= 10; i++) await setName(`bob_${i}`)
  await expectError('an account may hold at most 10 usernames', `select public.set_my_username('bob_11')`, /limit of 10/)
  ok('a refused change leaves the current username', (await q(`select username from public.profiles where id = '${BOB}'`))[0].username === 'bob_10')
  ok('members read the registry (username, account id and claim only)', JSON.stringify(Object.keys((await q('select username, user_id, claim_number, claimed_at from public.member_usernames limit 1'))[0]).sort()) === '["claim_number","claimed_at","user_id","username"]')
  await expectError('the registry does not show members when an account was removed (retired_at is not granted, MIG-059)', 'select retired_at from public.member_usernames', /permission denied/)
})
await as('authenticated', MAL, async () => {
  await expectError('a profile-less account cannot choose a username', `select public.set_my_username('mallory')`, /Only members/)
  ok('a profile-less account reads no usernames', (await q('select count(*)::int c from public.member_usernames'))[0].c === 0)
})
await as('anon', null, async () => {
  await expectError('anonymous callers cannot read or probe usernames', 'select * from public.member_usernames', /permission denied/)
  await expectError('anonymous callers cannot set a username', `select public.set_my_username('anon_user')`, /permission denied/)
})
ok('the account UUID stays the owner key: no ownership table references a username', (await q(`select count(*)::int c from information_schema.columns where table_schema = 'public' and column_name = 'username' and table_name not in ('profiles', 'member_usernames')`))[0].c === 0)

console.log('Member profiles: biography and badge projection (MIG-026, revised by MIG-031)')
const PROJECTION_COLUMNS = ['badge_key', 'scope_year', 'secret_description', 'secret_image_url', 'secret_kind', 'secret_name', 'unlocked_at']
await as('authenticated', ALEX, async () => {
  await db.exec(`update public.profiles set bio = 'Front row since 2019.' where id = '${ALEX}'`)
  ok('the owner writes a biography', (await q(`select bio from public.profiles where id = '${ALEX}'`))[0].bio === 'Front row since 2019.')
  await expectError('a biography over 280 characters is refused', `update public.profiles set bio = '${'x'.repeat(281)}' where id = '${ALEX}'`, /profiles_bio_length/)
  await expectError('control characters are refused in a biography', `update public.profiles set bio = E'bad\\x07bell' where id = '${ALEX}'`, /profiles_bio_length/)
  ok('a member cannot write another member\'s biography (0 rows)', (await q(`update public.profiles set bio = 'hijack' where id = '${BOB}' returning id`)).length === 0)
  // V2.1 Task 8: optional pronouns, free text in the member's own words (profiles_pronouns_format, 1 to 50 characters, one line).
  ok('a member who never added pronouns has none', (await q(`select pronouns from public.profiles where id = '${ALEX}'`))[0].pronouns === null)
  for (const value of ['he/him', 'They/Them/Theirs', 'she/they', 'ze/zir ✦', 'elle/le (por favor)', 'ça/lui', 'он/его', '彼/彼の', 'he / him,  she', '😀'.repeat(50), 'x'.repeat(50)]) {
    await db.query('update public.profiles set pronouns = $2 where id = $1', [ALEX, value])
    ok(`pronouns are kept exactly as typed: ${value.slice(0, 30)}`, (await q(`select pronouns from public.profiles where id = '${ALEX}'`))[0].pronouns === value)
  }
  await expectError('pronouns over 50 characters are refused', `update public.profiles set pronouns = '${'x'.repeat(51)}' where id = '${ALEX}'`, /profiles_pronouns_format/)
  await expectError('51 emoji are refused: the limit counts characters, not bytes', `update public.profiles set pronouns = '${'😀'.repeat(51)}' where id = '${ALEX}'`, /profiles_pronouns_format/)
  for (const [what, literal] of [['a control character', "E'he\\x07him'"], ['a line break', "E'he/him\\nthey/them'"], ['a carriage return', "E'he\\rhim'"], ['a tab', "E'he\\thim'"],
    ['a line separator', "E'he\\u2028him'"], ['a paragraph separator', "E'he\\u2029him'"], ['a C1 control', "E'he\\u0085him'"], ['a delete character', "E'he\\x7fhim'"],
    ['a leading space', "' he/him'"], ['a trailing space', "'he/him '"], ['an empty string (the application sends null)', "''"], ['only spaces', "'   '"]]) {
    await expectError(`pronouns with ${what} are refused`, `update public.profiles set pronouns = ${literal} where id = '${ALEX}'`, /profiles_pronouns_format/)
  }
  ok('the refused values left the last good value in place', (await q(`select pronouns from public.profiles where id = '${ALEX}'`))[0].pronouns === 'x'.repeat(50))
  await db.exec(`update public.profiles set pronouns = 'they/them' where id = '${ALEX}'`)
  ok('a member cannot write another member\'s pronouns (0 rows)', (await q(`update public.profiles set pronouns = 'hijack' where id = '${BOB}' returning id`)).length === 0)
  await db.exec(`update public.profiles set pronouns = null where id = '${ALEX}'`)
  ok('a member can remove their pronouns entirely', (await q(`select pronouns from public.profiles where id = '${ALEX}'`))[0].pronouns === null)
})
await as('anon', null, async () => {
  await expectError('anonymous callers cannot write pronouns', `update public.profiles set pronouns = 'he/him'`, /permission denied/)
})
await db.exec(`insert into public.user_badges (user_id, badge_key, scope_year, metadata) values
  ('${BOB}', 'shows_5', null, '{"private":"x"}'), ('${BOB}', 'weekend_warrior', 2025, null), ('${BOB}', 'merch_whale', null, null),
  ('${BOB}', 'merch_big_spender', null, null), ('${BOB}', 'merch_10', null, null), ('${BOB}', 'secret_merch_fixture', null, null)`)
await as('authenticated', ALEX, async () => {
  const shown = await q(`select * from public.member_badges('${BOB}')`)
  ok('another member sees only earned registry badges: key, year and date, never metadata (the secret columns are empty for registry badges, MIG-031)',
    JSON.stringify(shown.map((b) => b.badge_key).sort()) === '["first_show","merch_10","shows_5","weekend_warrior"]' &&
    shown.every((b) => JSON.stringify(Object.keys(b).sort()) === JSON.stringify(PROJECTION_COLUMNS) && b.secret_kind === null && b.secret_name === null && b.secret_image_url === null))
  ok('spend-threshold badges are never projected, and an earned secret key whose definition does not exist projects nothing', shown.every((b) => !/^secret|merch_whale|merch_big_spender/.test(b.badge_key)))
  ok('the projection does not open user_badges: direct reads of another member stay empty (MIG-019)', (await q(`select count(*)::int c from public.user_badges where user_id = '${BOB}'`))[0].c === 0)
  ok('unclaimed legacy rows and unknown accounts project nothing', (await q(`select count(*)::int c from public.member_badges('00000000-0000-4000-8000-000000000996')`))[0].c === 0)
})
await as('authenticated', MAL, async () => {
  ok('a profile-less account gets no badges from the projection', (await q(`select count(*)::int c from public.member_badges('${BOB}')`))[0].c === 0)
})
await as('anon', null, async () => {
  await expectError('anonymous callers cannot call the badge projection', `select * from public.member_badges('${BOB}')`, /permission denied/)
})
// MAINT-12 replaced lib/badge-definitions.ts with lib/achievements/catalogue.ts and MIG-040's private.badge_registry().
// The applied allowlists stay as they were; the guard now checks that MIG-031 kept MIG-026's list and that MIG-040
// classifies every key either list ever projected, with the spend-threshold badges still never projected.
const allowlistOf = (file) => [...readFileSync(join(chain, file), 'utf8').match(/any \(array\[([\s\S]*?)\]::text\[\]\)/)[1].matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).sort()
const registryRows = [...readFileSync(join(chain, BADGE_REDESIGN), 'utf8').matchAll(/\('([a-z0-9_]+)', '(active|superseded|retired)', '[a-z0-9_]+', (?:'(?:lifetime|year)'|null)\)/g)].map((m) => [m[1], m[2]])
const registryStatus = new Map(registryRows)
const projected = allowlistOf(PHASE6[3])
ok('MIG-040 registry: 59 active, 3 superseded and 7 retired keys, each listed once', registryRows.length === 69 && registryStatus.size === 69 &&
  ['active', 'superseded', 'retired'].map((s) => registryRows.filter(([, status]) => status === s).length).join() === '59,3,7')
ok('every key the MIG-026 projection allowlist names is classified by the MIG-040 registry (drift guard)', projected.every((key) => registryStatus.has(key)), projected.filter((key) => !registryStatus.has(key)).join())
ok('the spend-threshold badges were never projected, and MIG-040 retires them', !projected.some((key) => ['merch_big_spender', 'merch_whale'].includes(key)) &&
  registryStatus.get('merch_big_spender') === 'retired' && registryStatus.get('merch_whale') === 'retired')
ok('MIG-031 keeps the same registry allowlist as MIG-026 (drift guard)', JSON.stringify(allowlistOf(MAINT07[0])) === JSON.stringify(projected))

// -- MAINT-07 (MIG-031, MIG-032) ------------------------------------------------------------------------------------
console.log('MAINT-07.2: unlocked secret badges in the community projection (MIG-031)')
const LOCKED_IMG = blob('badges/locked-secret.png')
await db.exec(`
  insert into public.secret_badge_definitions (key, spotify_id, name, description, image_url, scope) values
    ('secret_lifetime_fx', 'spLifetimeFxAAAAAAAAAA', 'Lifetime Secret', 'Saw the lifetime artist.', '${blob('badges/lifetime.png')}', 'lifetime'),
    ('secret_year_fx', 'spYearFxAAAAAAAAAAAAAA', 'Year Secret', 'Saw the year artist.', null, 'year'),
    ('secret_locked_fx', 'spLockedFxAAAAAAAAAAAA', 'Locked Secret', 'Never earned by anyone.', '${LOCKED_IMG}', 'lifetime');
  insert into public.user_badges (user_id, badge_key, scope_year, unlocked_at, metadata) values
    ('${BOB}', 'secret_lifetime_fx', null, '2026-03-01T12:00:00Z', '{"artist_name":"Lifetime Artist","spotify_id":"spLifetimeFxAAAAAAAAAA","image_url":"https://i.scdn.co/image/lt"}'),
    ('${BOB}', 'secret_year_fx', 2025, '2025-06-01T12:00:00Z', '{"artist_name":"Year Artist","spotify_id":"spYearFxAAAAAAAAAAAAAA","image_url":"https://i.scdn.co/image/yr"}'),
    ('${BOB}', 'secret_year_fx', null, '2025-06-02T12:00:00Z', null),
    ('${BOB}', 'secret_merch_lifetime_fx', null, '2026-04-01T12:00:00Z', '{"artist_name":"Lifetime Artist"}');
`)
const preBadgeRows = JSON.stringify(await q('select * from public.user_badges order by 1, 2, 3, 4'))
const secretRows = (rows) => rows.filter((b) => b.secret_kind).map((b) => [b.badge_key, b.scope_year, b.secret_kind, b.secret_name, b.secret_description, b.secret_image_url])
const EXPECTED_SECRETS = JSON.stringify([
  ['secret_merch_lifetime_fx', null, 'merch', 'Lifetime Secret', 'Saw the lifetime artist.', blob('badges/lifetime.png')],
  ['secret_lifetime_fx', null, 'artist', 'Lifetime Secret', 'Saw the lifetime artist.', blob('badges/lifetime.png')],
  ['secret_year_fx', 2025, 'artist', 'Year Secret', 'Saw the year artist.', 'https://i.scdn.co/image/yr'],
])
const leaksLocked = (rows) => JSON.stringify(rows).match(/secret_locked_fx|Locked Secret|Never earned|locked-secret\.png|spLockedFx/)
await as('authenticated', ALEX, async () => {
  const shownAll = await q(`select * from public.member_badges('${BOB}')`)
  ok('another member sees the earned secret badges (lifetime, year and merch companion) with name, description and artwork, newest first',
    JSON.stringify(secretRows(shownAll)) === EXPECTED_SECRETS, JSON.stringify(secretRows(shownAll)))
  ok('a locked secret badge (no earned row) is never named, described, keyed or pictured', !leaksLocked(shownAll))
  ok('a row whose year does not match its definition scope is not projected (mirrors the owner page)', shownAll.filter((b) => b.badge_key === 'secret_year_fx').length === 1)
  ok('financial badges stay out of the projection with secret badges present', shownAll.every((b) => !['merch_whale', 'merch_big_spender'].includes(b.badge_key)))
  ok('no other metadata is returned (artist name, Spotify id)', !/Lifetime Artist|Year Artist|spLifetimeFx|spYearFx/.test(JSON.stringify(shownAll)) &&
    shownAll.every((b) => JSON.stringify(Object.keys(b).sort()) === JSON.stringify(PROJECTION_COLUMNS)))
  ok('the registry badges are unchanged by the secret rows', JSON.stringify(shownAll.filter((b) => !b.secret_kind).map((b) => b.badge_key).sort()) === '["first_show","merch_10","shows_5","weekend_warrior"]')
  ok('raw award rows stay owner-only (MIG-019): another member still reads none of them', (await q(`select count(*)::int c from public.user_badges where user_id = '${BOB}'`))[0].c === 0)
  await expectError('definitions stay unreadable to members', 'select name from public.secret_badge_definitions', /permission denied/)
  ok('the caller\'s own locked secrets are not exposed either (Alex earned none)', secretRows(await q(`select * from public.member_badges('${ALEX}')`)).length === 0)
})
await as('authenticated', BOB, async () => {
  ok('the owner sees the same projection of their own badges', JSON.stringify(secretRows(await q(`select * from public.member_badges('${BOB}')`))) === EXPECTED_SECRETS)
})
await as('authenticated', MAL, async () => {
  ok('a profile-less account (not a member) gets nothing from the projection', (await q(`select count(*)::int c from public.member_badges('${BOB}')`))[0].c === 0)
})
await as('anon', null, async () => {
  await expectError('anonymous callers still cannot call the projection', `select * from public.member_badges('${BOB}')`, /permission denied/)
})
ok('calling the projection changes no award row', JSON.stringify(await q('select * from public.user_badges order by 1, 2, 3, 4')) === preBadgeRows)
ok('member_badges keeps SECURITY DEFINER, an empty search_path and execute for authenticated only',
  JSON.stringify(await q(`select p.prosecdef d, p.proconfig c, has_function_privilege('authenticated', p.oid, 'execute') a, has_function_privilege('anon', p.oid, 'execute') n,
    has_function_privilege('service_role', p.oid, 'execute') s from pg_proc p where p.oid = 'public.member_badges(uuid)'::regprocedure`)) === '[{"d":true,"c":["search_path=\\"\\""],"a":true,"n":false,"s":false}]')

console.log('MAINT-07.3: private expense preference (MIG-032)')
const prefs = () => q('select user_id, show_expenses_by_default from public.member_preferences order by user_id')
await as('authenticated', ALEX, async () => {
  ok('an existing account has no preference row: the default (hidden) applies', (await prefs()).length === 0)
  ok('the owner turns it on', (await q('select public.set_my_expense_visibility(true) v'))[0].v === true &&
    JSON.stringify(await prefs()) === JSON.stringify([{ user_id: ALEX, show_expenses_by_default: true }]))
  ok('and off again: one row, updated in place', (await q('select public.set_my_expense_visibility(false) v'))[0].v === false &&
    JSON.stringify(await prefs()) === JSON.stringify([{ user_id: ALEX, show_expenses_by_default: false }]))
  await q('select public.set_my_expense_visibility(true)')
  await expectError('a missing value is refused', 'select public.set_my_expense_visibility(null)', /Choose whether/)
  await expectError('a member cannot create another member\'s preference', `insert into public.member_preferences (user_id, show_expenses_by_default) values ('${BOB}', true)`, /row-level security/)
  await expectError('the owner column is not writable', `update public.member_preferences set user_id = '${BOB}'`, /permission denied/)
  await expectError('rows are never deleted through the API', 'delete from public.member_preferences', /permission denied/)
})
await as('authenticated', BOB, async () => {
  ok('another member reads none of it (only their own row, and Bob has none)', (await prefs()).length === 0)
  ok('another member cannot change it (0 rows updated)', (await q(`update public.member_preferences set show_expenses_by_default = false where user_id = '${ALEX}' returning user_id`)).length === 0)
  ok('each member saves their own preference independently', (await q('select public.set_my_expense_visibility(false) v'))[0].v === false &&
    JSON.stringify(await prefs()) === JSON.stringify([{ user_id: BOB, show_expenses_by_default: false }]))
})
await as('authenticated', ALEX, async () => {
  ok('the owner\'s saved choice is untouched by the other member', JSON.stringify(await prefs()) === JSON.stringify([{ user_id: ALEX, show_expenses_by_default: true }]))
})
await as('authenticated', MAL, async () => {
  await expectError('a profile-less account cannot save a preference', 'select public.set_my_expense_visibility(true)', /Only members/)
  ok('a profile-less account reads nothing', (await prefs()).length === 0)
})
await as('anon', null, async () => {
  await expectError('anonymous callers cannot read preferences', 'select * from public.member_preferences', /permission denied/)
  await expectError('anonymous callers cannot save a preference', 'select public.set_my_expense_visibility(true)', /permission denied/)
})
ok('service_role is granted nothing on the preferences', (await q(`select count(*)::int c from information_schema.role_table_grants where table_name = 'member_preferences' and grantee = 'service_role'`))[0].c === 0)
ok('authenticated holds exactly SELECT on the table, INSERT on (user_id and the eleven preferences the member sets) and UPDATE on (those eleven preferences); the Hall of Fame has neither',
  JSON.stringify(await q(`select privilege_type p from information_schema.role_table_grants where table_name = 'member_preferences' and grantee = 'authenticated' order by 1`)) === '[{"p":"SELECT"}]' &&
  JSON.stringify(await q(`select column_name c, privilege_type p from information_schema.column_privileges where table_name = 'member_preferences' and grantee = 'authenticated' and privilege_type <> 'SELECT' order by 1, 2`)) ===
    '[{"c":"account_checklist_dismissed_at","p":"INSERT"},{"c":"account_checklist_dismissed_at","p":"UPDATE"},{"c":"export_brand_name","p":"INSERT"},{"c":"export_brand_name","p":"UPDATE"},{"c":"feature_visibility","p":"INSERT"},{"c":"feature_visibility","p":"UPDATE"},{"c":"journal_view","p":"INSERT"},{"c":"journal_view","p":"UPDATE"},{"c":"maps_service","p":"INSERT"},{"c":"maps_service","p":"UPDATE"},{"c":"music_service","p":"INSERT"},{"c":"music_service","p":"UPDATE"},{"c":"passport_stamped","p":"INSERT"},{"c":"passport_stamped","p":"UPDATE"},{"c":"recap_posters","p":"INSERT"},{"c":"recap_posters","p":"UPDATE"},{"c":"share_attendance_names","p":"INSERT"},{"c":"share_attendance_names","p":"UPDATE"},{"c":"show_expenses_by_default","p":"INSERT"},{"c":"show_expenses_by_default","p":"UPDATE"},{"c":"showdown","p":"INSERT"},{"c":"showdown","p":"UPDATE"},{"c":"user_id","p":"INSERT"}]')
ok('set_my_expense_visibility is SECURITY INVOKER with an empty search_path, executable by authenticated only',
  JSON.stringify(await q(`select p.prosecdef d, p.proconfig c, has_function_privilege('authenticated', p.oid, 'execute') a, has_function_privilege('anon', p.oid, 'execute') n,
    has_function_privilege('service_role', p.oid, 'execute') s from pg_proc p where p.oid = 'public.set_my_expense_visibility(boolean)'::regprocedure`)) === '[{"d":false,"c":["search_path=\\"\\""],"a":true,"n":false,"s":false}]')
// MIG-120 (FT-0384): which optional features a member shows. Their own row only, one feature at a time, explicit choices only.
await as('authenticated', ALEX, async () => {
  ok('nothing is hidden for anybody by the migration', (await q('select feature_visibility v from public.member_preferences')).every(({ v }) => JSON.stringify(v) === '{}'))
  await q("select public.set_my_feature_visibility('spending', false)")
  ok('hiding one feature and then another keeps both choices and every other preference', JSON.stringify((await q("select public.set_my_feature_visibility('goals', false) v"))[0].v) === '{"goals":false,"spending":false}' &&
    JSON.stringify(await prefs()) === JSON.stringify([{ user_id: ALEX, show_expenses_by_default: true }]))
  ok('showing a feature again changes that one', JSON.stringify((await q("select public.set_my_feature_visibility('spending', true) v"))[0].v) === '{"goals":false,"spending":true}')
  for (const args of ["null, true", "'goals', null", "'', true", "'Goals; drop', true", "repeat('a', 41), true"]) await expectError(`a choice that names no feature or says nothing is refused: ${args}`, `select public.set_my_feature_visibility(${args})`, /Choose a feature/)
  await expectError('the stored value is always an object', "update public.member_preferences set feature_visibility = '[]'", /member_preferences_feature_visibility_shape/)
})
await as('authenticated', BOB, async () => {
  ok('another member\'s choices are not readable and cannot be changed', (await q('select feature_visibility v from public.member_preferences')).every(({ v }) => JSON.stringify(v) === '{}') &&
    (await q(`update public.member_preferences set feature_visibility = '{}' where user_id = '${ALEX}' returning 1`)).length === 0)
})
await as('authenticated', MAL, async () => { await expectError('a profile-less account cannot hide a feature', "select public.set_my_feature_visibility('goals', false)", /Only members/) })
await as('anon', null, async () => { await expectError('anonymous callers cannot hide a feature', "select public.set_my_feature_visibility('goals', false)", /permission denied/) })
ok('hiding is never part of access: no policy reads the choices, and of all functions only the setter and the bucket list alerts do',
  (await q("select count(*)::int c from pg_policies where coalesce(qual, '') || coalesce(with_check, '') like '%feature_visibility%'"))[0].c === 0 &&
  JSON.stringify((await q("select proname from pg_proc where prosrc like '%feature_visibility%' order by 1")).map((r) => r.proname)) === '["bucket_list_matches","set_my_feature_visibility"]')
ok('set_my_feature_visibility is SECURITY INVOKER with an empty search_path, executable by authenticated only',
  JSON.stringify(await q(`select p.prosecdef d, p.proconfig c, has_function_privilege('authenticated', p.oid, 'execute') a, has_function_privilege('anon', p.oid, 'execute') n,
    has_function_privilege('service_role', p.oid, 'execute') s from pg_proc p where p.oid = 'public.set_my_feature_visibility(text, boolean)'::regprocedure`)) === '[{"d":false,"c":["search_path=\\"\\""],"a":true,"n":false,"s":false}]')
ok('the preference follows the account: deleting the profile removes it (cascade)', (await q(`select confdeltype t from pg_constraint where conrelid = 'public.member_preferences'::regclass and contype = 'f'`))[0].t === 'c')
ok('no expense row, grant or policy references the preference', (await q(`select count(*)::int c from pg_policies where tablename = 'show_costs' and (qual like '%member_preferences%' or with_check like '%member_preferences%')`))[0].c === 0)

// Upgrade: the twelve-migration database with its data (the state hosted V2 is in), then the two MAINT-07 files.
console.log('MAINT-07 upgrade from the twelve applied migrations')
await U.exec(`
  insert into public.secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_up_fx', 'spUpgradeFxAAAAAAAAAAA', 'Upgrade Secret', 'Earned before the upgrade.', 'lifetime');
  insert into public.user_badges (user_id, badge_key, metadata) values ('${BOB}', 'secret_up_fx', '{"artist_name":"Up Artist","image_url":"https://i.scdn.co/image/up"}'), ('${BOB}', 'merch_big_spender', null);`)
const maint07Records = async (conn) => JSON.stringify({
  badges: (await conn.query('select * from public.user_badges order by 1, 2, 3, 4, 6')).rows,
  costs: (await conn.query('select * from public.show_costs order by id')).rows,
  profiles: (await conn.query('select * from public.profiles order by id')).rows,
  definitions: (await conn.query('select * from public.secret_badge_definitions order by key')).rows,
})
const preM07 = await maint07Records(U)
const preM07Digest = await fingerprint(U, SCHEMA_DIGEST)
const m07Sql = MAINT07.map((f) => readFileSync(join(chain, f), 'utf8'))
ok('each MAINT-07 file is one explicit transaction (begin first, commit last)', m07Sql.every((sql) => /^begin;$/m.test(sql) && /^commit;$/m.test(sql) && sql.lastIndexOf('commit;') > sql.lastIndexOf('grant')))
for (const [i, sql] of m07Sql.entries()) {
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${MAINT07[i]} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === preM07Digest && await maint07Records(U) === preM07)
}
for (const [i, file] of MAINT07.entries()) {
  try { await U.exec(m07Sql[i]); ok(`apply ${file} to the upgraded database (twelve applied migrations plus data)`, true) }
  catch (e) { ok(`apply ${file} to the upgraded database (twelve applied migrations plus data)`, false, e.message); throw e }
}
ok('no award, expense, profile or definition changed in the upgrade', await maint07Records(U) === preM07)
ok('existing accounts start with no preference row (expenses hidden by default)', (await U.query('select count(*)::int c from public.member_preferences')).rows[0].c === 0)
await asOn(U, 'authenticated', ALEX, async () => {
  const rows = (await U.query(`select * from public.member_badges('${BOB}')`)).rows
  ok('after the upgrade, an award earned before it appears on the community projection', rows.some((b) => b.badge_key === 'secret_up_fx' && b.secret_name === 'Upgrade Secret' && b.secret_image_url === 'https://i.scdn.co/image/up'))
  ok('and the financial award earned before it still does not', rows.every((b) => b.badge_key !== 'merch_big_spender'))
})
const m07Rerun = await U.exec(m07Sql[1]).then(() => false, (e) => /already exists/.test(e.message))
await U.exec('rollback').catch(() => {})
ok('rerunning MIG-032 by mistake is refused and changes nothing', m07Rerun && await maint07Records(U) === preM07)

// Equivalence of the two paths: the upgraded database equals a fresh install of the whole chain.
await U.exec(readFileSync(join(chain, BADGE_READ), 'utf8'))
console.log('MAINT-09 upgrade from the fifteen applied migrations')
await attendanceUpgradeChecks(U, MAINT09.map((f) => ({ file: f, sql: readFileSync(join(chain, f), 'utf8') })), () => fingerprint(U, SCHEMA_DIGEST), ok)
await U.exec(readFileSync(join(chain, SEARCH), 'utf8'))
console.log('Event Groups upgrade from the existing series schema')
const legacySeries = (await U.query(`insert into public.show_series (name) values ('Legacy Festival') returning id`)).rows[0].id
const legacyShow = (await U.query(`insert into public.shows (title, date_time, venue, time_local, series_id)
  values ('Legacy Festival Show', '2020-06-05T01:00:00Z', 'Fixture Hall', '20:00', $1) returning id`, [legacySeries])).rows[0].id
const groupUpgradeSnapshot = async () => JSON.stringify([
  (await U.query(`select to_jsonb(g) - 'type' from public.show_series g where id = $1`, [legacySeries])).rows,
  (await U.query('select * from public.shows where id = $1', [legacyShow])).rows,
])
const beforeGroupUpgrade = await groupUpgradeSnapshot()
await U.exec(readFileSync(join(chain, EVENT_GROUP_TYPE), 'utf8'))
ok('the group upgrade preserves IDs, metadata and the existing show link and date, without classifying from the name',
  await groupUpgradeSnapshot() === beforeGroupUpgrade &&
  (await U.query('select type from public.show_series where id = $1', [legacySeries])).rows[0].type === null)
// MIG-039 on the upgraded database: all or nothing, no data change, nothing recorded for the past.
const auditSql = readFileSync(join(chain, AUDIT_LOG), 'utf8')
const auditedData = async () => JSON.stringify(await Promise.all(['shows', 'show_lineup', 'show_series', 'artists', 'venues']
  .map(async (table) => (await U.query(`select to_jsonb(t) r from public.${table} t order by 1`)).rows)))
const beforeAudit = [await auditedData(), await fingerprint(U, SCHEMA_DIGEST)]
let auditAborted = false
try { await U.exec(auditSql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { auditAborted = /division by zero/.test(e.message) }
await U.exec('rollback').catch(() => {})
ok('a failure at the end of the audit log migration rolls everything back',
  auditAborted && await auditedData() === beforeAudit[0] && await fingerprint(U, SCHEMA_DIGEST) === beforeAudit[1])
await U.exec(auditSql)
ok('the audit log upgrade changes no audited row and starts with an empty log',
  await auditedData() === beforeAudit[0] && (await U.query('select count(*)::int c from private.audit_events')).rows[0].c === 0)
const appliedAudit = await fingerprint(U, SCHEMA_DIGEST)
let auditRerun = ''
try { await U.exec(auditSql) } catch (e) { auditRerun = e.message }
await U.exec('rollback').catch(() => {})
ok('running the audit log migration a second time is refused and changes nothing',
  /already exists/.test(auditRerun) && await auditedData() === beforeAudit[0] && await fingerprint(U, SCHEMA_DIGEST) === appliedAudit, auditRerun)

// MIG-040 on the upgraded database, populated with the history it must keep: a superseded award next to its successor,
// a retired award, an earned yearly secret and its merch twin, an orphan secret award, a definition never awarded and
// a legacy definition whose key is another key's merch twin. All or nothing; no award row changes; nothing is news.
const badgeSql = readFileSync(join(chain, BADGE_REDESIGN), 'utf8')
const HIST = 'a5000000-0000-4000-8000-000000000001'
await U.query("insert into invitations(email, token_hash, expires_at) values ('history@example.test', encode(extensions.digest('history', 'sha256'), 'hex'), now() + interval '7 days')")
await U.query(`insert into auth.users(id, email, raw_app_meta_data, raw_user_meta_data) values ($1, 'history@example.test', '{"provider":"email"}', '{"invite_token":"history","display_name":"History Member"}')`, [HIST])
await U.exec(`
  insert into public.secret_badge_definitions (key, spotify_id, name, description, scope) values
    ('secret_hist_fx', 'spHistFxAAAAAAAAAAAAAA', 'History Secret', 'Synthetic.', 'year'),
    ('secret_quiet_fx', 'spQuietFxAAAAAAAAAAAAA', 'Quiet Secret', 'Synthetic.', 'lifetime'),
    ('secret_merch_clash_fx', 'spClashFxAAAAAAAAAAAAA', 'Legacy Clash', 'Synthetic.', 'lifetime');
  insert into public.user_badges (user_id, badge_key, scope_year, unlocked_at, metadata) values
    ('${HIST}', 'back_to_back', 2024, '2024-05-01T00:00:00Z', null),
    ('${HIST}', 'back_to_back_v2', 2024, '2025-05-01T00:00:00Z', '{"legacy":true}'),
    ('${HIST}', 'merch_whale', null, '2024-06-01T00:00:00Z', null),
    ('${HIST}', 'yearly_warrior', 2024, '2025-01-02T00:00:00Z', null),
    ('${HIST}', 'secret_hist_fx', 2025, '2025-04-01T00:00:00Z', '{"artist_name":"History Artist"}'),
    ('${HIST}', 'secret_merch_hist_fx', null, '2025-02-01T00:00:00Z', null),
    ('${HIST}', 'secret_orphan_fx', null, '2024-01-01T00:00:00Z', null);
`)
const badgeData = async () => JSON.stringify(await Promise.all(['user_badges', 'member_preferences'].map(async (t) =>
  (await U.query(`select * from public.${t} x order by x::text`)).rows)))
const badgeAuditCount = async () => (await U.query('select count(*)::int c from private.audit_changes')).rows[0].c
const beforeBadges = [await badgeData(), await fingerprint(U, SCHEMA_DIGEST), await badgeAuditCount(),
  JSON.stringify((await U.query('select * from public.secret_badge_definitions order by key')).rows)]
let badgeAborted = false
try { await U.exec(badgeSql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { badgeAborted = /division by zero/.test(e.message) }
await U.exec('rollback').catch(() => {})
ok('a failure at the end of the badge redesign migration rolls everything back',
  badgeAborted && await badgeData() === beforeBadges[0] && await fingerprint(U, SCHEMA_DIGEST) === beforeBadges[1] &&
  JSON.stringify((await U.query('select * from public.secret_badge_definitions order by key')).rows) === beforeBadges[3])
await U.exec(badgeSql)
const upgradedDefinitions = Object.fromEntries((await U.query('select key, archived_at, first_awarded_at from public.secret_badge_definitions')).rows.map((r) => [r.key, r]))
ok('the badge redesign upgrade keeps every award row and preference as it was and records no audit change',
  await badgeData() === beforeBadges[0] && await badgeAuditCount() === beforeBadges[2] &&
  (await U.query('select count(*)::int c from public.member_preferences where badges_acknowledged_through is not null')).rows[0].c === 0)
ok('the upgrade dates each awarded secret by its first award, the key or its merch twin, and leaves the rest unawarded and active',
  upgradedDefinitions.secret_hist_fx.first_awarded_at?.toISOString() === '2025-02-01T00:00:00.000Z' &&
  upgradedDefinitions.secret_quiet_fx.first_awarded_at === null && upgradedDefinitions.secret_merch_clash_fx.first_awarded_at === null &&
  Object.values(upgradedDefinitions).every((d) => d.archived_at === null))
const upgradeRefusal = async (sql) => { try { await U.query(sql); return null } catch (e) { await U.exec('rollback').catch(() => {}); return e.message } }
ok('after the upgrade, history reserves its keys: an orphan key, a legacy twin collision and an awarded artist are refused',
  await upgradeRefusal("insert into public.secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_orphan_fx', 'spOrphanAAAAAAAAAAAAAA', 'Orphan', 'Synthetic.', 'lifetime')") === 'secret_key_reserved' &&
  await upgradeRefusal("insert into public.secret_badge_definitions (key, spotify_id, name, description, scope) values ('secret_clash_fx', 'spClashBBBBBBBBBBBBBBB', 'Clash', 'Synthetic.', 'lifetime')") === 'secret_key_collision' &&
  await upgradeRefusal("update public.secret_badge_definitions set spotify_id = 'spHistFxBBBBBBBBBBBBBB' where key = 'secret_hist_fx'") === 'secret_badge_locked' &&
  await upgradeRefusal("update public.secret_badge_definitions set spotify_id = 'spQuietFxBBBBBBBBBBBBB' where key = 'secret_quiet_fx'") === null)
await U.exec("set role authenticated; select set_config('request.jwt.claim.sub', 'a5000000-0000-4000-8000-000000000001', false)")
const historyClaim = (await U.query('select public.claim_badge_notifications() c')).rows[0].c
const historyProjection = (await U.query(`select badge_key from public.member_badges('${HIST}') order by 1`)).rows.map((r) => r.badge_key)
await U.exec("reset role; select set_config('request.jwt.claim.sub', '', false)")
ok('history is never news: the first claim after the upgrade delivers nothing and leaves the watermark unset',
  historyClaim.items.length === 0 && historyClaim.through === null &&
  (await U.query('select badges_acknowledged_through t from public.member_preferences where user_id = $1', [HIST])).rows[0]?.t === null)
ok('the upgraded projection shows the superseded and successor awards and the earned secret and twin, never the retired or orphan rows',
  JSON.stringify(historyProjection) === JSON.stringify(['back_to_back', 'back_to_back_v2', 'secret_hist_fx', 'secret_merch_hist_fx', 'yearly_warrior']), JSON.stringify(historyProjection))
const appliedBadges = await fingerprint(U, SCHEMA_DIGEST)
let badgeRerun = ''
try { await U.exec(badgeSql) } catch (e) { badgeRerun = e.message }
await U.exec('rollback').catch(() => {})
ok('running the badge redesign migration a second time is refused and changes nothing',
  /already exists/.test(badgeRerun) && await fingerprint(U, SCHEMA_DIGEST) === appliedBadges, badgeRerun)

// MAINT-15 on the upgraded database and its history: each file is all or nothing and refuses a second run; the slug
// backfill writes only the new columns and history, records no audit change and touches no award or attendance.
const maint15Data = async () => JSON.stringify(await Promise.all(['user_badges', 'rsvps', 'releases', 'show_lineup'].map(async (t) =>
  (await U.query(`select * from public.${t} x order by x::text`)).rows)))
const maint15Rows = async () => JSON.stringify(await Promise.all(['artists', 'venues', 'shows', 'show_series'].map(async (t) =>
  (await U.query(`select to_jsonb(x) - 'slug' r from public.${t} x order by x.id`)).rows)))
const before15 = [await maint15Data(), await maint15Rows(), await badgeAuditCount()]
for (const file of MAINT15) {
  const sql = readFileSync(join(chain, file), 'utf8')
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted15 = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted15 = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${file} rolls everything back`, aborted15 && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${file} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${file} to the upgraded database (history included)`, false, e.message); throw e }
  const applied15 = await fingerprint(U, SCHEMA_DIGEST)
  let rerun15 = ''
  try { await U.exec(sql) } catch (e) { rerun15 = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${file} a second time is refused and changes nothing`, /already exists/.test(rerun15) && await fingerprint(U, SCHEMA_DIGEST) === applied15, rerun15)
}
const slugCounts = (await U.query(`select (select count(*) from public.artists) + (select count(*) from public.venues)
  + (select count(*) from public.shows) + (select count(*) from public.show_series) as rows,
  (select count(*) from public.entity_slugs) as history,
  (select count(*) from public.artists where slug is null) + (select count(*) from public.shows where slug is null) as missing`)).rows[0]
ok('the slug backfill gives every existing artist, venue, show and group one slug and records each in the history',
  Number(slugCounts.rows) > 0 && Number(slugCounts.rows) === Number(slugCounts.history) && Number(slugCounts.missing) === 0, JSON.stringify(slugCounts))
ok('the MAINT-15 upgrade changes no award, RSVP, release or lineup row, no entity field other than its slug, and records no audit change',
  await maint15Data() === before15[0] && await maint15Rows() === before15[1] && await badgeAuditCount() === before15[2])

// MAINT-16 (MIG-044) on the upgraded database: all or nothing, refuses a second run, writes no row and leaves every
// existing preference unclaimed (no backfill).
{
  const sql = readFileSync(join(chain, MAINT16), 'utf8')
  const prefsBefore = JSON.stringify((await U.query('select * from public.member_preferences order by user_id')).rows)
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${MAINT16} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${MAINT16} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${MAINT16} to the upgraded database (history included)`, false, e.message); throw e }
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${MAINT16} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
  const prefsAfter = (await U.query('select * from public.member_preferences order by user_id')).rows
  ok('the MAINT-16 upgrade writes no preference row and leaves every existing account never offered',
    JSON.stringify(prefsAfter.map((row) => { const rest = { ...row }; delete rest.introduction_claimed_at; return rest })) === prefsBefore &&
      prefsAfter.every((r) => r.introduction_claimed_at === null))
}

// MAINT-17 (MIG-045) on the upgraded database: all or nothing, refuses a second run, and changes no existing row
// (shows, artists, venues, groups, lineups and the audit log keep exactly their rows).
{
  const sql = readFileSync(join(chain, MAINT17), 'utf8')
  const dataDigest = async () => JSON.stringify((await U.query(`select
    (select md5(coalesce(string_agg(s::text, '|' order by s.id), '')) from public.shows s) shows,
    (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from public.artists a) artists,
    (select md5(coalesce(string_agg(v::text, '|' order by v.id), '')) from public.venues v) venues,
    (select md5(coalesce(string_agg(g::text, '|' order by g.id), '')) from public.show_series g) groups,
    (select md5(coalesce(string_agg(l::text, '|' order by l.id), '')) from public.show_lineup l) lineup,
    (select count(*) from private.audit_changes) audit`)).rows[0])
  const dataBefore = await dataDigest()
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${MAINT17} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${MAINT17} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${MAINT17} to the upgraded database (history included)`, false, e.message); throw e }
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${MAINT17} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
  ok('the MAINT-17 upgrade changes no show, artist, venue, group or lineup row and records no audit change', await dataDigest() === dataBefore)
}

// MAINT-17B (MIG-046) on the upgraded database: all or nothing, refuses a second run, and changes no existing row.
{
  const sql = readFileSync(join(chain, MAINT17B), 'utf8')
  const dataDigest = async () => JSON.stringify((await U.query(`select
    (select md5(coalesce(string_agg(s::text, '|' order by s.id), '')) from public.shows s) shows,
    (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from public.artists a) artists,
    (select md5(coalesce(string_agg(v::text, '|' order by v.id), '')) from public.venues v) venues,
    (select md5(coalesce(string_agg(g::text, '|' order by g.id), '')) from public.show_series g) groups,
    (select md5(coalesce(string_agg(l::text, '|' order by l.id), '')) from public.show_lineup l) lineup,
    (select count(*) from private.audit_changes) audit`)).rows[0])
  const dataBefore = await dataDigest()
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${MAINT17B} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${MAINT17B} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${MAINT17B} to the upgraded database (history included)`, false, e.message); throw e }
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${MAINT17B} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
  ok('the MAINT-17B upgrade changes no show, artist, venue, group or lineup row and records no audit change', await dataDigest() === dataBefore)
}

// MAINT-19 (MIG-047, MIG-048) on the upgraded database: each all or nothing, refuses a second run, and changes no existing row.
for (const file of MAINT19) {
  const sql = readFileSync(join(chain, file), 'utf8')
  const dataDigest = async () => JSON.stringify((await U.query(`select
    (select md5(coalesce(string_agg(c::text, '|' order by c.id), '')) from public.show_costs c) costs,
    (select md5(coalesce(string_agg(b::text, '|' order by b::text), '')) from public.user_badges b) awards,
    (select md5(coalesce(string_agg(row(d.id, d.key, d.spotify_id, d.name, d.description, d.image_url, d.scope, d.created_at,
      d.archived_at, d.first_awarded_at)::text, '|' order by d.id), '')) from public.secret_badge_definitions d) definitions,
    (select count(*) from private.audit_changes) audit`)).rows[0])
  const dataBefore = await dataDigest()
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${file} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${file} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${file} to the upgraded database (history included)`, false, e.message); throw e }
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${file} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
  ok(`${file} changes no expense, award or secret badge definition and records no audit change`, await dataDigest() === dataBefore)
}

// MAINT-20 (MIG-050) on the upgraded database: all or nothing, refuses a second run, and changes no existing row.
{
  const sql = readFileSync(join(chain, MAINT20), 'utf8')
  const dataDigest = async () => JSON.stringify((await U.query(`select
    (select md5(coalesce(string_agg(row(a.id, a.artist_name, a.disambiguation, a.spotify_id, a.spotify_url, a.image_url, a.is_active, a.created_at)::text, '|' order by a.id), '')) from public.artists a) artists,
    (select md5(coalesce(string_agg(l::text, '|' order by l::text), '')) from public.show_lineup l) lineup,
    (select count(*) from private.audit_changes) audit`)).rows[0])
  const dataBefore = await dataDigest()
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${MAINT20} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${MAINT20} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${MAINT20} to the upgraded database (history included)`, false, e.message); throw e }
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${MAINT20} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
  ok(`${MAINT20} changes no artist or lineup row and records no audit change`, await dataDigest() === dataBefore)
}

// MAINT-21 (MIG-051) on the upgraded database: all or nothing, refuses a second run, and changes no existing row.
{
  const sql = readFileSync(join(chain, MAINT21), 'utf8')
  const dataDigest = async () => JSON.stringify((await U.query(`select
    (select md5(coalesce(string_agg(row(r.id, r.artist_id, r.spotify_id, r.name, r.release_type, r.release_date, r.spotify_url, r.image_url, r.total_tracks, r.external_urls, r.artists, r.created_at)::text, '|' order by r.id), '')) from public.releases r) releases,
    (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from public.artists a) artists,
    (select count(*) from private.audit_changes) audit`)).rows[0])
  const dataBefore = await dataDigest()
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${MAINT21} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${MAINT21} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${MAINT21} to the upgraded database (history included)`, false, e.message); throw e }
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${MAINT21} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
  ok(`${MAINT21} changes no release or artist row and records no audit change`, await dataDigest() === dataBefore)
}

// MAINT-22 (MIG-052) on the upgraded database: all or nothing, refuses a second run, and changes no existing row.
{
  const sql = readFileSync(join(chain, MAINT22), 'utf8')
  const dataDigest = async () => JSON.stringify((await U.query(`select
    (select md5(coalesce(string_agg(v::text, '|' order by v.id), '')) from public.venues v) venues,
    (select md5(coalesce(string_agg(row(s.id, s.venue_id, s.venue, s.city, s.series_id)::text, '|' order by s.id), '')) from public.shows s) shows,
    (select md5(coalesce(string_agg(e::text, '|' order by e.entity_type, e.slug), '')) from public.entity_slugs e) slugs,
    (select count(*) from private.audit_changes) audit`)).rows[0])
  const dataBefore = await dataDigest()
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${MAINT22} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${MAINT22} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${MAINT22} to the upgraded database (history included)`, false, e.message); throw e }
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${MAINT22} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
  ok(`${MAINT22} changes no venue, show or slug row and records no audit change`, await dataDigest() === dataBefore)
}

// WP-02 (MIG-053) on the upgraded database: all or nothing, refuses a second run where it creates objects, and changes no existing row.
{
  const sql = readFileSync(join(chain, WP02), 'utf8')
  const dataDigest = async () => JSON.stringify((await U.query(`select
    (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from public.artists a) artists,
    (select md5(coalesce(string_agg(r::text, '|' order by r.id), '')) from public.rsvps r) rsvps,
    (select md5(coalesce(string_agg(d::text, '|' order by d::text), '')) from public.discord_rsvps d) discord,
    (select count(*) from private.audit_changes) audit`)).rows[0])
  const dataBefore = await dataDigest()
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${WP02} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${WP02} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${WP02} to the upgraded database (history included)`, false, e.message); throw e }
  ok(`${WP02} changes no artist, RSVP or Discord history row and records no audit change`, await dataDigest() === dataBefore)
}

// G-07a (MIG-054) on the upgraded database: all or nothing, refuses a second run where it creates objects, and changes no existing row.
{
  const sql = readFileSync(join(chain, G07A), 'utf8')
  const dataDigest = async () => JSON.stringify((await U.query(`select
    (select md5(coalesce(string_agg(a::text, '|' order by a.id), '')) from public.artists a) artists,
    (select md5(coalesce(string_agg(r::text, '|' order by r.id), '')) from public.rsvps r) rsvps,
    (select md5(coalesce(string_agg(d::text, '|' order by d::text), '')) from public.discord_rsvps d) discord,
    (select count(*) from private.audit_changes) audit`)).rows[0])
  const dataBefore = await dataDigest()
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${G07A} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  try { await U.exec(sql); ok(`apply ${G07A} to the upgraded database (history included)`, true) }
  catch (e) { ok(`apply ${G07A} to the upgraded database (history included)`, false, e.message); throw e }
  ok(`${G07A} changes no artist, RSVP or Discord history row and records no audit change`, await dataDigest() === dataBefore)
}

// Bundle 2 (MIG-055) on the upgraded database: all or nothing, refuses a second run, and changes no existing row.
{
  const sql = readFileSync(join(chain, HISTORY), 'utf8')
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${HISTORY} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  await historicalReconciliationUpgradeChecks(U, ok, () => U.exec(sql))
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${HISTORY} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
}

// Phase 9 parallel assignment A (MIG-056) on the upgraded database: all or nothing, refuses a second run, and changes no row.
{
  const sql = readFileSync(join(chain, SESSION_GATE), 'utf8')
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${SESSION_GATE} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  await sessionGateUpgradeChecks(U, ok, () => U.exec(sql))
  const applied = await fingerprint(U, SCHEMA_DIGEST)
  let rerun = ''
  try { await U.exec(sql) } catch (e) { rerun = e.message }
  await U.exec('rollback').catch(() => {})
  ok(`running ${SESSION_GATE} a second time is refused and changes nothing`, /already exists/.test(rerun) && await fingerprint(U, SCHEMA_DIGEST) === applied, rerun)
}

// Phase 9 Bundle 3 (MIG-057) on the upgraded database: all or nothing, exactly one index added and one dropped, idempotent.
{
  const sql = readFileSync(join(chain, PERF_INDEXES), 'utf8')
  const schema = await fingerprint(U, SCHEMA_DIGEST)
  let aborted = false
  try { await U.exec(sql.replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
  await U.exec('rollback').catch(() => {})
  ok(`a failure at the end of ${PERF_INDEXES} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  await performanceIndexUpgradeChecks(U, ok, () => U.exec(sql))
}

// Phase 9 Bundle 4 (MIG-058 to MIG-060) on the upgraded database that already holds members: each all or nothing, no existing row changes.
{
  const names = [PROD_FINAL, MEMBER_REMOVAL, DEPLOY_IDENTITY]
  const sqls = names.map((f) => readFileSync(join(chain, f), 'utf8'))
  for (const [i, f] of names.entries()) {
    const schema = await fingerprint(U, SCHEMA_DIGEST)
    let aborted = false
    try { await U.exec(sqls[i].replace(/^commit;$/m, 'select 1 / 0;\ncommit;')) } catch (e) { aborted = /division by zero/.test(e.message) }
    await U.exec('rollback').catch(() => {})
    ok(`a failure at the end of ${f} rolls everything back`, aborted && await fingerprint(U, SCHEMA_DIGEST) === schema)
  }
  await memberRemovalUpgradeChecks(U, ok, () => U.exec(sqls[0]), () => U.exec(sqls[1]), () => U.exec(sqls[2]))
}

const fresh = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await fresh.exec(STUBS)
for (const file of chainFiles.filter((f) => f !== BADGE_READ)) await fresh.exec(readFileSync(join(chain, file), 'utf8'))
// FT-0304 and V2.1 Task 8: the application code these checks run (the badge evaluator, the member-profile read) asks for columns that later incrementals add
// (shows.recycled_at and the lifecycle columns, profiles.pronouns). This historical chain predates them, so the fixture gets the columns the code asks for and gives them back
// before the incremental files (which add them properly) are applied below.
await fresh.exec('alter table public.shows add column recycled_at timestamptz, add column lifecycle_status text, add column rescheduled_from timestamptz')
await fresh.exec('alter table public.profiles add column pronouns text')
await withRecapYears(fresh, () => badgePermissionChecks(fresh, readFileSync(join(chain, BADGE_READ), 'utf8'), ok))
await fresh.exec('alter table public.profiles drop column pronouns')
await fresh.exec('alter table public.shows drop column recycled_at, drop column lifecycle_status, drop column rescheduled_from')
// The one intentional difference between the historical chain and the consolidated baseline (DEC-379, supabase/README.md):
// four artists constraints were added NOT VALID by MIG-029 (the table could hold legacy rows) and a database built from empty has none, so the
// baseline creates them validated. Every other catalog fact must be identical, so the comparison for the main database in baseline mode ignores
// only the NOT VALID suffix and the two chain-built databases are still compared byte for byte.
const NOT_VALID_NEUTRAL = SCHEMA_DIGEST.replace('pg_get_constraintdef(oid) from pg_constraint', "replace(pg_get_constraintdef(oid), ' NOT VALID', '') from pg_constraint")
const baselineMain = files[0] !== '20261205000000_v2_baseline.sql'
// The incremental files after the consolidated baseline (MIG-061 onward) apply to every way of building the schema, so the
// chain-built databases receive them too before the comparison.
if (baselineMain) {
  for (const file of incrementalNames()) for (const target of [fresh, U]) await target.exec(migrationText(file))
}
ok('fresh install and upgrade produce the same ticket schema fingerprint', await fingerprint(fresh) === await fingerprint(U) && await fingerprint(fresh) === await fingerprint(db))
ok('fresh install, upgrade and the main test database produce the same application schema (public and private: columns, constraints, indexes, policies, grants, comments, functions, triggers)',
  await fingerprint(fresh, SCHEMA_DIGEST) === await fingerprint(U, SCHEMA_DIGEST)
    && (baselineMain ? await fingerprint(fresh, NOT_VALID_NEUTRAL) === await fingerprint(db, NOT_VALID_NEUTRAL) : await fingerprint(fresh, SCHEMA_DIGEST) === await fingerprint(db, SCHEMA_DIGEST)),
  await fingerprint(fresh, SCHEMA_DIGEST))
await fresh.close()
await U.close()

// Lineup entry identity, artist attendance, its authorization boundaries and badge writes (MAINT-09 Batch 2).
console.log('Lineup entries and artist attendance (MIG-034, MIG-035)')
const attendance = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await attendance.exec(STUBS)
for (const file of files) await attendance.exec(readFileSync(join(dir, file), 'utf8'))
await attendanceDatabaseChecks(attendance, ok)
await attendance.close()
console.log('Artist attendance through the application (MAINT-09)')
const applied = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await applied.exec(STUBS)
for (const file of files) await applied.exec(readFileSync(join(dir, file), 'utf8'))
await withRecapYears(applied, () => attendanceApplicationChecks(applied, ok))
await applied.close()

console.log('Global search (MIG-036)')
const search = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await search.exec(STUBS)
for (const file of files) await search.exec(readFileSync(join(dir, file), 'utf8'))
await searchDatabaseChecks(search, ok)
await search.close()

console.log('Achievements (MIG-040)')
const redesign = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await redesign.exec(STUBS)
for (const file of files) await redesign.exec(readFileSync(join(dir, file), 'utf8'))
await badgeRedesignChecks(redesign, ok)
await redesign.close()

console.log('Administrative audit log (MIG-039)')
const auditLog = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await auditLog.exec(STUBS)
for (const file of files) await auditLog.exec(readFileSync(join(dir, file), 'utf8'))
await auditLogChecks(auditLog, ok)
await auditLog.close()

// The read-only identity report (MAINT-09.3b) against its own synthetic database.
console.log('Identity reconciliation report')
const diagnostics = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await diagnostics.exec(STUBS)
for (const file of files) await diagnostics.exec(readFileSync(join(dir, file), 'utf8'))
await identityDiagnosticChecks(diagnostics, ok)
await diagnostics.close()

console.log('Slugs, release credits and achieved-date corrections (MIG-041 to MIG-043)')
const entityRecords = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await entityRecords.exec(STUBS)
for (const file of files) await entityRecords.exec(readFileSync(join(dir, file), 'utf8'))
await entitySlugChecks(entityRecords, ok)
await releaseCreditChecks(entityRecords, ok)
await achievedDateChecks(entityRecords, ok)
await entityRecords.close()

console.log('One-time introduction (MIG-044)')
const introduction = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await introduction.exec(STUBS)
for (const file of files) await introduction.exec(readFileSync(join(dir, file), 'utf8'))
await introductionDatabaseChecks(introduction, ok)
await introduction.close()

console.log('Bulk show import (MIG-045)')
const showImport = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showImport.exec(STUBS)
for (const file of files) await showImport.exec(readFileSync(join(dir, file), 'utf8'))
await showImportDatabaseChecks(showImport, ok)
await showImport.close()

console.log('Mixed import, upcoming lineup additions and checked Edit Show saves (MIG-046)')
const enrichment = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await enrichment.exec(STUBS)
for (const file of files) await enrichment.exec(readFileSync(join(dir, file), 'utf8'))
await showImportEnrichmentChecks(enrichment, ok)
await enrichment.close()

console.log('Spotify link writes on existing columns (no migration)')
const spotifyLink = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await spotifyLink.exec(STUBS)
for (const file of files) await spotifyLink.exec(readFileSync(join(dir, file), 'utf8'))
await artistSpotifyLinkChecks(spotifyLink, ok)
await spotifyLink.close()

console.log('Festival-wide expenses (MIG-089)')
const festivalExpenses = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await festivalExpenses.exec(STUBS)
for (const file of files) await festivalExpenses.exec(readFileSync(join(dir, file), 'utf8'))
await festivalExpensesChecks(festivalExpenses, ok)
await festivalExpenses.close()

console.log('Artist bucket list (MIG-092)')
const bucketList = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await bucketList.exec(STUBS)
for (const file of files) await bucketList.exec(readFileSync(join(dir, file), 'utf8'))
await bucketListChecks(bucketList, ok)
await bucketList.close()

console.log('The invitation page (MIG-108)')
const invitationPreview = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await invitationPreview.exec(STUBS)
for (const file of files) await invitationPreview.exec(readFileSync(join(dir, file), 'utf8'))
await invitationPreviewChecks(invitationPreview, ok)
await invitationPreview.close()

console.log('Personal goals (MIG-093)')
const goals = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await goals.exec(STUBS)
for (const file of files) await goals.exec(readFileSync(join(dir, file), 'utf8'))
await goalsChecks(goals, ok)
await goals.close()

console.log('Explore Show Tracker (MIG-097)')
const explore = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await explore.exec(STUBS)
for (const file of files) await explore.exec(readFileSync(join(dir, file), 'utf8'))
await exploreChecks(explore, ok)
await explore.close()

console.log('Past shows search in the database (MIG-098)')
const pastSearch = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await pastSearch.exec(STUBS)
for (const file of files) await pastSearch.exec(readFileSync(join(dir, file), 'utf8'))
await pastShowSearchChecks(pastSearch, ok)
await pastSearch.close()

console.log('Venue time zones (MIG-090)')
const venueZones = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await venueZones.exec(STUBS)
for (const file of files) await venueZones.exec(readFileSync(join(dir, file), 'utf8'))
await venueTimeZoneChecks(venueZones, ok)
await venueZones.close()

console.log('Venue regions (MIG-094)')
const venueRegions = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await venueRegions.exec(STUBS)
for (const file of files) await venueRegions.exec(readFileSync(join(dir, file), 'utf8'))
await venueRegionChecks(venueRegions, ok)
await venueRegions.close()

console.log('Batch expense save (MIG-047), global secret badge revocation (MIG-048) and reactivation (MIG-049)')
const expensesAndBadges = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await expensesAndBadges.exec(STUBS)
for (const file of files) await expensesAndBadges.exec(readFileSync(join(dir, file), 'utf8'))
await expenseBatchSaveChecks(expensesAndBadges, ok)
await secretBadgeRevocationChecks(expensesAndBadges, ok)
await expensesAndBadges.close()

// MIG-049 on a database that already holds a badge revoked under MIG-048: the hosted state of the owner's revoked badge.
const reactivation = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await reactivation.exec(STUBS)
const correction = MAINT19[MAINT19.length - 1]
for (const file of chainFiles.filter((name) => name !== correction)) await reactivation.exec(readFileSync(join(chain, file), 'utf8'))
await secretBadgeRevocationUpgradeChecks(reactivation, ok, () => reactivation.exec(readFileSync(join(chain, correction), 'utf8')))
await reactivation.close()

console.log('Apple Music artist profiles, administrator-only writes and the shared request budget (MIG-050)')
const appleArtists = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await appleArtists.exec(STUBS)
for (const file of files) await appleArtists.exec(readFileSync(join(dir, file), 'utf8'))
await appleMusicArtistChecks(appleArtists, ok)
await appleArtists.close()

// MIG-050 on a database that already holds artists: the hosted state.
const appleUpgrade = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await appleUpgrade.exec(STUBS)
for (const file of chainFiles.filter((name) => name < MAINT20)) await appleUpgrade.exec(readFileSync(join(chain, file), 'utf8'))
await appleMusicArtistUpgradeChecks(appleUpgrade, ok, () => appleUpgrade.exec(readFileSync(join(chain, MAINT20), 'utf8')))
await appleUpgrade.close()

console.log('Apple Music release links, automatic matching state, worker and administrator functions (MIG-051)')
const appleReleases = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await appleReleases.exec(STUBS)
for (const file of files) await appleReleases.exec(readFileSync(join(dir, file), 'utf8'))
await appleMusicReleaseChecks(appleReleases, ok)
await appleReleases.close()

// MIG-051 on a database that already holds releases: the hosted state.
const releaseUpgrade = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await releaseUpgrade.exec(STUBS)
for (const file of chainFiles.filter((name) => name < MAINT21)) await releaseUpgrade.exec(readFileSync(join(chain, file), 'utf8'))
await appleMusicReleaseUpgradeChecks(releaseUpgrade, ok, () => releaseUpgrade.exec(readFileSync(join(chain, MAINT21), 'utf8')))
await releaseUpgrade.close()

console.log('Venue aliases, consolidation, administration directories and the data overview (MIG-052)')
const showsAndVenues = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showsAndVenues.exec(STUBS)
for (const file of files) await showsAndVenues.exec(readFileSync(join(dir, file), 'utf8'))
await showAndVenueManagementChecks(showsAndVenues, ok)
await showsAndVenues.close()

// MIG-052 on a database that already holds venues and shows: the hosted state.
const adminUpgrade = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await adminUpgrade.exec(STUBS)
for (const file of chainFiles.filter((name) => name < MAINT22)) await adminUpgrade.exec(readFileSync(join(chain, file), 'utf8'))
await showAndVenueManagementUpgradeChecks(adminUpgrade, ok, () => adminUpgrade.exec(readFileSync(join(chain, MAINT22), 'utf8')))
await adminUpgrade.close()

console.log('The artist identity guard (WP-02, MIG-053) and the retired Discord RSVP write path (G-07a, MIG-054)')
const identityGuard = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await identityGuard.exec(STUBS)
for (const file of files) await identityGuard.exec(readFileSync(join(dir, file), 'utf8'))
await artistIdentityGuardChecks(identityGuard, ok)
await discordRsvpRetirementChecks(identityGuard, ok)
await identityGuard.close()

// MIG-054 on a database that already holds Discord history and the rows the old trigger wrote: the hosted state.
const discordUpgrade = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await discordUpgrade.exec(STUBS)
for (const file of chainFiles.filter((name) => name < G07A)) await discordUpgrade.exec(readFileSync(join(chain, file), 'utf8'))
await discordRsvpRetirementUpgradeChecks(discordUpgrade, ok, () => discordUpgrade.exec(readFileSync(join(chain, G07A), 'utf8')))
await discordUpgrade.close()

console.log('Historical reconciliation, the double-count archive and the notification rule (MIG-055)')
const reconciled = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await reconciled.exec(STUBS)
for (const file of files) await reconciled.exec(readFileSync(join(dir, file), 'utf8'))
await historicalReconciliationChecks(reconciled, ok)
await reconciled.close()

console.log('An email link is not a sign-in (MIG-056)')
const sessionGate = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await sessionGate.exec(STUBS)
for (const file of files) await sessionGate.exec(readFileSync(join(dir, file), 'utf8'))
await sessionGateChecks(sessionGate, ok)
await sessionGate.close()

console.log('Performance indexes (MIG-057)')
const perf = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await perf.exec(STUBS)
for (const file of files) await perf.exec(readFileSync(join(dir, file), 'utf8'))
await performanceIndexChecks(perf, ok)
await perf.close()

console.log('Production finalization, member removal lifecycle, deployment identity (MIG-058 to MIG-060)')
const memberRemoval = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await memberRemoval.exec(STUBS)
for (const file of files) await memberRemoval.exec(readFileSync(join(dir, file), 'utf8'))
await memberRemovalChecks(memberRemoval, ok)
await memberRemoval.close()

console.log('B-122: invitation email delivery and link regeneration (MIG-061)')
const invitationEmail = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await invitationEmail.exec(STUBS)
for (const file of files) await invitationEmail.exec(readFileSync(join(dir, file), 'utf8'))
await invitationEmailChecks(invitationEmail, ok)
await invitationEmail.close()

console.log('Historical identity association independent of registration (MIG-063)')
const association = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await association.exec(STUBS)
for (const file of files) await association.exec(readFileSync(join(dir, file), 'utf8'))
await historicalAssociationChecks(association, ok)
await association.close()

console.log('Administrator consolidation of duplicate accounts (MIG-064)')
const consolidation = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await consolidation.exec(STUBS)
for (const file of files) await consolidation.exec(readFileSync(join(dir, file), 'utf8'))
await accountConsolidationChecks(consolidation, ok)
await consolidation.close()

console.log('Consolidation of the V2.2 member data (MIG-099)')
const consolidationV22 = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await consolidationV22.exec(STUBS)
for (const file of files) await consolidationV22.exec(readFileSync(join(dir, file), 'utf8'))
await consolidationV22Checks(consolidationV22, ok)
await consolidationV22.close()

console.log('Artist popularity (MIG-100)')
const popularity = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await popularity.exec(STUBS)
for (const file of files) await popularity.exec(readFileSync(join(dir, file), 'utf8'))
await artistPopularityChecks(popularity, ok)
await popularity.close()

console.log('Artist pictures (MIG-119)')
const pictures = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await pictures.exec(STUBS)
for (const file of files) await pictures.exec(readFileSync(join(dir, file), 'utf8'))
await artistPictureChecks(pictures, ok)
await pictures.close()

console.log('No invitation token in Auth identity records (MIG-066)')
const IDENTITY_TOKEN = '20261217150000_identity_invitation_token_scrub.sql'
const tokenFresh = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await tokenFresh.exec(STUBS)
for (const file of files) await tokenFresh.exec(readFileSync(join(dir, file), 'utf8'))
await identityInvitationTokenChecks(tokenFresh, ok)
await tokenFresh.close()
const tokenUpgrade = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await tokenUpgrade.exec(STUBS)
for (const file of upgradeNames().filter((name) => name < IDENTITY_TOKEN)) await tokenUpgrade.exec(migrationText(file))
await identityInvitationTokenUpgradeChecks(tokenUpgrade, ok, () => tokenUpgrade.exec(migrationText(IDENTITY_TOKEN)))
await tokenUpgrade.close()

console.log('Presales entered in Show Tracker and the bot reminders they keep (FT-0314)')
const showPresales = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showPresales.exec(STUBS)
for (const file of files) await showPresales.exec(readFileSync(join(dir, file), 'utf8'))
await showPresaleChecks(showPresales, ok)
await showPresales.close()

console.log('Bot service contract version 4: shows, presales, releases and Discord configuration (FT-0314, FT-0306)')
const botContract = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await botContract.exec(STUBS)
for (const file of files) await botContract.exec(readFileSync(join(dir, file), 'utf8'))
await botContractChecks(botContract, ok)
await botContract.close()

// Contract 4.7 and section 9 on a database that holds what the old bots left: reminders, follows and announced releases.
const V21 = '20261217140000'
const botMigration = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await botMigration.exec(STUBS)
for (const file of upgradeNames().filter((name) => name < V21)) await botMigration.exec(migrationText(file))
await botMigrationChecks(botMigration, ok, async () => { for (const file of upgradeNames().filter((name) => name >= V21)) await botMigration.exec(migrationText(file)) })
await botMigration.close()

console.log('Discord configuration in the Audit Log and the paged delivery history (FT-0317)')
const discordConfiguration = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await discordConfiguration.exec(STUBS)
for (const file of files) await discordConfiguration.exec(readFileSync(join(dir, file), 'utf8'))
await discordConfigurationAuditChecks(discordConfiguration, ok)
await discordConfiguration.close()

console.log('Event Bot off: Presales and Releases work while Shows is unset, and Shows queues only future jobs (FT-0317)')
const eventBotOff = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await eventBotOff.exec(STUBS)
for (const file of files) await eventBotOff.exec(readFileSync(join(dir, file), 'utf8'))
await eventBotOffChecks(eventBotOff, ok)
await eventBotOff.close()

console.log('Attendance-name sharing preference (FT-0305)')
const nameSharing = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await nameSharing.exec(STUBS)
for (const file of files) await nameSharing.exec(readFileSync(join(dir, file), 'utf8'))
await attendanceNameSharingChecks(nameSharing, ok)
await nameSharing.close()

console.log('Event companion: timetable, day-of information, planned sets and readiness checklist (FT-0171 to FT-0174)')
const eventCompanion = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await eventCompanion.exec(STUBS)
for (const file of files) await eventCompanion.exec(readFileSync(join(dir, file), 'utf8'))
await eventCompanionChecks(eventCompanion, ok)
await memberTimetableChecks(eventCompanion, ok)
await eventCompanion.close()

console.log('Notification engine: history, preferences, push devices, delivery worker, job ledger and show-change outbox (FT-0226, FT-0227, FT-0295)')
const notifications = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await notifications.exec(STUBS)
for (const file of files) await notifications.exec(readFileSync(join(dir, file), 'utf8'))
await notificationChecks(notifications, ok)
await notifications.close()

console.log('Manual SoundCloud artist profile links (FT-0124)')
const artistSoundcloud = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await artistSoundcloud.exec(STUBS)
for (const file of files) await artistSoundcloud.exec(readFileSync(join(dir, file), 'utf8'))
await artistSoundcloudChecks(artistSoundcloud, ok)
await artistSoundcloud.close()

// "Not on Spotify" (FT-0383, MIG-141), on its own instance.
const artistSpotifyAbsent = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await artistSpotifyAbsent.exec(STUBS)
for (const file of files) await artistSpotifyAbsent.exec(readFileSync(join(dir, file), 'utf8'))
await artistSpotifyAbsentChecks(artistSpotifyAbsent, ok)
await artistSpotifyAbsent.close()

console.log('Member directory: profile photos in the administrator list (FT-0031)')
const memberDirectory = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await memberDirectory.exec(STUBS)
for (const file of files) await memberDirectory.exec(readFileSync(join(dir, file), 'utf8'))
await memberDirectoryChecks(memberDirectory, ok)
await memberDirectory.close()

console.log('Account checklist dismissal (FT-0018)')
const accountChecklist = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await accountChecklist.exec(STUBS)
for (const file of files) await accountChecklist.exec(readFileSync(join(dir, file), 'utf8'))
await accountChecklistChecks(accountChecklist, ok)
await accountChecklist.close()

console.log('Guest attendance: an optional count for a Going member (FT-0315)')
const showGuests = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showGuests.exec(STUBS)
for (const file of files) await showGuests.exec(readFileSync(join(dir, file), 'utf8'))
await showGuestChecks(showGuests, ok)
await showGuests.close()

console.log('A show\'s day and its start: the same cases as in the application')
const showLifecycle = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showLifecycle.exec(STUBS)
for (const file of files) await showLifecycle.exec(readFileSync(join(dir, file), 'utf8'))
await showLifecycleChecks(showLifecycle, ok)
await showStatusChecks(showLifecycle, ok)
await showStatusFavoritesChecks(showLifecycle, ok)
await showStatusApplicationChecks(showLifecycle, ok)
await showLifecycle.close()

console.log('Personal Going calendar feed: credential, owner controls and the feed function (FT-0053)')
const calendarFeed = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await calendarFeed.exec(STUBS)
for (const file of files) await calendarFeed.exec(readFileSync(join(dir, file), 'utf8'))
await calendarFeedChecks(calendarFeed, ok)
await calendarFeed.close()

console.log('Calendar feed migration over the unregistered MIG-037 prototype objects (DR-256)')
const calendarFeedPrototype = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await calendarFeedPrototype.exec(STUBS)
for (const file of files) await calendarFeedPrototype.exec(readFileSync(join(dir, file), 'utf8'))
await calendarFeedPrototypeCleanupChecks(calendarFeedPrototype, migrationText('20261219150000_calendar_feed.sql'), ok)
await calendarFeedPrototype.close()

console.log('Performances: back-to-back sets, multiple sets, set labels and the post-show review record (V2.1 Task 6)')
const performances = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await performances.exec(STUBS)
for (const file of files) await performances.exec(readFileSync(join(dir, file), 'utf8'))
await performanceChecks(performances, ok)
await withRecapYears(performances, () => performanceApplicationChecks(performances, ok))
await performances.close()

console.log('Figures: one history through every place that counts shows, artists, venues and sets')
const figures = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await figures.exec(STUBS)
for (const file of files) await figures.exec(readFileSync(join(dir, file), 'utf8'))
await figuresChecks(figures, ok)
await venueDatesChecks(figures, ok)
await figures.close()
console.log('Show recycling bin and bulk removal (FT-0304, FT-0310)')
const showRecycling = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showRecycling.exec(STUBS)
for (const file of files) await showRecycling.exec(readFileSync(join(dir, file), 'utf8'))
await showRecyclingChecks(showRecycling, ok)
await showRecycling.close()

console.log('Manual artist consolidation (FT-0138)')
const artistMerge = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await artistMerge.exec(STUBS)
for (const file of files) await artistMerge.exec(readFileSync(join(dir, file), 'utf8'))
await artistMergeChecks(artistMerge, ok)
await artistMerge.close()

console.log('Audit-log actor exclusion (FT-0242)')
const auditExclusion = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await auditExclusion.exec(STUBS)
for (const file of files) await auditExclusion.exec(readFileSync(join(dir, file), 'utf8'))
await auditExclusionChecks(auditExclusion, ok)
await auditExclusion.close()

console.log('Show deletion by the member who added it (FT-0058)')
const showSelfDeletion = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showSelfDeletion.exec(STUBS)
for (const file of files) await showSelfDeletion.exec(readFileSync(join(dir, file), 'utf8'))
await showSelfDeletionChecks(showSelfDeletion, ok)
await showSelfDeletion.close()

console.log('One Passport stamp for every venue (MIG-117)')
const venueStamps = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await venueStamps.exec(STUBS)
for (const file of files) await venueStamps.exec(readFileSync(join(dir, file), 'utf8'))
await venueStampChecks(venueStamps, ok)
await venueStamps.close()
const venueStampsBefore = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await venueStampsBefore.exec(STUBS)
for (const file of files.filter((name) => name < '20270106000000')) await venueStampsBefore.exec(readFileSync(join(dir, file), 'utf8'))
await venueStampUpgradeChecks(venueStampsBefore, ok)
await venueStampsBefore.close()

console.log('A show saved with its set times and presale, and a new venue with its place (V2.2.5)')
const showDetails = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showDetails.exec(STUBS)
for (const file of files) await showDetails.exec(readFileSync(join(dir, file), 'utf8'))
await showDetailsChecks(showDetails, ok)
await showDetails.close()

console.log('Directory files saved in one step, and the history of imports and exports (V2.2.5)')
const dataTransfers = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await dataTransfers.exec(STUBS)
for (const file of files) await dataTransfers.exec(readFileSync(join(dir, file), 'utf8'))
await dataTransferChecks(dataTransfers, ok)
await venueGuideChecks(dataTransfers, ok)
await importCorrectionsChecks(dataTransfers, ok)
await memberChoicesChecks(dataTransfers, ok)
await dataTransfers.close()

console.log('The Journal: private cards and photos (V2.3.0)')
const journal = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await journal.exec(STUBS)
await journal.exec(JOURNAL_STORAGE_STUBS)
for (const file of files) await journal.exec(readFileSync(join(dir, file), 'utf8'))
await journalChecks(journal, ok)
await journal.close()

console.log('The Hall of Fame: favorite concerts, sets and festival editions chosen from a member\'s own history (FT-0389)')
const hallOfFame = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await hallOfFame.exec(STUBS)
for (const file of files) await hallOfFame.exec(readFileSync(join(dir, file), 'utf8'))
await hallOfFameChecks(hallOfFame, ok)
await hallOfFame.close()

console.log('Showdown: a member\'s own answers, kept per category and private (FT-0394)')
const showdown = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showdown.exec(STUBS)
for (const file of files) await showdown.exec(readFileSync(join(dir, file), 'utf8'))
await showdownChecks(showdown, ok)
await showdown.close()

console.log('Set of the Night: one favorite set of a show a member went to (FT-0391)')
const setOfTheNight = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await setOfTheNight.exec(STUBS)
for (const file of files) await setOfTheNight.exec(readFileSync(join(dir, file), 'utf8'))
await setOfTheNightChecks(setOfTheNight, ok)
await setOfTheNight.close()
const chosenSets = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await chosenSets.exec(STUBS)
for (const file of files) await chosenSets.exec(readFileSync(join(dir, file), 'utf8'))
await chosenSetIdentityChecks(chosenSets, ok)
await chosenSets.close()
const setOfTheNightApp = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await setOfTheNightApp.exec(STUBS)
for (const file of files) await setOfTheNightApp.exec(readFileSync(join(dir, file), 'utf8'))
await withRecapYears(setOfTheNightApp, () => setOfTheNightApplicationChecks(setOfTheNightApp, ok))
await setOfTheNightApp.close()
console.log('Studio: ticket stubs and dream festivals (V2.3.5)')
const studio = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await studio.exec(STUBS)
for (const file of files) await studio.exec(readFileSync(join(dir, file), 'utf8'))
await studioChecks(studio, ok)
await studio.close()

console.log('AI show packages in one transaction (V2.2.5)')
const showPackages = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await showPackages.exec(STUBS)
for (const file of files) await showPackages.exec(readFileSync(join(dir, file), 'utf8'))
await showPackageChecks(showPackages, ok)
await showPackages.close()

console.log('Only administrators change which group an existing show is in (MIG-143)')
const groupMembership = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await groupMembership.exec(STUBS)
for (const file of files) await groupMembership.exec(readFileSync(join(dir, file), 'utf8'))
await groupMembershipChecks(groupMembership, ok)
await groupMembership.close()

console.log('A member’s export of their own data (V2.2.5)')
const personalExports = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await personalExports.exec(STUBS)
for (const file of files) await personalExports.exec(readFileSync(join(dir, file), 'utf8'))
await personalExportChecks(personalExports, ok)
await personalExports.close()

console.log('Suspended accounts, planned deletions, codes and appeals (MIG-173)')
const accountStates = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await accountStates.exec(STUBS)
for (const file of files) await accountStates.exec(readFileSync(join(dir, file), 'utf8'))
await accountStatesChecks(accountStates, ok)
await accountStates.close()

console.log('An account goes for good, and a restored backup does not bring it back (MIG-174)')
const accountDeletion = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await accountDeletion.exec(STUBS)
for (const file of files) await accountDeletion.exec(readFileSync(join(dir, file), 'utf8'))
await accountDeletionChecks(accountDeletion, ok)
await accountDeletion.close()

console.log('Records of suspensions and deletions in two stores, and a restored backup brought up to date (MIG-178)')
const accountRecords = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await accountRecords.exec(STUBS)
for (const file of files) await accountRecords.exec(readFileSync(join(dir, file), 'utf8'))
await accountRecordsChecks(accountRecords, ok)
await accountRecords.close()

console.log('Connecting and removing a way to sign in (MIG-175)')
const signInMethods = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await signInMethods.exec(STUBS)
for (const file of files) await signInMethods.exec(readFileSync(join(dir, file), 'utf8'))
await signInMethodChecks(signInMethods, ok)
await signInMethods.close()

console.log('Operational alerts to the administrator (MIG-180)')
const adminAlerts = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await adminAlerts.exec(STUBS)
for (const file of files) await adminAlerts.exec(readFileSync(join(dir, file), 'utf8'))
await adminAlertChecks(adminAlerts, ok)
await adminAlerts.close()

console.log('New shows announced once, and Apple Music links added to release messages (V2.2.7)')
const newShows = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await newShows.exec(STUBS)
for (const file of files.filter((name) => name < '20270110000000')) await newShows.exec(readFileSync(join(dir, file), 'utf8'))
await newShows.exec("insert into public.shows (title, date_time, time_local, venue, city) values ('Here already', now() + interval '9 days', '20:00', 'Hall', 'Boston'), ('Here too', now() + interval '10 days', '20:00', 'Hall', 'Boston')")
for (const file of files.filter((name) => name >= '20270110000000')) await newShows.exec(readFileSync(join(dir, file), 'utf8'))
await earlierShowChecks(newShows, ok)
await newShowChecks(newShows, ok)
await releaseLinkChecks(newShows, ok)
await newShows.close()

// A festival's logo, banner and stage colours (FT-0174 extension, MIG-145), on its own instance.
const festivalBranding = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await festivalBranding.exec(STUBS)
for (const file of files) await festivalBranding.exec(readFileSync(join(dir, file), 'utf8'))
await festivalBrandingChecks(festivalBranding, ok)
await festivalBranding.close()

console.log('Permissions for single areas: the inventory, who may do what, and their life with an account (V2.3.6, FT-0408)')
const administration = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await administration.exec(STUBS)
for (const file of files) await administration.exec(readFileSync(join(dir, file), 'utf8'))
await administrationChecks(administration, ok)
await secretBadgePermissionsChecks(administration, ok)
await artistPermissionsChecks(administration, ok)
await releasePermissionsChecks(administration, ok)
await venuePermissionsChecks(administration, ok)
await groupPermissionsChecks(administration, ok)
await showPermissionsChecks(administration, ok)
await adminPermissionsChecks(administration, ok) // removes and joins accounts: last
await administration.close()

console.log('Who has a feature: nobody, selected members or everyone, and the checks before it (V2.3.6, FT-0407)')
const availability = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await availability.exec(STUBS)
for (const file of files) await availability.exec(readFileSync(join(dir, file), 'utf8'))
await featureAvailabilityChecks(availability, ok)
await availability.close()

console.log('Every optional feature can be turned off and on again: writes, jobs, alerts, records (V2.3.6, FT-0407, DEC-1080)')
const switches = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await switches.exec(STUBS)
for (const file of files) await switches.exec(readFileSync(join(dir, file), 'utf8'))
await featureSwitchChecks(switches, ok)
await switches.close()

console.log('The update to 2.3.6 keeps who has which feature (V2.3.6, FT-0407)')
const featureUpgrade = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await featureUpgrade.exec(STUBS)
for (const file of files.filter((name) => name < UPDATE_FROM)) await featureUpgrade.exec(readFileSync(join(dir, file), 'utf8'))
await featureUpgradeChecks(featureUpgrade, dir, files.filter((name) => name >= UPDATE_FROM), ok)
await featureUpgrade.close()

console.log('Corrections members ask for, and who answers them (V2.3.6, FT-0408)')
const corrections = new PGlite({ extensions: { pgcrypto, uuid_ossp, unaccent } })
await corrections.exec(STUBS)
for (const file of files) await corrections.exec(readFileSync(join(dir, file), 'utf8'))
await correctionsChecks(corrections, ok)
await corrections.close()

console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail ? 1 : 0)
