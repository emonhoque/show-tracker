// The privilege guard of the sign-in suite (LR-50, LR-50b), shared with tests/db/acl-guard.test.mjs, which runs the same judgment
// in seconds on the in-process database so that a missing or surplus grant is found before a real stack is started.
// Why here: this stack keeps Supabase's broad local default privileges (API roles get everything on new objects in
// `public`), the worst case, while hosted V2 is narrower. A migration that is correct here is correct everywhere.
// Rules: every non-owner privilege on a table, column, sequence, routine and the private schema must be on ALLOW below
// (so a NEW object with default privileges is flagged, not just known ones), and the hard rules hold whatever ALLOW says.
// A new object that is correctly locked down (nothing granted to anyone but its owner) needs no entry. One that the
// application uses needs an entry here in the same change as its migration, which is the point: the grant is deliberate.
export const API_ROLES = ['PUBLIC', 'anon', 'authenticated', 'service_role', 'bot_music', 'bot_presale']
export const PRIV = { SELECT: 'r', INSERT: 'a', UPDATE: 'w', DELETE: 'd', TRUNCATE: 'D', REFERENCES: 'x', TRIGGER: 't', MAINTAIN: 'm', USAGE: 'U', EXECUTE: 'X', CREATE: 'C' }
export const ACL_SQL = `
with ns as (select oid, nspname from pg_namespace where nspname in ('public', 'private')),
own_rel as (select c.oid, n.nspname || '.' || c.relname as name, c.relkind, c.relowner, c.relacl, c.relrowsecurity, c.reloptions
  from pg_class c join ns n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'S', 'f') and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')),
own_fn as (select p.oid, n.nspname || '.' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')' as name, p.proowner, p.proacl, p.prosecdef, p.proconfig
  from pg_proc p join ns n on n.oid = p.pronamespace
  where p.prokind in ('f', 'p') and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')),
acl as (
  select 'rel' k, r.name o, case e.grantee when 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end g, e.privilege_type p, e.is_grantable gr
    from own_rel r, aclexplode(coalesce(r.relacl, acldefault((case when r.relkind = 'S' then 's' else 'r' end)::"char", r.relowner))) e where e.grantee <> r.relowner
  union all
  select 'col', r.name || '.' || a.attname, case e.grantee when 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end, e.privilege_type, e.is_grantable
    from own_rel r join pg_attribute a on a.attrelid = r.oid and a.attacl is not null and not a.attisdropped, aclexplode(a.attacl) e where e.grantee <> r.relowner
  union all
  select 'fn', f.name, case e.grantee when 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end, e.privilege_type, e.is_grantable
    from own_fn f, aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) e where e.grantee <> f.proowner
  union all
  select 'nsp', n.nspname, case e.grantee when 0 then 'PUBLIC' else pg_get_userbyid(e.grantee) end, e.privilege_type, e.is_grantable
    from pg_namespace n, aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) e where n.nspname = 'private' and e.grantee <> n.nspowner)
select json_build_object(
  'acl', (select coalesce(json_agg(json_build_object('k', k, 'o', o, 'g', g, 'p', p, 'gr', gr)), '[]'::json) from acl),
  'rels', (select coalesce(json_agg(json_build_object('name', name, 'kind', relkind::text, 'rls', relrowsecurity, 'opts', coalesce(reloptions, '{}'))), '[]'::json) from own_rel),
  'fns', (select coalesce(json_agg(json_build_object('name', name, 'definer', prosecdef, 'cfg', coalesce(proconfig, '{}'))), '[]'::json) from own_fn))`
export const ALLOW = new Set()
export const allow = (k, o, g, privs, into = ALLOW) => into.add(`${k} ${o} ${g} ${[...privs].sort().join('')}`)
const SERVICE_TABLES = ['artists', 'discord_annual_posts', 'merch_item_images', 'merch_items', 'releases', 'rsvps', 'secret_badge_definitions', 'show_costs', 'shows', 'user_artists', 'user_badges',
  'profiles', 'app_admins', 'invitations', 'legacy_identities', 'invitation_legacy_identities']
for (const t of SERVICE_TABLES) allow('rel', 'public.' + t, 'service_role', t === 'user_badges' || t === 'secret_badge_definitions' ? 'r' : 'arwd')
allow('rel', 'public.show_lineup', 'service_role', 'r') // normalized badge inputs; no writes (MAINT-09.3a)
// G-07a (MIG-054): the Discord RSVP bot is retired. Its two tables are preserved history, read-only for the service role; the
// music and presale bots never write them.
for (const t of ['discord_rsvps', 'discord_user_mapping']) allow('rel', 'public.' + t, 'service_role', 'r')
// WP-02 (MIG-053): the decision record is insert-only for the server (public.create_artist_with_decision); nobody reads it directly.
allow('rel', 'public.artist_identity_decisions', 'service_role', 'a')
// Bot service contract 4: the show job queue and the release history are read by the bot service and changed only through the claim
// and finish functions. Follows, the old reminder tables and the presale and configuration tables are granted to no API role.
allow('rel', 'public.show_announcement_jobs', 'service_role', 'r')
allow('rel', 'public.discord_release_posts', 'service_role', 'r')
// MAINT-12 (MIG-040): the evaluator reads venue city and group type, nothing else of either table.
for (const c of ['id', 'city']) allow('col', `public.venues.${c}`, 'service_role', 'r')
// V2.2.5: notifications name the time on the venue's clock.
allow('col', 'public.venues.time_zone', 'service_role', 'r')
// V2.2 (MIG-097): badge evaluation also reads a venue's region and country (the Explore Expert award and the region and country figures).
for (const c of ['region', 'country']) allow('col', `public.venues.${c}`, 'service_role', 'r')
// FT-0404 (MIG-127): a member's badges and goals are worked out for the preview of a venue's correction with the readings their own pages use.
for (const c of ['name', 'image_url', 'stamp_design']) allow('col', `public.venues.${c}`, 'service_role', 'r')
for (const c of ['id', 'type']) allow('col', `public.show_series.${c}`, 'service_role', 'r')
// Artist attendance (MAINT-09): readable under row level security, written only by two server functions.
export const ATTENDANCE_TABLES = ['show_attendance_selections', 'show_attendance_entries', 'member_attendance_state']
for (const t of ATTENDANCE_TABLES) allow('rel', 'public.' + t, 'service_role', 'r')
// The one deliberate owner-rights view (FT-0305, bot contract section 6): it reads member_preferences, which is owner-only, so the
// Discord bot service (service_role, select only) gets going counts and consent-filtered names evaluated at read time.
const OWNER_RIGHTS_VIEWS = ['public.show_attendance_public_summary']
allow('rel', 'public.show_attendance_public_summary', 'service_role', 'r')
for (const [t, p] of Object.entries({ profiles: 'r', artists: 'r', releases: 'r', user_badges: 'r', shows: 'rd', rsvps: 'rd', show_costs: 'rd', festival_costs: 'rd', merch_items: 'rd', merch_item_images: 'rd', user_artists: 'rd', show_ticket_status: 'rd', show_ticket_private: 'r', show_series: 'r', show_lineup: 'r', venues: 'r', venue_aliases: 'r', member_preferences: 'r', ...Object.fromEntries(ATTENDANCE_TABLES.map((t) => [t, 'r'])),
  // FT-0171 (event companion): the timetable and day-of information are member-readable under RLS; any member writes the timetable
  // (MIG-082) and only administrators write day-of information; planned sets are member-readable, the checklist owner-only; each member
  // writes only their own rows. The timetable's "last edited by" stamp (MIG-082) is member-readable and written only by a trigger.
  show_schedule_items: 'rd', show_schedule_edits: 'r', show_companion: 'r', festival_info_items: 'rd', festival_branding: 'rd', artist_bucket_list: 'rd', artist_bucket_history: 'rd', member_goals: 'rd', explore_progress: 'r', explore_home_dismissal: 'r', artist_popularity: 'r', companion_set_picks: 'rd', companion_arrivals: 'rd', companion_checklist_items: 'rd',
  // FT-0226, FT-0227: a member reads, marks and deletes their own notifications and chooses their own preferences and settings;
  // administrators read the job ledger. Push devices and the delivery history are granted by column below.
  notifications: 'rd', notification_preferences: 'rd', notification_settings: 'rd', job_runs: 'r',
  // V2.1 Task 6 (FT-0074): the member's own post-show review record; written only through save_attendance_review, never read by statistics.
  attendance_reviews: 'r',
  // V2.3.0 (MIG-135): a member's own Journal cards and photos, read by their member only (not by administrators, not by the server role) and
  // written only through the functions below.
  journal_cards: 'r', journal_photos: 'r',
  // V2.3.3 (MIG-149): a member's own Set of the Night. Other members' picks come from show_sets_of_the_night, which decides what may be seen.
  sets_of_the_night: 'r',
  // V2.3.3 (MIG-165): names and pictures of the music members chose in Top Picks. Shared, without a member in it, and written only by the server role.
  music_references: 'r',
  // V2.3.5: a member's own ticket stubs and dream festivals, the same way.
  studio_creations: 'r' })) allow('rel', 'public.' + t, 'authenticated', p)
// FT-0226, FT-0227, FT-0295: the notification job (service role) reads choices, writes the history and the delivery ledger and runs
// the job ledger. The show-change outbox (a private table) is granted to no role; the job reaches it through three SECURITY DEFINER functions.
allow('rel', 'public.push_subscriptions', 'authenticated', 'd') // a member removes their own device; every readable column is granted individually below
allow('rel', 'public.notifications', 'service_role', 'arwd')
allow('rel', 'public.notification_deliveries', 'service_role', 'arwd')
allow('rel', 'public.job_runs', 'service_role', 'arwd')
allow('rel', 'public.push_subscriptions', 'service_role', 'rwd')
for (const t of ['notification_preferences', 'notification_settings']) allow('rel', 'public.' + t, 'service_role', 'r')
const MERCH = ['artist_name', 'artist_id', 'show_id', 'name', 'category', 'variant', 'quantity', 'condition', 'purchase_date', 'purchase_price_minor', 'currency', 'purchase_source', 'is_signed', 'is_limited_edition', 'is_custom', 'notes']
const SHOW = ['title', 'date_time', 'venue', 'ticket_url', 'notes', 'time_local', 'city', 'spotify_url', 'apple_music_url', 'google_photos_url', 'poster_url', 'ticket_provider']
const SERIES = ['name', 'description', 'artwork_url', 'type']
// Bundle 4 (MIG-059): a table readable by column, not as a whole. member_usernames.retired_at (the tombstone marker) is never granted.
const READ_COLUMNS = {
  member_usernames: ['username', 'user_id', 'claim_number', 'claimed_at'],
  // FT-0315, MIG-180: who brings how many guests, never when that changed. The member's own count is written only through set_my_guests.
  rsvp_guests: ['show_id', 'user_id', 'guests'],
  push_subscriptions: ['id', 'user_id', 'label', 'endpoint_digest', 'created_at', 'last_success_at'],
  notification_deliveries: ['id', 'user_id', 'channel', 'status', 'attempts', 'scheduled_for', 'sent_at', 'error_code', 'created_at'],
}
// Column grants (authenticated): [insert columns, update columns]
for (const [t, [ins, upd]] of Object.entries({
  profiles: [[], ['display_name', 'avatar_url', 'theme_id', 'appearance_mode', 'username', 'bio', 'pronouns']],
  shows: [[...SHOW, 'series_id', 'venue_id'], [...SHOW, 'series_id', 'venue_id']],
  artists: [['artist_name', 'disambiguation', 'spotify_id', 'spotify_url', 'image_url', 'is_active'], ['artist_name', 'disambiguation', 'spotify_id', 'spotify_url', 'image_url']],
  venues: [['name', 'city', 'address', 'image_url', 'region', 'country', 'time_zone'], ['name', 'city', 'address', 'image_url']],
  member_usernames: [['username', 'user_id', 'claim_number'], []],
  // FT-0226, FT-0227: a member may insert only their own achievement unlock (the policy fixes category and kind) and mark read or dismissed.
  notifications: [['user_id', 'category', 'kind', 'title', 'body', 'url', 'reason', 'topic', 'dedup_key', 'in_app'], ['read_at', 'dismissed_at']],
  notification_preferences: [['user_id', 'category', 'in_app', 'push'], ['in_app', 'push']],
  notification_settings: [['user_id', 'quiet_enabled', 'quiet_start', 'quiet_end', 'timezone', 'reminder_lead', 'lock_screen_details', 'festival_lead_minutes'], ['quiet_enabled', 'quiet_start', 'quiet_end', 'timezone', 'reminder_lead', 'lock_screen_details', 'festival_lead_minutes']],
  // A device's address and keys are never readable by an API role: only these columns, and the member's own rows by policy.
  push_subscriptions: [[], []],
  rsvp_guests: [[], []],
  notification_deliveries: [[], []],
  member_preferences: [['user_id', 'show_expenses_by_default', 'share_attendance_names', 'account_checklist_dismissed_at', 'export_brand_name', 'passport_stamped', 'feature_visibility', 'music_service', 'maps_service', 'recap_posters', 'journal_view', 'showdown'], ['show_expenses_by_default', 'share_attendance_names', 'account_checklist_dismissed_at', 'export_brand_name', 'passport_stamped', 'feature_visibility', 'music_service', 'maps_service', 'recap_posters', 'journal_view', 'showdown']],
  show_series: [SERIES, SERIES],
  show_costs: [['show_id', 'user_id', 'category', 'amount_minor', 'currency', 'note'], ['category', 'amount_minor', 'currency', 'note']],
  // FT-0097 (MIG-089): festival-wide expenses are owner-private exactly like show_costs, keyed by the festival group.
  festival_costs: [['series_id', 'user_id', 'category', 'amount_minor', 'currency', 'note'], ['category', 'amount_minor', 'currency', 'note']],
  merch_items: [['user_id', ...MERCH], MERCH],
  merch_item_images: [['merch_item_id', 'image_url', 'display_order'], ['image_url', 'display_order']],
  user_artists: [['user_id', 'artist_id'], []],
  show_ticket_status: [['show_id', 'user_id', 'status'], ['status']],
  show_ticket_private: [['show_id', 'user_id', 'question_state', 'provider_override', 'access_method'], ['question_state', 'provider_override', 'access_method', 'updated_at']],
  show_schedule_items: [['show_id', 'kind', 'label', 'entry_id', 'stage', 'starts_at', 'ends_at'], ['kind', 'label', 'entry_id', 'stage', 'starts_at', 'ends_at']],
  show_companion: [['show_id', 'details', 'hidden'], ['details', 'hidden']],
  // V2.2 WS-F (D-06, MIG-091): administrator-written festival information and accent colour.
  festival_info_items: [['series_id', 'kind', 'title', 'body', 'url', 'sort_order'], ['kind', 'title', 'body', 'url', 'sort_order']],
  festival_branding: [['series_id', 'accent', 'logo_url', 'banner_url', 'stage_colors'], ['accent', 'logo_url', 'banner_url', 'stage_colors']],
  artist_bucket_list: [['artist_id', 'alerts'], ['alerts']],
  // V2.2 WS-J (MIG-093, MIG-095): a member's own goals; the goal can be edited and its celebration claimed.
  member_goals: [['kind', 'target', 'artist_id', 'period_kind', 'period_start', 'period_end'], ['kind', 'target', 'artist_id', 'period_kind', 'period_start', 'period_end', 'celebrated_at']],
  // V2.2 WS-K (MIG-097): a member's own Explore progress and the closing of the Home entry.
  explore_progress: [['guide_key', 'revision'], ['revision']],
  explore_home_dismissal: [['dismissed_at'], []],
  companion_set_picks: [['user_id', 'item_id'], []],
  companion_arrivals: [['user_id', 'show_id'], []],
  companion_checklist_items: [['user_id', 'show_id', 'builtin', 'label', 'done'], ['done']],
  attendance_reviews: [['user_id', 'show_id', 'status', 'reviewed_at'], ['status', 'reviewed_at']],
})) {
  for (const c of new Set([...ins, ...upd, ...(READ_COLUMNS[t] ?? [])])) allow('col', `public.${t}.${c}`, 'authenticated', (ins.includes(c) ? 'a' : '') + (upd.includes(c) ? 'w' : '') + (READ_COLUMNS[t]?.includes(c) ? 'r' : ''))
}
// 20270203000000: the music bot reads the catalogue, notes when an artist was checked, adds releases and corrects their facts, and keeps the yearly posts.
// The presale bot has no table. What both may run is in ROUTINES. tests/db/bot-roles.test.mjs compares the same lists with what the roles can really do.
for (const c of ['id', 'artist_name', 'spotify_id', 'spotify_url', 'image_url', 'is_active', 'last_checked']) allow('col', `public.artists.${c}`, 'bot_music', c === 'last_checked' ? 'rw' : 'r')
for (const t of ['releases', 'discord_annual_posts']) allow('rel', 'public.' + t, 'bot_music', t === 'releases' ? 'r' : 'rd')
for (const c of ['artist_id', 'spotify_id']) allow('col', `public.releases.${c}`, 'bot_music', 'a')
for (const c of ['name', 'release_type', 'release_date', 'spotify_url', 'image_url', 'total_tracks', 'external_urls', 'artists']) allow('col', `public.releases.${c}`, 'bot_music', 'aw')
for (const c of ['id', 'event_key', 'event_year', 'guild_id', 'channel_id']) allow('col', `public.discord_annual_posts.${c}`, 'bot_music', 'a')
// Routine execution. Intentional exceptions: anon runs only the pre-authentication registration-mode lookup and what an invitation link says
// about itself (MIG-108); Auth runs only the hook.
export const ROUTINES = {
  anon: ['public.get_registration_mode()', 'public.invitation_preview(text)'],
  authenticated: ['public.get_registration_mode()', 'public.invitation_preview(text)', 'private.is_member()', 'private.is_admin()', 'public.claim_my_legacy_identities()', 'private.get_registration_settings()', 'private.set_registration_mode(text, integer)',
    'private.list_registration_members(integer)', 'public.get_registration_settings()', 'public.set_registration_mode(text, integer)', 'public.list_registration_members(integer)', 'public.save_my_ticket(uuid, text, text, text)', 'public.set_my_rsvp(uuid, text)', 'private.open_companion_show_ids()',
    'public.set_show_lineup(uuid, jsonb, integer)', 'public.save_show(uuid, jsonb, jsonb, integer)', 'public.delete_unused_artist(uuid)', 'public.set_my_username(text)', 'public.member_badges(uuid)', 'private.is_reserved_username(text)',
    'public.set_my_expense_visibility(boolean)', 'public.set_my_attendance_name_sharing(boolean)', 'public.set_my_feature_visibility(text, boolean)', 'public.set_my_link_service(text, text)', 'public.set_my_recap_posters(text, jsonb)', 'public.add_my_passport_stamps(text[])', 'public.dismiss_my_account_checklist()', 'public.show_attendee_summary(uuid)', 'public.attendance_overrides(uuid[])', 'public.claimed_duplicate_rsvps(uuid[])',
    'public.attendance_review_shows(uuid[])', 'public.confirm_attendance_selection(uuid, integer)', 'public.global_search(text)', 'private.search_key(text)', 'private.search_rank(text, text, text)',
    'public.admin_audit_log(jsonb)', 'public.admin_audit_actors()', 'public.claim_badge_notifications()',
    // V2.2 (MIG-106): the member takes awards they have seen revealed off their own list.
    'public.complete_badge_reveals(text[])',
    // V2.2 (MIG-107): the member lists an artist they have seen again; the earlier listing is kept.
    'public.relist_bucket_artist(uuid)', 'public.restore_bucket_artist(uuid, timestamp with time zone, boolean)',
    // MAINT-15 (MIG-041, MIG-043): release association reads and slug resolution, under the member's own RLS.
    'public.release_feed(date)', 'public.artist_releases(uuid, date)', 'public.resolve_entity_slug(text, text)',
    // MAINT-16 (MIG-044): the member's own one-time introduction claim.
    'public.claim_introduction()',
    // MAINT-17 (MIG-045): the operation of an import. Each refuses anyone but an administrator; the private ones are reachable only
    // from run_show_package (the private schema is not exposed), and import_name_key only normalizes its argument.
    'public.begin_show_import(uuid, text, integer, text[])', 'public.record_show_import_poster(uuid, text, text)', 'public.show_import_status(uuid)',
    'public.release_show_import_posters(uuid)', 'private.claim_show_import(uuid, text)',
    'private.complete_show_import(uuid, jsonb)', 'private.import_duplicate_kind(text, text, uuid, text, text, text[], text, text, uuid, text, text, text[])',
    'private.import_name_key(text)',
    // MAINT-17B (MIG-046): the checked Edit Show save is a member-level invoker wrapper around save_show; the lock helper only takes
    // the existing badge write fence and refuses non-members.
    'public.save_show_checked(uuid, jsonb, jsonb, integer, jsonb)',
    // V2.2.5 (DEC-946): the same save with set times and a presale in one transaction, a member-level invoker function.
    'public.save_show_details(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb)',
    // V2.2.5 (DEC-951): directory files and the history of imports and exports. Each refuses anyone but an administrator; the private ones are
    // reachable only from the public ones, and check_import_expected only compares its arguments.
    'public.run_data_import(uuid, text, text, text, integer, jsonb, jsonb, text)', 'public.save_show_correction(uuid, jsonb, jsonb, integer, jsonb, jsonb, jsonb, text)', 'public.record_data_export(uuid, text, text, text, integer)',
    'public.admin_data_transfers(timestamp with time zone, uuid)', 'private.check_import_expected(text, jsonb, jsonb, jsonb)',
    // MIG-139 (V2.3.1): the parts of an import that need more rights; each asks for an administrator itself.
    'private.check_import_epoch(text)', 'private.keep_import_holds(text, uuid[], jsonb, text)', 'private.quiet_show_text(uuid)',
    'private.apply_directory_change(text, uuid, jsonb, jsonb)', 'private.keep_data_transfer(uuid, text, text, text, text, integer, text, jsonb)',
    // V2.2.5 (FT-0250): a member's own export, only the signed-in member; it notes a time and answers how long to wait.
    'public.begin_personal_export()',
    // MIG-190: the switches, the newest attempts and the test of the administrator alerts; each requires a full administrator inside.
    'public.admin_alert_status()', 'public.set_admin_alert_switch(text, boolean)', 'public.claim_admin_alert_test()', 'public.begin_upload(uuid)',
    // MIG-192: how much each feature is used, in finished numbers without a member; it requires a full administrator inside.
    'public.admin_feature_usage()',
    // MIG-193: the caller's own last activity, noted and read; the member list requires a full administrator inside.
    'public.note_my_activity()', 'public.my_last_active()', 'public.admin_member_directory(integer, text)',
    // FT-0414: Spotify metadata refresh status, switch and daily request totals (full administrators only).
    'public.admin_spotify_refresh_status()', 'public.set_spotify_refresh_enabled(boolean)', 'public.admin_spotify_refresh_daily_totals(integer)',
    // V2.2.5: one approved AI show package. Administrators only; an invoker function over the checked saves above.
    'public.run_show_package(uuid, text, jsonb)', 'private.add_import_extras(uuid, jsonb, jsonb)',
    'private.lock_checked_show_write()',
    // MAINT-19A (MIG-047): the member's own batch expense save, an invoker function under the existing show_costs policies.
    'public.save_show_costs(uuid, jsonb, jsonb)',
    // MAINT-20 (MIG-050): administrator-only Apple Music profile writes and the shared request budget; each checks private.is_admin() inside.
    'public.set_artist_apple_music(uuid, text, text, text)', 'public.link_artists_apple_music(jsonb)', 'public.claim_apple_music_request(text)',
    // FT-0124: administrator-only SoundCloud profile link writer; SECURITY DEFINER, checks private.is_admin() inside. The soundcloud_url column is read through the existing artists select grant and has no write grant.
    'public.set_artist_soundcloud(uuid, text, text)', 'public.set_artist_platform_absent(uuid, text, boolean)',
    // MAINT-21 (MIG-051): administrator-only release links, the matching switch and the Release Management reads; each checks private.is_admin() inside.
    'public.set_release_apple_music(uuid, text, text, text, text, boolean)', 'public.set_release_apple_music_search(uuid, boolean)',
    'public.set_apple_music_release_matching(boolean)', 'public.admin_release_apple_music(jsonb)', 'public.admin_apple_music_release_status()',
    'public.retry_failed_release_apple_music()',
    // MAINT-22 (MIG-052): administrator directories, venue aliases, consolidation and the data overview; each public function
    // checks private.is_admin() inside. The private helpers only normalize text or list duplicate suggestions under the
    // caller's own RLS (the directories call them as the administrator).
    'public.admin_show_directory(jsonb)', 'public.admin_venue_directory(jsonb)', 'public.admin_venue_duplicates()',
    'public.add_venue_alias(uuid, text)', 'public.remove_venue_alias(uuid, text)', 'public.merge_venues(uuid, uuid, integer)',
    'public.admin_data_overview()', 'private.venue_key(text)', 'private.venue_loose_key(text)', 'private.venue_duplicate_pairs()',
    'private.admin_like(text)',
    // MIG-142: the show directory asks these as the administrator who calls it; each reads only what every member may read.
    'private.is_placeholder_venue(text)', 'private.show_clock_differs(timestamp with time zone, text, text)', 'private.same_city_text(text, text)',
    'private.linkable_shows()', 'private.venue_text_differs(uuid, text, text)',
    // WP-02 (MIG-053): administrator-only identity link, review list and review; each is SECURITY DEFINER and checks private.is_admin() inside.
    'public.link_artist_spotify(uuid, text, text, text, text, jsonb)', 'public.list_artist_identity_decisions(text, integer)',
    'public.review_artist_identity_decision(uuid, text, text)',
    // Bundle 4 (MIG-059): the administrator's member removal. Both are SECURITY DEFINER, check private.is_admin() inside and refuse anyone else.
    'public.admin_member_removal_preview(uuid)', 'public.admin_remove_member(uuid, text, text)',
    // MIG-063: the administrator's historical association and release. Each is SECURITY DEFINER and checks private.is_admin() inside.
    'public.admin_history_association_preview(uuid, uuid[])', 'public.admin_associate_history(uuid, uuid[], text, text)',
    'public.admin_member_history(uuid)', 'public.admin_release_history(uuid, uuid, text)',
    // FT-0314: presales. The only access a member has to the presale tables; each is SECURITY DEFINER, requires a member and lets only the creator or an administrator change a presale.
    'public.save_show_presale(uuid, uuid, text, timestamp with time zone, text, text, text, text)', 'public.cancel_show_presale(uuid)', 'public.list_show_presales(uuid)',
    // Discord configuration and delivery history. Each is SECURITY DEFINER and refuses anyone but an administrator.
    'public.admin_discord_settings()', 'public.admin_set_discord_server(text, text)', 'public.admin_set_discord_destination(text, text, text, date, text)',
    'public.admin_discord_deliveries(text, text, integer, integer)',
    // FT-0171: the timetable save (any member, MIG-082) and the administrator's day-of information save. Both are SECURITY INVOKER and check
    // private.is_member() or private.is_admin() inside; the RLS policies decide every write.
    'public.save_show_schedule(uuid, jsonb, uuid[])', 'public.save_show_companion(uuid, text, boolean)',
    // MIG-146: the same save for a day on which stages were renamed, and the SECURITY DEFINER step inside it that moves their festival colours (members only).
    // MIG-147: the rename reaches every day of the festival edition, which the SECURITY INVOKER step festival_edition names.
    'public.save_show_schedule_renamed(uuid, jsonb, uuid[], jsonb)', 'private.carry_stage_colors(uuid, text[], jsonb)', 'private.festival_edition(uuid)',
    // MIG-148: the same saves, refused when a stage the editor had loaded was renamed or changed meanwhile. SECURITY INVOKER, members only.
    'public.save_show_schedule_opened(uuid, jsonb, uuid[], jsonb, jsonb)',
    // FT-0315: the member's own guest count. SECURITY DEFINER; takes the member from auth.uid() and requires a Going RSVP of their own.
    'public.set_my_guests(uuid, integer)',
    // FT-0053: a member's own calendar feed credential. Each is SECURITY DEFINER (the credential table has no API privilege), requires a member and acts on auth.uid() only.
    'public.get_my_calendar_feed()', 'public.rotate_my_calendar_feed(text)', 'public.revoke_my_calendar_feed()',
    // FT-0227: the member's own device registration (SECURITY DEFINER, takes the member from auth.uid()), their saved choices (SECURITY INVOKER,
    // own-row policies decide) and the administrator-only delivery summary (SECURITY INVOKER, administrator-only policies decide).
    'public.register_push_subscription(text, text, text, text)', 'public.save_my_notification_settings(jsonb, jsonb)', 'public.admin_notification_summary()',
    // V2.1 Task 6 (FT-0074): the member's own post-show review answer. SECURITY INVOKER; the attendance_reviews policies decide the write.
    'public.save_attendance_review(uuid, text)',
    // V2.1 Task 7 (FT-0304, FT-0310): the show recycling bin. Each public function is SECURITY DEFINER and requires an administrator inside;
    // private.show_is_recycled backs the restrictive row-level policies, so the role evaluating them must be able to run it (members only).
    'public.recycle_shows(uuid[], text)', 'public.restore_recycled_shows(uuid[])', 'public.purge_recycled_shows(uuid[])',
    'public.admin_recycled_shows(jsonb)', 'public.admin_show_recycle_preview(uuid[])', 'private.show_is_recycled(uuid)',
    // V2.1 Task 7 (FT-0138): manual artist consolidation. SECURITY DEFINER; both require an administrator inside.
    'public.admin_artist_merge_preview(uuid, uuid)', 'public.admin_merge_artists(uuid, uuid, text, jsonb)',
    // MIG-085: the recycling bin as one array, which the restrictive row-level policies read once per query (members only, like
    // show_is_recycled beside it). MIG-086: Recap's year list, SECURITY INVOKER, so the shows policies decide what it sees.
    'private.recycled_show_ids()', 'public.started_show_years(timestamp with time zone)',
    // FT-0058 (MIG-088): the member who added a show deletes it within 60 minutes. Both are SECURITY DEFINER with the caller taken from auth.uid(); the
    // deletion only moves the show to the recycling bin. The creator table and the other helpers have no grant.
    'public.delete_my_show(uuid)', 'public.my_show_self_delete_windows(uuid[])',
    // What a member's offline copy is made of, as one digest, with their own rights (DR-474 (5)).
    'public.offline_copy_version(timestamp with time zone, timestamp with time zone, timestamp with time zone)',
    // FT-0097 (MIG-089): a member's festival-wide expense batch save, an invoker function under the owner-only festival_costs policies.
    // FT-0321 (MIG-090): an administrator sets a venue's time zone (checked inside the function).
    'public.save_festival_costs(uuid, jsonb, jsonb)', 'public.set_venue_time_zone(uuid, text)',
    // V2.2: an administrator sets a venue's region and country (MIG-094); the Explore administrator counts (MIG-097); the Past shows search and its text fold (MIG-098);
    // the artist popularity import (MIG-100): seven functions, each requiring an administrator inside; the snapshot table is member-readable (MIG-100).
    'public.set_venue_region(uuid, text, text)', 'public.admin_explore_counts()', 'public.search_past_show_ids(text, text, text, timestamp with time zone, integer, integer)', 'private.past_search_fold(text)',
    'public.claim_popularity_request()', 'public.begin_popularity_batch()', 'public.end_popularity_batch()', 'public.next_popularity_artists(integer, integer, boolean)',
    'public.start_popularity_refresh(integer)', 'public.record_artist_popularity(uuid, integer, text, jsonb)', 'public.popularity_status(integer)',
    // V2.3.4 (FT-0293, MIG-152): an administrator postpones, cancels, reschedules or restores a show (checked inside the function).
    'public.set_show_lifecycle(uuid, text, jsonb, timestamp with time zone, text, jsonb, text)',
    // FT-0382 (MIG-117): an administrator chooses a venue's Passport stamp (checked inside the function).
    'public.set_venue_stamp(uuid, integer, uuid)',
    // FT-0404 (MIG-126): the zone a show's date is read in, used by the invoker function behind Recap's year list.
    'private.show_zone(text)',
    // FT-0404 (MIG-127): badges that wait for a decision. Both are SECURITY DEFINER and require an administrator inside.
    'public.admin_badge_holds()', 'public.decide_badge_hold(uuid, boolean)',
    // The venue guides' switch (MIG-130): on, preview or off for the caller; a preview only for an administrator (checked inside the function).
    
    // V2.3.6 (MIG-156, MIG-157): what a member may administer. Each public function is SECURITY DEFINER; the two private ones are asked by them and by
    // table rules: private.may() answers only about the caller, private.require_permission() refuses. Who has what is seen and changed by full administrators.
    'private.may(text)', 'private.require_permission(text)', 'public.my_admin_access()', 'public.admin_access_overview()', 'public.set_admin_permissions(uuid, text[], text[])',
    'public.admin_secret_badges()', 'public.create_secret_badge(text, text, text, text, text)', 'public.change_secret_badge(uuid, text, text, text, boolean)', 'public.delete_secret_badge(uuid)',
    'public.revoke_secret_badge(uuid, text, integer, integer)', 'public.reactivate_secret_badge(uuid, text)',
    // V2.3.6 (MIG-158): who has a feature. The first answers for the caller; the others require a full administrator inside.
    'public.my_features()', 'public.admin_features()', 'public.apply_feature_changes(text, jsonb)',
    // V2.3.6 (MIG-167): the restrictive rules on what members write themselves (expenses, merchandise, goals, bucket list, Concert Day) ask it with the member's
    // own rights. It answers yes or no about the caller alone, no more than public.my_features() tells them. private.require_feature() stays without a right.
    'private.feature_open(text)',
    // V2.3.6 (MIG-159): corrections. The first four answer an active member about their own requests; the last three ask for the "manage" permission of the kind of record.
    'public.correction_form(text, uuid)', 'public.send_correction(text, uuid, text, jsonb, text, text)', 'public.my_corrections()', 'public.withdraw_correction(uuid)',
    'public.count_open_corrections()', 'public.admin_corrections(text, text, integer, uuid)', 'public.answer_correction(uuid, text, text)',
    // V2.3.6 (MIG-160, MIG-162, MIG-163): what a route did with the server key before, each asking for its permission inside.
    'public.unlink_artist_spotify(uuid, text)', 'public.delete_unused_venue(uuid)', 'public.delete_group(uuid)',
    // The Journal (MIG-135, MIG-137): the member's own cards and photos (SECURITY DEFINER, the member is auth.uid(), each requires a member), its switch, the
    // preferred gallery (SECURITY INVOKER), and for administrators the totals of the store and its limits (checked inside). private.journal_open() backs the
    // rule for adding a file to the private store.
    'public.my_journal_storage()', 'public.reserve_journal_photo(uuid, uuid, text, integer)', 'public.confirm_journal_photo(uuid)',
    'public.save_journal_card(uuid, uuid, uuid, integer, jsonb, jsonb, text, uuid, uuid[])', 'public.delete_journal_card(uuid, integer)',
    // V2.3.3 (MIG-149): the member's own Set of the Night, and which picks of a show may be seen. Written only through these.
    // V2.3.3 (MIG-150, MIG-151): the member's own Hall of Fame and any member's as others may see it; their own Showdown answers (SECURITY INVOKER).
    'public.set_my_hall_of_fame(jsonb, jsonb)', 'public.member_hall_of_fame(uuid)', 'public.set_my_showdown(text, jsonb)',
    'public.save_set_of_the_night(uuid, uuid[])', 'public.clear_set_of_the_night(uuid)', 'public.show_sets_of_the_night(uuid)',
    'public.set_my_journal_view(text)', 'private.journal_open()', 'public.admin_journal_store()', 'public.set_journal_limits(integer, integer)',
    // Studio: the member's own stubs and festivals (SECURITY DEFINER, the member is auth.uid(), each requires a member) and its switch.
    'public.tear_studio_stub(uuid, uuid, uuid, jsonb, jsonb)', 'public.note_studio_stub(uuid, uuid, integer, text)', 'public.save_studio_festival(uuid, uuid, integer, jsonb)',
    'public.delete_studio_creation(uuid, integer)', 
    // V2.3.7 (MIG-173 to MIG-175): the member's own account state and sign-in methods, and what full administrators decide about an account.
    'public.my_account_status()', 'public.keep_my_account()', 'public.appeal_my_deletion(text)', 'public.account_functions()', 'public.my_sign_in_methods()',
    'public.admin_suspend_account(uuid, text)', 'public.admin_lift_suspension(uuid)', 'public.admin_release_deletion(uuid)', 'public.admin_plan_deletion(uuid, text, text)', 'public.admin_stop_deletion(uuid)', 'public.admin_stop_deletion_for_member(uuid, text)',
    // MIG-184: full administrators ask for a show to be announced on Discord.
    'public.show_announcement_state(uuid)', 'public.request_show_announcement(uuid, uuid)',
    'public.admin_note_password_reset(uuid)', 'public.admin_appeals(text, integer)', 'public.admin_answer_appeal(uuid, text, text)', 'public.admin_deletion_feedback()',
    // The list the policies ask that hide members who are leaving. The private schema is not exposed.
    'private.leaving_member_ids()',
    // FT-0296 (MIG-128): where a venue is and its guide. An invoker function that requires an administrator, over the checked directory change.
    'public.save_venue_guide(uuid, jsonb, jsonb)'],
  service_role: [
    // MIG-190: an operational report, the next alert that is due and how an attempt ended. Words of a fixed list and numbers only; none names a member.
    'public.report_admin_alert(text, text, text, text, jsonb, jsonb, boolean)', 'public.claim_admin_alert(text[], text[])', 'public.finish_admin_alert(bigint, text, text, text)',
    // V2.3.7 (MIG-173 to MIG-175, MIG-178): codes, appeals and deletions the server handles for a member it has checked, and the scheduled job's part of them.
    'public.account_functions()', 'public.request_deletion_code(uuid, uuid, text)', 'public.plan_own_deletion(uuid, uuid, text, text)', 'public.open_account_export(uuid, text)',
    'public.request_appeal_code(text, text, uuid, text)', 'public.enter_appeal_code(text, text, text, uuid)', 'public.appeal_status(text)', 'public.appeal_with_pass(text, text)',
    'public.keep_account_with_pass(text)', 'public.claim_account_reminders()', 'public.account_reminder_failed(uuid)', 'public.delete_due_account()', 'public.account_records_to_write(integer)',
    'public.account_record_written(text)', 'public.account_records_next()', 'public.account_records_failed(text)', 'public.compare_account_records(text[], text[])', 'public.unused_pictures_report()', 'public.take_unused_pictures(integer)', 'public.finish_unused_pictures(text[])',
    'public.request_method_code(uuid, uuid, text, text, text)', 'public.confirm_method_code(uuid, uuid, text, text, text)', 'public.connection_code_fits(uuid, uuid, text)', 'public.connection_returned(uuid, uuid, uuid)',
    'public.held_connection(uuid, uuid)', 'public.finish_connection(uuid, uuid, boolean)', 'public.clear_unfinished_connections()',
    // FT-0404 (MIG-126, MIG-127): the zone of a show, a venue's zone and start times saved together (the audited actor must be an administrator),
    // the badges held because of it, and the terms of a member's goals to say how many would change.
    'private.show_zone(text)', 'public.correct_venue_dates(uuid, text, text, jsonb, jsonb, text)', 'public.record_badge_holds(jsonb, text)',
    'public.badge_holds_of(uuid)', 'public.goal_terms_of(uuid)',
    // FT-0053: the calendar feed route's one function: a stored credential digest in, that member's Going shows (restricted fields) out, null for any other digest.
    'public.calendar_feed_events(text)', 'public.check_usage_counting(boolean, boolean)', 'public.note_uncounted_upload()',
    // FT-0396 (MIG-119): the daily artist picture job: which artists are due, and what Spotify answered for one of them.
    // V2.3.3 (MIG-165): keeps what Spotify said about a pasted link when a member saves it in Top Picks.
    'public.keep_music_references(jsonb)',
    'public.artist_pictures_due()', 'public.record_artist_picture(uuid, text, text, text)',
    // FT-0414: unified Spotify metadata refresh worker and Music Bot release check handoff.
    'public.spotify_refresh_begin(text, boolean)',
    'public.record_spotify_artist_refresh(uuid, text, text, text, text, text, text)',
    'public.record_spotify_release_refresh(uuid, text, text, text, date, integer, text, text, jsonb, text, text)',
    'public.record_spotify_reference_refresh(uuid, text, text, text, text, text, text)',
    'public.spotify_refresh_finish(uuid, text, jsonb, text, integer, text, integer, jsonb)',
    'public.mark_spotify_releases_checked(text[], text)',
    'public.bot_mark_spotify_releases_read(text[])',
    'public.show_announcement_payload(uuid)', 'public.recover_stale_announcement_claims()',
    // Bot service contract 4: the only writes the Discord bot service has. Each is SECURITY DEFINER and refuses another Discord server.
    'public.claim_presale_deliveries(integer)', 'public.finish_presale_delivery(uuid, text, text, text)', 'public.bot_list_presales(text, integer)',
    'public.bot_subscribe_presale(text, text, text)', 'public.bot_unsubscribe_presale(text, text, text)', 'public.bot_list_presale_subscribers(text, text)',
    'public.bot_cancel_presale_reminder(text, integer, text, boolean)', 'public.claim_requested_show_announcements(integer)', 'public.finish_show_announcement_job(uuid, text, text, text)',
    'public.claim_release_announcements(integer)', 'public.finish_release_announcement(uuid, text, text, text, text)', 'public.bot_get_discord_settings()',
    'public.bot_set_presale_settings(text, text, boolean, text, text, text)',
    // FT-0228 (MIG-132): the Apple Music link of a release message that is already posted.
    'public.claim_release_link_updates(integer)', 'public.finish_release_link_update(uuid, text, text, text)', 'public.release_links_waiting()',
    'public.bot_create_presale(text, text, text, timestamp with time zone, text, text)', 'public.bot_set_presale_code(text, integer, text, boolean, text)', 'private.is_member()', 'private.is_admin()', 'public.admin_apply_legacy_claims(uuid)', 'public.admin_seed_legacy_identities()',
    'public.save_attendance_selection(uuid, uuid, boolean, uuid[], integer, bigint, text, timestamp with time zone, jsonb)',
    'public.award_badges(uuid, text, jsonb)', 'public.read_badge_input_epoch()', 'public.record_badge_backfill(jsonb)',
    // MAINT-15 (MIG-042): achieved-date corrections of held awards.
    'public.correct_badge_dates(uuid, text, jsonb)',
    // MAINT-19F (MIG-048): global secret badge revocation; the function also requires an administrator as the audited actor.
    // MIG-049: the deliberate reversal of a revocation, same actor rules.
    // MAINT-21 (MIG-051): the scheduled release-matching worker (claims, results, summary) and its background request budget.
    'public.claim_apple_music_worker_request(text)', 'public.apple_music_release_worker_begin(text, integer, integer, uuid)',
    'public.apple_music_release_worker_record(bigint, uuid, uuid, text, text, text, text)', 'public.apple_music_release_worker_finish(bigint, jsonb, integer, text)',
    // WP-02 (MIG-053): the guarded creation of an identity together with its decision record (service role only).
    'public.create_artist_with_decision(jsonb, uuid, text, jsonb)',
    // Bundle 2 (MIG-055): the historical reconciliation marker and the double-count archive (service role only; no table is granted).
    'public.pending_legacy_reconciliation(uuid)', 'public.mark_legacy_reconciled(uuid, uuid[])', 'public.archive_double_counted_badges(uuid, text, uuid[], jsonb)',
    // B-122 (MIG-061): invitation emails and link regeneration. Each is SECURITY DEFINER and requires an administrator as the audited actor.
    'public.invitation_email_state(integer)', 'public.claim_invitation_email(uuid, timestamp with time zone, integer, integer)',
    'public.finish_invitation_email(bigint, text, text, text)', 'public.regenerate_invitation_link(uuid, text, integer)',
    // MIG-063: applying a new mapping to an address that is already verified.
    'public.admin_apply_invitation_claims(uuid)',
    // FT-0226, FT-0227, FT-0295: the scheduled notification job: the job lease, the delivery worker, the outbox, retention and the three active-member
    // readers (the last three are SECURITY DEFINER, read only, and return active members only).
    'public.start_job_run(text, integer)', 'public.finish_job_run(uuid, text, jsonb, text)', 'public.claim_notification_deliveries(integer, integer)',
    'public.complete_notification_delivery(uuid, text, text, integer)', 'public.read_due_notification_events(integer)', 'public.complete_notification_events(bigint[])',
    'public.run_notification_maintenance()', 'public.notification_active_members(uuid[])', 'public.notification_show_audience(uuid)',
    'public.notification_reminder_candidates(timestamp with time zone, timestamp with time zone)',
    // V2.1 Task 6 (FT-0074, DR-416): the attendance-review step reads active Going members of started shows with no review answer, their shows and festival days.
    'public.notification_review_candidates(timestamp with time zone, timestamp with time zone)', 'public.notification_review_shows(timestamp with time zone, timestamp with time zone)',
    'public.notification_series_days(uuid[], timestamp with time zone, timestamp with time zone)',
    // V2.2 WS-F (FT-0174, MIG-091): planned sets on another stage than the previous one, for the stage-change reminder step.
    'public.notification_festival_candidates(timestamp with time zone, timestamp with time zone)',
    'public.notification_bucket_list_candidates(timestamp with time zone)',
    // FT-0314: active members without a ticket for the presales about to start, for the presale step.
    'public.notification_presale_candidates(timestamp with time zone, timestamp with time zone)',
    // FT-0403 (MIG-131): the shows to announce as new, with the active members to tell.
    'public.notification_new_shows(timestamp with time zone)',
    // V2.2 WS-K (MIG-097): the Expert award, written by the server for the member who completed the catalogue.
    'public.award_show_tracker_expert(uuid, jsonb)',
    // The Journal's tidying (MIG-135): files that belong to no photo, for the scheduled job. It names no member and no card.
    'public.take_journal_files_to_delete(integer)', 'public.finish_journal_tidying(uuid[], integer)'],
  supabase_auth_admin: ['public.hook_before_user_created(jsonb)'],
  // 20270203000000: what each Discord bot calls, and nothing else.
  bot_music: ['public.bot_get_discord_settings()', 'public.recover_stale_announcement_claims()', 'public.claim_release_announcements(integer)',
    'public.finish_release_announcement(uuid, text, text, text, text)', 'public.release_links_waiting()', 'public.claim_release_link_updates(integer)',
    'public.finish_release_link_update(uuid, text, text, text)', 'public.bot_mark_spotify_releases_read(text[])'],
  bot_presale: ['public.bot_get_discord_settings()', 'public.recover_stale_announcement_claims()', 'public.bot_set_presale_settings(text, text, boolean, text, text, text)',
    'public.bot_create_presale(text, text, text, timestamp with time zone, text, text)', 'public.bot_set_presale_code(text, integer, text, boolean, text)',
    'public.bot_list_presales(text, integer)', 'public.bot_subscribe_presale(text, text, text)', 'public.bot_unsubscribe_presale(text, text, text)',
    'public.bot_list_presale_subscribers(text, text)', 'public.bot_cancel_presale_reminder(text, integer, text, boolean)', 'public.claim_presale_deliveries(integer)',
    'public.finish_presale_delivery(uuid, text, text, text)', 'public.claim_requested_show_announcements(integer)', 'public.show_announcement_payload(uuid)',
    'public.finish_show_announcement_job(uuid, text, text, text)'],
}
for (const [role, fns] of Object.entries(ROUTINES)) for (const f of fns) allow('fn', f, role, 'X')
for (const role of ['authenticated', 'service_role']) allow('nsp', 'private', role, 'U') // the private schema is not exposed; no table in it is granted to anyone

export function aclFacts(snap) {
  const m = new Map()
  for (const a of snap.acl) {
    const key = `${a.k} ${a.o} ${a.g}`
    const e = m.get(key) ?? { k: a.k, o: a.o, g: a.g, privs: new Set(), grantable: false }
    e.privs.add(PRIV[a.p] ?? a.p); e.grantable ||= a.gr; m.set(key, e)
  }
  return [...m].map(([key, e]) => ({ k: e.k, o: e.o, g: e.g, privs: [...e.privs].sort().join(''), grantable: e.grantable, text: `${key} ${[...e.privs].sort().join('')}` }))
}
/** Every violation, as "[category] detail". Empty means the state is exactly the allowlist and every hard rule holds. */
export function aclViolations(snap, allowed = ALLOW) {
  const out = [], v = (cat, msg) => out.push(`[${cat}] ${msg}`), facts = aclFacts(snap)
  const present = new Set(facts.map((f) => f.text))
  for (const f of facts) if (!allowed.has(f.text) || f.grantable) v('unexpected-privilege', f.text + (f.grantable ? ' WITH GRANT OPTION' : ''))
  for (const a of allowed) if (!present.has(a)) v('missing-privilege', a + ' (allowlisted but not granted)')
  for (const f of facts) {
    const { k, o, g } = f
    if (['rel', 'col'].includes(k) && API_ROLES.includes(g) && /[Dxtm]/.test(f.privs)) v('forbidden-privilege', `${f.text}: TRUNCATE, REFERENCES, TRIGGER and MAINTAIN are never granted to API roles`)
    if (k === 'fn' && g === 'PUBLIC') v('public-execute', `${o} is executable by PUBLIC`)
    if (k === 'fn' && g === 'anon' && !ROUTINES.anon.includes(o)) v('anon-execute', `${o} is executable by anon`)
    if (['rel', 'col'].includes(k) && g === 'anon') v('anon-relation-access', f.text)
    if (['rel', 'col'].includes(k) && g === 'PUBLIC') v('public-relation-access', f.text)
    if ((g === 'PUBLIC' || g === 'anon') && (o.startsWith('private.') || k === 'nsp')) v('private-access', f.text)
  }
  for (const r of snap.rels) {
    if (['r', 'p'].includes(r.kind) && !r.rls) v('rls-disabled', `${r.name} has row level security off`)
    if (r.kind === 'v' && !OWNER_RIGHTS_VIEWS.includes(r.name) && !r.opts.some((o) => /^security_invoker=(true|on)$/.test(o))) v('view-not-invoker', `${r.name} is a view without security_invoker`)
    if (r.kind === 'm' && r.name.startsWith('public.')) v('materialized-view', `${r.name}: no materialized views in API-reachable schemas without approval`)
  }
  for (const f of snap.fns) if (f.definer && !f.cfg.some((c) => c.startsWith('search_path='))) v('definer-search-path', `${f.name} is SECURITY DEFINER without a fixed search_path`)
  return out
}
