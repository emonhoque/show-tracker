// Real-Auth verification of the registration policy against a THROWAWAY LOCAL Supabase stack built from
// supabase/migrations (the real GoTrue, PostgREST and Postgres, with a local inbox). Synthetic credentials only:
// every address uses example.test and every password is generated per run. Keys are read from `supabase status` at
// run time and never printed or written. Refuses to run against anything but its own slot's API address (127.0.0.1:54421 in slot 0). It says nothing about
// the hosted V2 project, and Google and Discord cannot run on a local stack.
//
// Usage: npm run test:auth            starts the stack, runs the checks, removes the stack (needs Docker + Supabase CLI)
//        npm run test:auth -- --keep  leaves the stack running (stop it: supabase stop --no-backup --workdir .local/auth-stack)
//        ST_AUTH_SLOT=<n> npm run test:auth   runs in slot n (0 to 99) so several runs can be active at once: slot n has its own project id
//                                             (st-local-reg-test-<n>), ports 54420 + 10n to 54429 + 10n and folder .local/auth-stack-<n>
import { spawnSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { installDir } from '../helpers/database/migration-source.mjs'

const REPO = fileURLToPath(new URL('../../', import.meta.url)).split('\\').join('/').replace(/\/$/, '')
// A slot is a complete, separate stack: project id (so container, network and volume names), port block, working folder and results file all
// derive from it, so two runs in different slots share nothing and each one's cleanup touches only its own stack. Slot 0 is the default and
// keeps the original names (CI uses it).
const SLOT_TEXT = process.env.ST_AUTH_SLOT ?? '0'
if (!/^\d{1,2}$/.test(SLOT_TEXT)) throw new Error(`ST_AUTH_SLOT must be a whole number from 0 to 99, got "${SLOT_TEXT}"`)
const SLOT = Number(SLOT_TEXT)
const PROJECT_ID = SLOT === 0 ? 'st-local-reg-test' : `st-local-reg-test-${SLOT}`
const PORT_BASE = 54420 + 10 * SLOT
const DIR_NAME = SLOT === 0 ? 'auth-stack' : `auth-stack-${SLOT}`
const DIR = REPO + '/.local/' + DIR_NAME // git-ignored working directory
const API = `http://127.0.0.1:${PORT_BASE + 1}`
const MAIL = `http://127.0.0.1:${PORT_BASE + 4}`
const DB = `supabase_db_${PROJECT_ID}`

// --- Throwaway stack ----------------------------------------------------------
// Everything lives under the git-ignored .local/ directory. The project id (st-local-reg-test, plus -<slot>) and the
// ports (54420-54429 plus 10 per slot, see config.toml) avoid the CLI defaults, so an existing local Supabase project is untouched.
// CLI output goes to a log, not the terminal: `supabase start` prints the stack's (throwaway) keys.
const KEEP = process.argv.includes('--keep')
fs.mkdirSync(DIR + '/supabase/migrations', { recursive: true })
// Fail closed (WP-01): the child processes never inherit a database, Supabase project or token variable from the
// caller's shell, so the CLI cannot be pointed at a hosted project by an exported credential.
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
  !/^(NEXT_PUBLIC_)?SUPABASE_|^DATABASE_URL$|^POSTGRES_|^PG[A-Z]*$|^VERCEL_|^BLOB_/i.test(name)))
// The supported Supabase CLI line. Version 3 renamed [inbucket] to [local_smtp] in config.toml; older CLIs are not supported.
const SUPPORTED_CLI_MAJOR = 3
const version = spawnSync('supabase', ['--version'], { encoding: 'utf8', env: childEnv })
const cliVersion = (version.stdout ?? '').trim().match(/\d+\.\d+\.\d+/)?.[0]
if (version.error || !cliVersion) throw new Error('Could not run the Supabase CLI (install it, version ' + SUPPORTED_CLI_MAJOR + '.x): ' + (version.error?.message ?? 'no version reported'))
if (Number(cliVersion.split('.')[0]) !== SUPPORTED_CLI_MAJOR) throw new Error(`Unsupported Supabase CLI ${cliVersion}: this suite needs ${SUPPORTED_CLI_MAJOR}.x (tests/local-auth/README.md).`)
console.log(`Supabase CLI ${cliVersion}`)
const cli = (args) => {
  const log = fs.openSync(DIR + `/${args[0]}.log`, 'w')
  const result = spawnSync('supabase', [...args, '--workdir', DIR], { stdio: ['ignore', log, log], env: childEnv })
  if (result.error) throw new Error('Could not run the Supabase CLI: ' + result.error.message)
  return result.status ?? 1
}
const stopStack = () => { if (fs.existsSync(DIR + '/supabase/config.toml')) cli(['stop', '--no-backup']) }
stopStack() // always start from a fresh database built from the repository migrations
fs.rmSync(DIR + '/supabase/migrations', { recursive: true, force: true })
fs.mkdirSync(DIR + '/supabase/migrations', { recursive: true })
// config.toml is written for slot 0; every other slot gets the same file with its own project id and port block.
let configText = fs.readFileSync(REPO + '/tests/local-auth/config.toml', 'utf8')
if (SLOT !== 0) {
  let ports = 0
  configText = configText.replace(/^project_id = ".*"/m, `project_id = "${PROJECT_ID}"`)
    .replace(/^(\s*\w*port\s*=\s*)(5442\d)(\s*)$/gm, (_all, before, port, after) => { ports++; return before + (Number(port) + 10 * SLOT) + after }).replace('host.docker.internal:54428', `host.docker.internal:${PORT_BASE + 8}`)
  if (ports !== 7 || !configText.includes(`project_id = "${PROJECT_ID}"`)) throw new Error(`could not derive slot ${SLOT} from tests/local-auth/config.toml (${ports} ports changed, expected 7)`)
}
fs.writeFileSync(DIR + '/supabase/config.toml', configText)
console.log(`Slot ${SLOT}: project ${PROJECT_ID}, ports ${PORT_BASE} to ${PORT_BASE + 9}, folder .local/${DIR_NAME}`)
// The database is built from the install source: supabase/migrations by default (as `supabase db reset` would), or the consolidated baseline /
// the historical chain with ST_MIGRATION_SOURCE=baseline | chain (tests/helpers/database/migration-source.mjs).
const SOURCE = installDir()
const sourceFiles = fs.readdirSync(SOURCE).filter((f) => f.endsWith('.sql'))
for (const f of sourceFiles) fs.copyFileSync(SOURCE + '/' + f, DIR + '/supabase/migrations/' + f)
if (!KEEP) process.on('exit', stopStack)
console.log('Starting the local stack (the first start pulls Docker images)...')
// Only what the registration tests use: studio, imgproxy, edge-runtime, logflare, vector and postgres-meta are excluded.
if (cli(['start', '-x', 'studio,imgproxy,edge-runtime,logflare,vector,postgres-meta']) !== 0) throw new Error(`supabase start failed, see .local/${DIR_NAME}/start.log`)

const status = spawnSync('supabase', ['status', '-o', 'env', '--workdir', DIR], { encoding: 'utf8', env: childEnv })
const env = Object.fromEntries(status.stdout.split(/\r?\n/).map((l) => l.match(/^([A-Z_]+)="?(.*?)"?$/)).filter(Boolean).map((m) => [m[1], m[2]]))
if (env.API_URL !== API) throw new Error('Target is not the throwaway local stack. Aborting.')
const PUB = env.PUBLISHABLE_KEY, SEC = env.SECRET_KEY
if (!PUB || !SEC) throw new Error('local keys not found')

const results = []
const rec = (id, name, pass, detail = '') => {
  results.push({ id, name, status: pass ? 'PASS' : 'FAIL', detail })
  fs.writeFileSync(DIR + '/lr-results.json', JSON.stringify(results, null, 2))
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${id} ${name}${detail ? ' :: ' + detail : ''}`)
}
const sha = (v) => crypto.createHash('sha256').update(v).digest('hex')
const rand = (n = 5) => crypto.randomBytes(n).toString('hex')
const pause = (ms) => new Promise((r) => setTimeout(r, ms))

function psql(sql, flags = []) {
  const r = spawnSync('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', ...flags], { input: sql, encoding: 'utf8' })
  if (r.status !== 0) throw new Error('sql failed: ' + r.stderr.slice(0, 300))
  return r.stdout.trim()
}
const psqlAsync = (sql) => new Promise((resolve, reject) => {
  const c = spawn('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'])
  let err = ''; c.stderr.on('data', (d) => { err += d }); c.on('close', (code) => (code ? reject(new Error(err.slice(0, 200))) : resolve())); c.stdin.end(sql)
})
const rows = (q) => JSON.parse(psql(`select coalesce(json_agg(t), '[]'::json) from (${q}) t`))
const one = (q) => rows(q)[0]

// --- ACL guard (default-deny) -------------------------------------------------
// Why here: this stack keeps Supabase's broad local default privileges (API roles get everything on new objects in
// `public`), the worst case, while hosted V2 is narrower. A migration that is correct here is correct everywhere.
// Rules: every non-owner privilege on a table, column, sequence, routine and the private schema must be on ALLOW below
// (so a NEW object with default privileges is flagged, not just known ones), and the hard rules hold whatever ALLOW says.
// A new object that is correctly locked down (nothing granted to anyone but its owner) needs no entry. One that the
// application uses needs an entry here in the same change as its migration, which is the point: the grant is deliberate.
const API_ROLES = ['PUBLIC', 'anon', 'authenticated', 'service_role']
const PRIV = { SELECT: 'r', INSERT: 'a', UPDATE: 'w', DELETE: 'd', TRUNCATE: 'D', REFERENCES: 'x', TRIGGER: 't', MAINTAIN: 'm', USAGE: 'U', EXECUTE: 'X', CREATE: 'C' }
const ACL_SQL = `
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
/** Reads the ACL state. `setup` SQL runs first inside a transaction that is always rolled back (nothing persists). */
const collectAcl = (setup = '') => JSON.parse(psql(`begin;\n${setup};\n${ACL_SQL};\nrollback;`, ['-q']))

const ALLOW = new Set()
const allow = (k, o, g, privs, into = ALLOW) => into.add(`${k} ${o} ${g} ${[...privs].sort().join('')}`)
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
const ATTENDANCE_TABLES = ['show_attendance_selections', 'show_attendance_entries', 'member_attendance_state']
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
  // FT-0315: guest counts are member-readable; the member's own count is written only through set_my_guests.
  rsvp_guests: 'r',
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
// Routine execution. Intentional exceptions: anon runs only the pre-authentication registration-mode lookup and what an invitation link says
// about itself (MIG-108); Auth runs only the hook.
const ROUTINES = {
  anon: ['public.get_registration_mode()', 'public.invitation_preview(text)'],
  authenticated: ['public.get_registration_mode()', 'public.invitation_preview(text)', 'private.is_member()', 'private.is_admin()', 'public.claim_my_legacy_identities()', 'private.get_registration_settings()', 'private.set_registration_mode(text, integer)',
    'private.list_registration_members(integer)', 'public.get_registration_settings()', 'public.set_registration_mode(text, integer)', 'public.list_registration_members(integer)', 'public.save_my_ticket(uuid, text, text, text)', 'public.set_my_rsvp(uuid, text)',
    'public.set_show_lineup(uuid, jsonb, integer)', 'public.save_show(uuid, jsonb, jsonb, integer)', 'public.delete_unused_artist(uuid)', 'public.set_my_username(text)', 'public.member_badges(uuid)', 'private.is_reserved_username(text)',
    'public.set_my_expense_visibility(boolean)', 'public.set_my_attendance_name_sharing(boolean)', 'public.set_my_export_brand_name(boolean)', 'public.set_my_feature_visibility(text, boolean)', 'public.set_my_link_service(text, text)', 'public.set_my_recap_posters(text, jsonb)', 'public.add_my_passport_stamps(text[])', 'public.dismiss_my_account_checklist()', 'public.show_attendee_summary(uuid)', 'public.attendance_overrides(uuid[])', 'public.claimed_duplicate_rsvps(uuid[])',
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
    // MAINT-17 (MIG-045): bulk show import. Each refuses anyone but an administrator; the private ones are reachable only
    // from run_show_import (the private schema is not exposed), and import_name_key only normalizes its argument.
    'public.begin_show_import(uuid, text, integer, text[])', 'public.record_show_import_poster(uuid, text, text)', 'public.show_import_status(uuid)',
    'public.release_show_import_posters(uuid)', 'public.run_show_import(uuid, text, jsonb)', 'private.claim_show_import(uuid, text)',
    'private.complete_show_import(uuid, jsonb)', 'private.import_duplicate_kind(text, text, uuid, text, text, text[], text, text, uuid, text, text, text[])',
    'private.import_name_key(text)',
    // MAINT-17B (MIG-046): mixed import and the checked Edit Show save. begin_mixed_show_import and the append writer refuse anyone
    // but an administrator; save_show_checked is a member-level invoker wrapper around save_show; the lock helper only takes the
    // existing badge write fence and refuses non-members.
    'public.begin_mixed_show_import(uuid, jsonb, text[])', 'public.save_show_checked(uuid, jsonb, jsonb, integer, jsonb)',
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
    // MIG-180: the switches, the newest attempts and the test of the administrator alerts; each requires a full administrator inside.
    'public.admin_alert_status()', 'public.set_admin_alert_switch(text, boolean)', 'public.claim_admin_alert_test()',
    // V2.2.5: one approved AI show package. Administrators only; an invoker function over the checked saves above.
    'public.run_show_package(uuid, text, jsonb)', 'private.add_import_extras(uuid, jsonb, jsonb)',
    'private.append_show_import_lineup(uuid, jsonb, integer)', 'private.lock_checked_show_write()',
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
    // FT-0097 (MIG-089): a member's festival-wide expense batch save, an invoker function under the owner-only festival_costs policies.
    // FT-0321 (MIG-090): an administrator sets a venue's time zone (checked inside the function).
    'public.save_festival_costs(uuid, jsonb, jsonb)', 'public.set_venue_time_zone(uuid, text)',
    // V2.2: an administrator sets a venue's region and country (MIG-094); the Explore administrator counts (MIG-097); the Past shows search and its text fold (MIG-098);
    // the artist popularity import (MIG-100): seven functions, each requiring an administrator inside; the snapshot table is member-readable (MIG-100).
    'public.set_venue_region(uuid, text, text)', 'public.admin_explore_counts()', 'public.search_past_show_ids(text, text, text, timestamp with time zone, integer, integer)', 'private.past_search_fold(text)',
    'public.feature_enabled(text)', 'public.set_feature_enabled(text, boolean)', 'public.claim_popularity_request()', 'public.begin_popularity_batch()', 'public.end_popularity_batch()', 'public.next_popularity_artists(integer, integer, boolean)',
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
    'public.venue_guide_access(boolean)',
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
    'public.journal_access(boolean)', 'public.set_my_journal_view(text)', 'private.journal_open()', 'public.admin_journal_store()', 'public.set_journal_limits(integer, integer)',
    // Studio: the member's own stubs and festivals (SECURITY DEFINER, the member is auth.uid(), each requires a member) and its switch.
    'public.tear_studio_stub(uuid, uuid, uuid, jsonb, jsonb)', 'public.note_studio_stub(uuid, uuid, integer, text)', 'public.save_studio_festival(uuid, uuid, integer, jsonb)',
    'public.delete_studio_creation(uuid, integer)', 'public.studio_access(boolean)',
    // V2.3.7 (MIG-173 to MIG-175): the member's own account state and sign-in methods, and what full administrators decide about an account.
    'public.my_account_status()', 'public.keep_my_account()', 'public.appeal_my_deletion(text)', 'public.account_functions()', 'public.my_sign_in_methods()',
    'public.admin_suspend_account(uuid, text)', 'public.admin_lift_suspension(uuid)', 'public.admin_release_deletion(uuid)', 'public.admin_plan_deletion(uuid, text, text)', 'public.admin_stop_deletion(uuid)',
    'public.admin_note_password_reset(uuid)', 'public.admin_appeals(text, integer)', 'public.admin_answer_appeal(uuid, text, text)', 'public.admin_deletion_feedback()',
    // The list the policies ask that hide members who are leaving. The private schema is not exposed.
    'private.leaving_member_ids()',
    // FT-0296 (MIG-128): where a venue is and its guide. An invoker function that requires an administrator, over the checked directory change.
    'public.save_venue_guide(uuid, jsonb, jsonb)'],
  service_role: [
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
    'public.calendar_feed_events(text)',
    // MIG-180: an operational report, the next alert that is due and how an attempt ended. Words of a fixed list and numbers only; none names a member.
    'public.report_admin_alert(text, text, text, text, jsonb, jsonb, boolean)', 'public.claim_admin_alert(text[], text[])', 'public.finish_admin_alert(bigint, text, text, text)',
    // FT-0396 (MIG-119): the daily artist picture job: which artists are due, and what Spotify answered for one of them.
    // V2.3.3 (MIG-165): keeps what Spotify said about a pasted link when a member saves it in Top Picks.
    'public.keep_music_references(jsonb)',
    'public.artist_pictures_due()', 'public.record_artist_picture(uuid, text, text, text)',
    'public.show_announcement_payload(uuid)', 'public.recover_stale_announcement_claims()',
    // Bot service contract 4: the only writes the Discord bot service has. Each is SECURITY DEFINER and refuses another Discord server.
    'public.claim_presale_deliveries(integer)', 'public.finish_presale_delivery(uuid, text, text, text)', 'public.bot_list_presales(text, integer)',
    'public.bot_subscribe_presale(text, text, text)', 'public.bot_unsubscribe_presale(text, text, text)', 'public.bot_list_presale_subscribers(text, text)',
    'public.bot_cancel_presale_reminder(text, integer, text, boolean)', 'public.claim_show_announcement_jobs(integer)', 'public.finish_show_announcement_job(uuid, text, text, text)',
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
}
for (const [role, fns] of Object.entries(ROUTINES)) for (const f of fns) allow('fn', f, role, 'X')
for (const role of ['authenticated', 'service_role']) allow('nsp', 'private', role, 'U') // the private schema is not exposed; no table in it is granted to anyone

function aclFacts(snap) {
  const m = new Map()
  for (const a of snap.acl) {
    const key = `${a.k} ${a.o} ${a.g}`
    const e = m.get(key) ?? { k: a.k, o: a.o, g: a.g, privs: new Set(), grantable: false }
    e.privs.add(PRIV[a.p] ?? a.p); e.grantable ||= a.gr; m.set(key, e)
  }
  return [...m].map(([key, e]) => ({ k: e.k, o: e.o, g: e.g, privs: [...e.privs].sort().join(''), grantable: e.grantable, text: `${key} ${[...e.privs].sort().join('')}` }))
}
/** Every violation, as "[category] detail". Empty means the state is exactly the allowlist and every hard rule holds. */
function aclViolations(snap, allowed = ALLOW) {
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

async function http(base, path, { method = 'GET', body, token, key = PUB, headers = {} } = {}) {
  const r = await fetch(base + path, {
    method, redirect: 'manual',
    headers: { apikey: key, ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await r.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers }
}
const auth = (path, opts) => http(API, '/auth/v1' + path, opts)
const rest = (path, opts) => http(API, '/rest/v1' + path, opts)
const rpc = (fn, body, token) => rest('/rpc/' + fn, { method: 'POST', body: body ?? {}, token })

const message = (r) => (r.json?.msg || r.json?.message || r.json?.error_description || r.json?.error || r.text || '').toString()
const userCount = () => one('select count(*)::int c from auth.users').c
const userByEmail = (email) => one(`select u.id, u.email, u.email_confirmed_at, u.raw_user_meta_data, (select count(*)::int from public.profiles p where p.id = u.id) profiles from auth.users u where u.email = '${email.toLowerCase()}'`)
const invitation = (email) => one(`select id, used_at, used_by, revoked_at from public.invitations where email = '${email.toLowerCase()}' order by created_at desc limit 1`)
const mode = () => one('select mode, revision from private.registration_policy')

function addInvitation(email, token, { expired = false, revoked = false } = {}) {
  const created = expired ? "now() - interval '3 days'" : 'now()'
  const expires = expired ? "now() - interval '1 day'" : "now() + interval '7 days'"
  const id = psql(`insert into public.invitations (email, token_hash, created_at, expires_at, revoked_at) values ('${email.toLowerCase()}', '${sha(token)}', ${created}, ${expires}, ${revoked ? 'now()' : 'null'}) returning id`).split('\n')[0]
  return id
}
const signup = (email, password, token) => auth('/signup', { method: 'POST', body: { email, password, ...(token ? { data: { invite_token: token } } : {}) } })

async function clearMail() { await http(MAIL, '/api/v1/messages', { method: 'DELETE', key: '' }) }
async function mailLink(email, wait = 10000) {
  const until = Date.now() + wait
  while (Date.now() < until) {
    const list = await http(MAIL, '/api/v1/search?query=' + encodeURIComponent('to:' + email.toLowerCase()), { key: '' })
    const first = list.json?.messages?.[0]
    if (first) {
      const msg = await http(MAIL, '/api/v1/message/' + first.ID, { key: '' })
      const body = (msg.json?.HTML || '') + ' ' + (msg.json?.Text || '')
      const m = body.match(/https?:\/\/[^\s"'<>]*\/auth\/v1\/verify[^\s"'<>]*/)
      return { subject: msg.json?.Subject, link: m ? m[0].replace(/&amp;/g, '&') : null, count: list.json.messages.length }
    }
    await pause(300)
  }
  return null
}
async function follow(link) {
  const r = await fetch(link, { redirect: 'manual' })
  const loc = r.headers.get('location') || ''
  const frag = new URLSearchParams(loc.split('#')[1] || loc.split('?')[1] || '')
  return { status: r.status, access_token: frag.get('access_token'), error: frag.get('error_code') || frag.get('error'), location: loc.length }
}
async function signIn(email, password) {
  const r = await auth('/token?grant_type=password', { method: 'POST', body: { email, password } })
  return { ...r, token: r.json?.access_token, id: r.json?.user?.id }
}
const password = () => 'Fixture-' + rand(8) + '-Aa1!'

/** Full ordinary provisioning in the current mode: signup, mail, verify, sign in. */
async function provision(email, { token, pass = password() } = {}) {
  await clearMail()
  const s = await signup(email, pass, token)
  if (s.status >= 400) return { signup: s }
  const mail = await mailLink(email)
  const verified = mail?.link ? await follow(mail.link) : null
  const si = await signIn(email, pass)
  return { signup: s, mail, verified, signIn: si, pass }
}

async function setMode(token, newMode, revision) {
  return rpc('set_registration_mode', { p_mode: newMode, p_expected_revision: revision }, token)
}

// ---------------------------------------------------------------- reset
psql(`delete from public.invitation_legacy_identities; delete from public.legacy_identities; delete from public.invitations; delete from public.app_admins; delete from auth.users;
  delete from private.registration_policy_audit; update private.registration_policy set mode = 'invite_only', revision = 0;`)
await clearMail()
const repoMigrations = sourceFiles.length
const applied = one('select count(*)::int c from supabase_migrations.schema_migrations').c
rec('LR-00', 'throwaway stack is isolated and clean: local project only, hook bound, policy Invite only revision 0, and its database was built from the repository migrations',
  userCount() === 0 && mode().mode === 'invite_only' && rows(`select 1 from pg_proc where proname = 'hook_before_user_created'`).length === 1 && applied === repoMigrations, `api ${API.replace('http://', '')}, ${applied} of ${repoMigrations} migrations`)
const avatarConstraints = rows(`select conname, convalidated from pg_constraint where conrelid = 'public.profiles'::regclass and conname like 'profiles_avatar_url%'`)
rec('LR-00b', 'the fresh database has the trusted-avatar constraint (the only avatar constraint, validated) and a setter that raises PT409',
  avatarConstraints.length === 1 && avatarConstraints[0].conname === 'profiles_avatar_url_trusted' && avatarConstraints[0].convalidated === true &&
  psql(`select pg_get_functiondef('private.set_registration_mode'::regproc) like '%PT409%'`) === 't')

// ---------------------------------------------------------------- ACL guard (see the definitions above)
// Every probe below runs inside a transaction that is rolled back, so nothing it creates survives.
const viol = (setup = '', allowed = ALLOW) => aclViolations(collectAcl(setup), allowed)
const hit = (list, cat, needle = '') => list.some((x) => x.startsWith(`[${cat}]`) && x.includes(needle))
const aclBase = collectAcl()
const aclBaseViolations = aclViolations(aclBase)
rec('LR-50', 'ACL guard: every privilege on every table, column, sequence, routine and the private schema of the fresh database is on the allowlist, and every hard rule holds (RLS on, views invoker-only, no materialized views, no TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, no PUBLIC routine execution, fixed search_path on SECURITY DEFINER)',
  aclBaseViolations.length === 0, aclBaseViolations.length ? aclBaseViolations.slice(0, 3).join(' | ') : `${aclFacts(aclBase).length} privilege entries over ${aclBase.rels.length} relations and ${aclBase.fns.length} routines`)
const aclFactsBase = aclFacts(aclBase)
rec('LR-50b', 'ACL guard keeps the intentional exceptions: anon runs only the pre-authentication registration-mode lookup and the invitation lookup, Auth runs only the hook, and the private tables are granted to no role',
  JSON.stringify(aclFactsBase.filter((f) => f.g === 'anon').map((f) => f.text).sort()) === JSON.stringify(['fn public.get_registration_mode() anon X', 'fn public.invitation_preview(text) anon X']) &&
  JSON.stringify(aclFactsBase.filter((f) => f.g === 'supabase_auth_admin').map((f) => f.text)) === JSON.stringify(['fn public.hook_before_user_created(jsonb) supabase_auth_admin X']) &&
  !aclFactsBase.some((f) => f.k === 'rel' && f.o.startsWith('private.')) &&
  JSON.stringify(aclBase.rels.map((r) => r.name).filter((name) => name.startsWith('private.')).sort()) ===
    JSON.stringify(['private.account_appeals', 'private.account_codes', 'private.account_consolidations', 'private.account_deletions', 'private.account_functions', 'private.account_record_check', 'private.account_suspensions', 'private.admin_alert_deliveries', 'private.admin_alert_deliveries_id_seq', 'private.admin_alert_states', 'private.admin_alert_switches', 'private.admin_permissions', 'private.apple_music_release_matching', 'private.apple_music_release_runs', 'private.apple_music_release_runs_id_seq', 'private.apple_music_requests', 'private.apple_music_requests_id_seq', 'private.artist_picture_checks', 'private.audit_changes', 'private.audit_changes_id_seq', 'private.audit_events', 'private.audit_events_id_seq', 'private.badge_archive', 'private.badge_holds', 'private.badge_input_epoch', 'private.bucket_list_alerts', 'private.calendar_feed_credentials', 'private.consolidation_archive', 'private.consolidation_archive_id_seq', 'private.correction_requests', 'private.data_transfers', 'private.database_seal', 'private.deletion_feedback', 'private.deletion_records', 'private.departed_sets', 'private.deployment_identity', 'private.discord_activity', 'private.discord_destinations', 'private.discord_server', 'private.feature_access', 'private.feature_previews', 'private.feature_settings', 'private.history_releases', 'private.invitation_email_sends', 'private.invitation_email_sends_id_seq', 'private.invitation_proofs', 'private.journal_file_removals', 'private.journal_settings', 'private.legacy_reconciliations', 'private.member_removals', 'private.new_show_notices', 'private.notification_events', 'private.notification_events_id_seq', 'private.personal_exports', 'private.popularity_refresh', 'private.provider_quota', 'private.registration_policy', 'private.registration_policy_audit', 'private.release_apple_music', 'private.release_message_links', 'private.session_cutoffs', 'private.show_creators', 'private.show_imports', 'private.sign_in_permits', 'private.suspension_records', 'private.unused_pictures']))

// The negative tests are only worst-case probes while this stack keeps the broad local defaults; say so, and adapt if it ever stops.
const broadDefaults = psql(`select exists (select 1 from pg_default_acl d, aclexplode(d.defaclacl) e where d.defaclrole = 'postgres'::regrole and d.defaclnamespace = 'public'::regnamespace and d.defaclobjtype = 'r' and e.grantee = 'anon'::regrole and e.privilege_type = 'SELECT')`) === 't'
console.log(`      (local default privileges for new public objects: ${broadDefaults ? 'broad, the worst case' : 'narrow; default-dependent probes are skipped'})`)

// A new table, with nothing revoked (a migration that forgot the privilege step).
const newTable = 'create table public.zz_guard_t (id uuid primary key default gen_random_uuid(), v text)'
const vTable = viol(newTable)
rec('LR-51', 'ACL guard, negative: a new table with default privileges and no RLS is detected (unlisted privileges, forbidden TRUNCATE/REFERENCES/TRIGGER/MAINTAIN, RLS off)',
  hit(vTable, 'unexpected-privilege', 'public.zz_guard_t') && hit(vTable, 'forbidden-privilege', 'public.zz_guard_t') && hit(vTable, 'rls-disabled', 'public.zz_guard_t') &&
  (!broadDefaults || (hit(vTable, 'unexpected-privilege', 'zz_guard_t anon') && hit(vTable, 'unexpected-privilege', 'zz_guard_t service_role'))), `${vTable.length} violations`)

// New routines: untouched, and the incomplete rule "revoke from public" only.
const vFn = viol(`create function public.zz_guard_f() returns int language sql as 'select 1';
  create function public.zz_guard_g() returns int language sql as 'select 1'; revoke execute on function public.zz_guard_g() from public;`)
rec('LR-52', 'ACL guard, negative: a new routine is executable by PUBLIC (detected), and revoking from PUBLIC alone is not enough while API roles keep their default grants (detected)',
  hit(vFn, 'public-execute', 'zz_guard_f') && !hit(vFn, 'public-execute', 'zz_guard_g') && (!broadDefaults || (hit(vFn, 'anon-execute', 'zz_guard_g') && hit(vFn, 'unexpected-privilege', 'zz_guard_g() authenticated'))))

// Sequences, views, materialized views, SECURITY DEFINER.
const vObj = viol(`create sequence public.zz_guard_s; create view public.zz_guard_v as select 1 as x; create materialized view public.zz_guard_m as select 1 as x;
  create function public.zz_guard_d() returns int language sql security definer as 'select 1';
  revoke all on function public.zz_guard_d() from public, anon, authenticated, service_role`)
rec('LR-53', 'ACL guard, negative: a view without security_invoker, a materialized view in public and a SECURITY DEFINER routine without a fixed search_path are detected, and so are sequence privileges that were never revoked',
  hit(vObj, 'view-not-invoker', 'zz_guard_v') && hit(vObj, 'materialized-view', 'zz_guard_m') && hit(vObj, 'definer-search-path', 'zz_guard_d') &&
  !hit(vObj, 'unexpected-privilege', 'zz_guard_d') && (!broadDefaults || hit(vObj, 'unexpected-privilege', 'rel public.zz_guard_s')))

// Registering the new table's intent on the allowlist does not hide the defaults it was left with; a correct migration passes.
const registered = new Set(ALLOW); allow('rel', 'public.zz_guard_t', 'authenticated', 'r', registered)
const vReg = viol(newTable, registered)
const correct = `create table public.zz_ok (id uuid primary key default gen_random_uuid(), v text);
  alter table public.zz_ok enable row level security;
  revoke all on table public.zz_ok from public, anon, authenticated, service_role;
  grant select on public.zz_ok to authenticated;
  create view public.zz_ok_v with (security_invoker = true) as select id from public.zz_ok;
  revoke all on table public.zz_ok_v from public, anon, authenticated, service_role;
  grant select on public.zz_ok_v to authenticated;
  create function public.zz_ok_f() returns int language sql security invoker set search_path = '' as 'select 1';
  revoke all on function public.zz_ok_f() from public, anon, authenticated, service_role;
  grant execute on function public.zz_ok_f() to authenticated`
const okAllow = new Set(ALLOW)
allow('rel', 'public.zz_ok', 'authenticated', 'r', okAllow); allow('rel', 'public.zz_ok_v', 'authenticated', 'r', okAllow); allow('fn', 'public.zz_ok_f()', 'authenticated', 'X', okAllow)
const okSnap = collectAcl(correct)
const vOkRegistered = aclViolations(okSnap, okAllow), vOkUnregistered = aclViolations(okSnap)
rec('LR-54a', 'ACL guard, negative: registering a new table on the allowlist does not hide default privileges it was left with (TRUNCATE etc., other roles, RLS off still detected)',
  hit(vReg, 'forbidden-privilege', 'zz_guard_t') && hit(vReg, 'rls-disabled', 'zz_guard_t') && hit(vReg, 'unexpected-privilege', 'zz_guard_t service_role'))
rec('LR-54b', 'ACL guard, positive control: a correctly written migration (RLS, revoke from PUBLIC and all API roles, minimal grants, invoker view, fixed search_path) passes once registered, and is flagged as unlisted until it is',
  vOkRegistered.length === 0 && vOkUnregistered.length === 3 && vOkUnregistered.every((x) => x.startsWith('[unexpected-privilege]') && x.includes('authenticated')), `${vOkRegistered.length} violations registered, ${vOkUnregistered.length} unregistered`)

// Tampering with the existing, correct objects: each statement must be caught under its own category.
const tamper = [
  ['grant truncate on public.shows to authenticated', 'forbidden-privilege'],
  ['grant update (user_id) on public.rsvps to authenticated', 'unexpected-privilege'],
  ['grant select on public.app_admins to anon', 'anon-relation-access'],
  ['grant select on public.profiles to authenticated with grant option', 'unexpected-privilege'],
  ['grant select on private.registration_policy to authenticated', 'unexpected-privilege'],
  ['grant usage on schema private to anon', 'private-access'],
  ['grant execute on function public.admin_seed_legacy_identities() to authenticated', 'unexpected-privilege'],
  ['grant execute on function public.admin_seed_legacy_identities() to anon', 'anon-execute'],
  ['grant execute on function private.seed_legacy_identities() to public', 'public-execute'],
  ['alter table public.shows disable row level security', 'rls-disabled'],
  ['alter function public.claim_my_legacy_identities() reset search_path', 'definer-search-path'],
]
const missed = tamper.filter(([sql, cat]) => !hit(viol(sql), cat)).map(([sql]) => sql)
rec('LR-55', 'ACL guard, negative: unauthorized table, column and routine grants, anon and PUBLIC access, the private schema, disabled RLS and a lost search_path are each detected on the existing objects',
  missed.length === 0, missed.length ? 'missed: ' + missed.join('; ') : `${tamper.length} of ${tamper.length} detected`)
rec('LR-56', 'ACL guard leaves nothing behind: the probe objects are gone and the fresh database still passes',
  rows(`select 1 from pg_class where relname like 'zz\\_%'`).length === 0 && aclViolations(collectAcl()).length === 0)

// ---------------------------------------------------------------- Invite only
const pub =await rpc('get_registration_mode', {})
rec('LR-01', 'the signed-out auth pages can read the mode (anon RPC) and it is Invite only', pub.status === 200 && JSON.stringify(pub.json).includes('invite_only'), JSON.stringify(pub.json))

const before = userCount()
const bare = await signup(`nobody-${rand()}@example.test`, password())
rec('LR-02', 'Invite only: a direct signup request with no invitation is refused by the real Auth service and creates nothing',
  bare.status >= 400 && /valid invitation/i.test(message(bare)) && userCount() === before, `${bare.status} ${message(bare).slice(0, 80)}`)

const emA = `member-a-${rand()}@example.test`, tokA = 'tok-' + rand(12)
addInvitation(emA, tokA)
const wrong = await signup(emA, password(), 'wrong-token')
const missing = await signup(emA, password())
rec('LR-03', 'Invite only: a wrong token and a missing token are both refused, and the invitation stays unused',
  wrong.status >= 400 && missing.status >= 400 && userCount() === before && invitation(emA).used_at === null, `${wrong.status}/${missing.status}`)

const emX = `expired-${rand()}@example.test`, emR = `revoked-${rand()}@example.test`
addInvitation(emX, 'tx', { expired: true }); addInvitation(emR, 'tr', { revoked: true })
const ex = await signup(emX, password(), 'tx'), rv = await signup(emR, password(), 'tr')
rec('LR-04', 'Invite only: an expired and a revoked invitation are refused', ex.status >= 400 && rv.status >= 400 && userCount() === before, `${ex.status}/${rv.status}`)
const emP = `short-pass-${rand()}@example.test`, tokP = 'tok-' + rand(12)
addInvitation(emP, tokP)
const shortPass = await signup(emP, 'Eleven-Ch1!', tokP)
rec('LR-04b', 'a direct signup request with a valid invitation and an 11-character password is refused by the Auth service itself (minimum 12, DEC-390), creates nothing and leaves the invitation unused',
  shortPass.status >= 400 && /weak|least 12|characters/i.test(message(shortPass)) && userCount() === before && invitation(emP).used_at === null, `${shortPass.status} ${message(shortPass).slice(0, 80)}`)

await clearMail()
const passA = password()
const okA = await signup(emA, passA, tokA)
const uA = userByEmail(emA)
rec('LR-05', 'Invite only: a valid invitation and token create an unverified account, a profile, a consumed invitation, and the token is not persisted',
  okA.status === 200 && uA?.profiles === 1 && !JSON.stringify(uA.raw_user_meta_data).includes('invite_token') && invitation(emA).used_by === uA.id && uA.email_confirmed_at === null,
  `status ${okA.status}`)
const early = await signIn(emA, passA)
rec('LR-06', 'the account cannot sign in before verifying its email', early.status >= 400 && /confirm/i.test(message(early)), `${early.status} ${message(early).slice(0, 60)}`)
const mailA = await mailLink(emA)
rec('LR-07a', 'the verification email arrives in the local inbox, addressed to that member', Boolean(mailA?.link), `subject "${mailA?.subject}"`)
const verA = mailA?.link ? await follow(mailA.link) : null
const siA = await signIn(emA, passA)
rec('LR-07b', 'following the verification link confirms the email and the member signs in, with the same account id',
  Boolean(verA?.access_token) && siA.status === 200 && siA.id === uA.id && userByEmail(emA).email_confirmed_at !== null, `redirect ${verA?.status}`)
const reuse = mailA?.link ? await follow(mailA.link) : null
rec('LR-07c', 'the verification link cannot be used a second time', Boolean(reuse) && !reuse.access_token, `error ${reuse?.error}`)

const dup = await signup(emA, password(), tokA)
const second = await signup(`other-${rand()}@example.test`, password(), tokA)
rec('LR-08', 'Invite only: the consumed invitation cannot be reused (same email or another email)', userCount() === 1 && second.status >= 400, `repeat ${dup.status}, other ${second.status}`)

const emM = `Mixed.Case-${rand()}@Example.Test`, tokM = 'tok-' + rand(12)
addInvitation(emM, tokM)
const mixed = await provision(emM, { token: tokM })
rec('LR-09', 'Invite only: email case is normalised, so a mixed-case address matches its invitation and verifies', mixed.signIn?.status === 200 && userByEmail(emM)?.profiles === 1)

const anon = await auth('/signup', { method: 'POST', body: {} })
rec('LR-10', 'an anonymous sign-up is refused', anon.status >= 400 && userCount() === 2, `${anon.status} ${message(anon).slice(0, 60)}`)

// ordinary member provisioning (A)
const adminCheck = rows(`select 1 from public.app_admins where user_id = '${uA.id}'`)
const profA = await rest('/profiles?select=id,display_name&limit=10', { token: siA.token })
const adminTable = await rest('/app_admins?select=*', { token: siA.token })
const hijack = await rest(`/profiles?id=neq.${uA.id}`, { method: 'PATCH', body: { display_name: 'hijack' }, token: siA.token, headers: { Prefer: 'return=representation' } })
rec('LR-11', 'ordinary provisioning: a verified member is not an administrator, reads profiles, cannot read the admin table and cannot edit others',
  adminCheck.length === 0 && profA.status === 200 && profA.json.length >= 1 && (adminTable.status >= 400 || (Array.isArray(adminTable.json) && adminTable.json.length === 0)) && Array.isArray(hijack.json) && hijack.json.length === 0,
  `profiles ${profA.json?.length}, admin table ${adminTable.status}`)

// B-22: a member reads only their own earned badges through the real Data API (secret metadata included).
const uM = mixed.signIn
psql(`insert into public.user_badges (user_id, badge_key, metadata) values
  ('${uA.id}', 'first_show', null), ('${uA.id}', 'secret_fixture', '{"artist_name":"Fixture A"}'),
  ('${uM.id}', 'secret_fixture', '{"artist_name":"Fixture M"}');
  insert into public.user_badges (legacy_user_name, badge_key) values ('Unclaimed Fixture', 'shows_5')`)
const badgesA = await rest('/user_badges?select=user_id,badge_key,metadata', { token: siA.token })
const badgesM = await rest('/user_badges?select=user_id,badge_key,metadata', { token: uM.token })
const badgesOther = await rest(`/user_badges?select=badge_key,metadata&user_id=eq.${uM.id}`, { token: siA.token })
const badgeWrite = await rest('/user_badges', { method: 'POST', body: { user_id: uA.id, badge_key: 'shows_10' }, token: siA.token })
rec('LR-11b', 'a member reads only their own badge rows through the Data API (other members secret keys and metadata, and unclaimed rows, are invisible) and cannot write badges',
  badgesA.status === 200 && badgesA.json.length === 2 && badgesA.json.every((b) => b.user_id === uA.id) &&
  badgesM.status === 200 && badgesM.json.length === 1 && badgesM.json[0].user_id === uM.id &&
  badgesOther.status === 200 && badgesOther.json.length === 0 && badgeWrite.status >= 400 &&
  Number(psql('select count(*) from public.user_badges')) === 4,
  `A sees ${badgesA.json?.length}, M sees ${badgesM.json?.length}, A reading M's rows ${badgesOther.json?.length}, write ${badgeWrite.status}`)
psql('delete from public.user_badges')

// Phase 8A.1: global search through the real Data API, on the platform image's own unaccent extension.
psql(`insert into public.shows (title, date_time, venue, time_local) values ('Tiësto Search Fixture', now() + interval '15 days', 'V', '20:00')`)
const found = await rpc('global_search', { p_query: 'tiesto search' }, uM.token)
const searchAnon = await rpc('global_search', { p_query: 'tiesto search' })
rec('LR-77', 'global search through the Data API: a member finds an accented title with a plain query; a signed-out caller is refused',
  found.status === 200 && found.json.shows.length === 1 && found.json.shows[0].title === 'Tiësto Search Fixture' && searchAnon.status >= 400,
  `member ${found.status}, anon ${searchAnon.status}`)
psql("delete from public.shows where title like '% Search Fixture'")

// Phase 4A: ticket status through the real Data API as two real members (privacy is enforced by the database).
const TS = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Ticket Fixture', now() + interval '20 days', 'V', '20:00') returning id`).split('\n')[0]
const TS2 = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Ticket Fixture 2', now() + interval '21 days', 'V', '20:00') returning id`).split('\n')[0]
const saveTicket = (token, show, status, provider = null, access = null) => rpc('save_my_ticket', { p_show_id: show, p_status: status, p_provider: provider, p_access: access }, token)
const sA = await saveTicket(siA.token, TS, 'secured', 'axs')
const sM = await saveTicket(uM.token, TS, 'not_yet', null, 'email')
const statusAsM = await rest(`/show_ticket_status?select=*&show_id=eq.${TS}`, { token: uM.token })
const privAsM = await rest(`/show_ticket_private?select=*&show_id=eq.${TS}`, { token: uM.token })
const privAsA = await rest(`/show_ticket_private?select=*&show_id=eq.${TS}`, { token: siA.token })
const embedAsM = await rest(`/shows?select=id,show_ticket_status(user_id,status),show_ticket_private(question_state,provider_override,access_method)&id=eq.${TS}`, { token: uM.token })
const embedAsA = await rest(`/shows?select=id,show_ticket_status(user_id,status),show_ticket_private(question_state,provider_override,access_method)&id=eq.${TS}`, { token: siA.token })
rec('LR-11c', 'ticket status through the Data API: another member reads the status of both members but only the shared columns, and none of the private details, directly or through the embed the app uses',
  sA.status < 300 && sM.status < 300 &&
  statusAsM.status === 200 && statusAsM.json.length === 2 && statusAsM.json.every((r) => Object.keys(r).sort().join() === 'show_id,status,user_id') &&
  privAsM.status === 200 && privAsM.json.length === 1 && privAsM.json[0].access_method === 'email' && privAsA.json.length === 1 && privAsA.json[0].provider_override === 'axs' &&
  embedAsM.json[0].show_ticket_status.length === 2 && embedAsM.json[0].show_ticket_private.length === 1 && embedAsM.json[0].show_ticket_private[0].access_method === 'email' &&
  embedAsA.json[0].show_ticket_private.length === 1 && embedAsA.json[0].show_ticket_private[0].provider_override === 'axs',
  `M sees ${statusAsM.json?.length} status rows, ${privAsM.json?.length} private (own); embed private rows M ${embedAsM.json?.[0]?.show_ticket_private?.length} A ${embedAsA.json?.[0]?.show_ticket_private?.length}`)
const patchOther = await rest(`/show_ticket_status?user_id=eq.${siA.id}&show_id=eq.${TS}`, { method: 'PATCH', body: { status: 'not_yet' }, token: uM.token, headers: { Prefer: 'return=representation' } })
const deleteOther = await rest(`/show_ticket_status?user_id=eq.${siA.id}&show_id=eq.${TS}`, { method: 'DELETE', token: uM.token, headers: { Prefer: 'return=representation' } })
const forgeStatus = await rest('/show_ticket_status', { method: 'POST', body: { show_id: TS2, user_id: siA.id, status: 'secured' }, token: uM.token })
const forgePrivate = await rest('/show_ticket_private', { method: 'POST', body: { show_id: TS2, user_id: siA.id, question_state: 'dismissed' }, token: uM.token })
const patchPrivate = await rest(`/show_ticket_private?user_id=eq.${siA.id}`, { method: 'PATCH', body: { provider_override: null }, token: uM.token, headers: { Prefer: 'return=representation' } })
const readPrivateColumnOnStatus = await rest(`/show_ticket_status?select=provider_override&show_id=eq.${TS}`, { token: uM.token })
const readTimestampOnStatus = await rest(`/show_ticket_status?select=updated_at&show_id=eq.${TS}`, { token: uM.token })
const writeTimestampOnStatus = await rest('/show_ticket_status', { method: 'POST', body: { show_id: TS2, user_id: uM.id, status: 'secured', updated_at: '2020-01-01T00:00:00Z' }, token: uM.token })
const privOwnTimestamps = await rest(`/show_ticket_private?select=created_at,updated_at&show_id=eq.${TS}`, { token: uM.token })
const privOtherTimestamps = await rest(`/show_ticket_private?select=created_at,updated_at&user_id=eq.${siA.id}&show_id=eq.${TS}`, { token: uM.token })
const reopen = await rest(`/show_ticket_private?show_id=eq.${TS}`, { method: 'DELETE', token: siA.token, headers: { Prefer: 'return=representation' } })
rec('LR-11d', 'ticket status through the Data API: another member cannot change, delete or forge a record (status or private), cannot reach private columns or any timestamp through the shared relation, private timestamps are owner-only, and an owner cannot delete the private row',
  Array.isArray(patchOther.json) && patchOther.json.length === 0 && Array.isArray(deleteOther.json) && deleteOther.json.length === 0 &&
  forgeStatus.status >= 400 && forgePrivate.status >= 400 && Array.isArray(patchPrivate.json) && patchPrivate.json.length === 0 &&
  readPrivateColumnOnStatus.status >= 400 && reopen.status >= 400 &&
  readTimestampOnStatus.status >= 400 && writeTimestampOnStatus.status >= 400 &&
  privOwnTimestamps.status === 200 && privOwnTimestamps.json.length === 1 && privOwnTimestamps.json[0].updated_at && privOtherTimestamps.status === 200 && privOtherTimestamps.json.length === 0 &&
  one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status === 'secured' &&
  Number(psql(`select count(*) from public.show_ticket_status where show_id = '${TS2}'`)) === 0 && Number(psql(`select count(*) from public.show_ticket_private where show_id = '${TS2}'`)) === 0,
  `patch ${patchOther.json?.length}, delete ${deleteOther.json?.length}, forge ${forgeStatus.status}/${forgePrivate.status}, column ${readPrivateColumnOnStatus.status}, timestamp read/write ${readTimestampOnStatus.status}/${writeTimestampOnStatus.status}, own/other private timestamps ${privOwnTimestamps.json?.length}/${privOtherTimestamps.json?.length}, reopen ${reopen.status}`)
const anonStatus = await rest('/show_ticket_status?select=*')
const anonPrivate = await rest('/show_ticket_private?select=*')
const anonRpc = await saveTicket(undefined, TS, 'secured')
rec('LR-11e', 'ticket status through the Data API: an anonymous caller can neither read either relation nor call the save function', anonStatus.status >= 400 && anonPrivate.status >= 400 && anonRpc.status >= 400,
  `${anonStatus.status} ${anonPrivate.status} ${anonRpc.status}`)
const dismissA = await rest('/show_ticket_private?on_conflict=show_id,user_id', { method: 'POST', body: { show_id: TS2, user_id: siA.id, question_state: 'dismissed' }, token: siA.token, headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' } })
const dismissAgain = await rest('/show_ticket_private?on_conflict=show_id,user_id', { method: 'POST', body: { show_id: TS2, user_id: siA.id, question_state: 'dismissed' }, token: siA.token, headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' } })
const afterDismiss = await saveTicket(siA.token, TS2, 'secured')
const badStatus = await saveTicket(siA.token, TS, 'bogus')
const badShow = await saveTicket(siA.token, '00000000-0000-4000-8000-000000000000', 'secured')
rec('LR-11f', 'ticket question through the Data API: dismissal is stored once without creating a status, a later manual save keeps it dismissed, and a refused or partial save leaves nothing behind (atomic RPC)',
  dismissA.status < 300 && dismissAgain.status < 300 && afterDismiss.status < 300 &&
  one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state === 'dismissed' &&
  one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS2}'`).status === 'secured' &&
  badStatus.status >= 400 && badShow.status >= 400 && one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status === 'secured' &&
  Number(psql(`select count(*) from public.show_ticket_private where show_id = '00000000-0000-4000-8000-000000000000'`)) === 0,
  `dismiss ${dismissA.status}/${dismissAgain.status}, save ${afterDismiss.status}, bad status ${badStatus.status}, bad show ${badShow.status}`)
// Not Going resets the shared ticket status in the same transaction as the RSVP (DEC-126, MIG-023), as two real members.
const setRsvp = (token, show, status) => rpc('set_my_rsvp', { p_show_id: show, p_status: status }, token)
psql(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${TS}', '${siA.id}', 'ticket', 7000)`)
await saveTicket(siA.token, TS, 'secured', 'axs')
await saveTicket(uM.token, TS, 'not_yet', null, 'email')
const aGoing = await setRsvp(siA.token, TS, 'going')
const aMaybe = await setRsvp(siA.token, TS, 'maybe')
const afterMaybe = one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status
const aNotGoing = await setRsvp(siA.token, TS, 'not_going')
const afterNotGoing = {
  status: Number(psql(`select count(*) from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`)),
  priv: one(`select question_state, provider_override from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS}'`),
  costs: Number(psql(`select count(*) from public.show_costs where user_id = '${siA.id}' and show_id = '${TS}'`)),
  rsvp: one(`select status from public.rsvps where user_id = '${siA.id}' and show_id = '${TS}'`).status,
  other: one(`select status from public.show_ticket_status where user_id = '${uM.id}' and show_id = '${TS}'`).status,
  otherPriv: one(`select access_method from public.show_ticket_private where user_id = '${uM.id}' and show_id = '${TS}'`).access_method,
}
const aBackToGoing = await setRsvp(siA.token, TS, 'going')
const stayedUnset = Number(psql(`select count(*) from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`)) === 0
const stillReopened = one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS}'`).question_state === 'reopened'
await saveTicket(siA.token, TS, 'secured', 'axs')
const answeredAgain = one(`select question_state, provider_override from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS}'`)
await rest(`/rsvps?show_id=eq.${TS}&user_id=eq.${siA.id}`, { method: 'DELETE', token: siA.token })
const clearedKeepsStatus = one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status === 'secured'
const mNotGoing = await setRsvp(uM.token, TS, 'not_going')
const anonRsvp = await setRsvp(undefined, TS, 'not_going')
const badRsvp = await setRsvp(siA.token, TS, 'bogus')
const nullRsvp = await setRsvp(siA.token, TS, null)
rec('LR-11g', 'Not Going through the Data API: one call saves the RSVP, clears only the caller own shared ticket status and reopens the question (MIG-025), keeping the private provider, expenses and every other member; Going and Maybe, a cleared RSVP and a return to Going leave status as it is; answering again resolves the question and keeps the provider; anonymous and invalid calls change nothing',
  [aGoing, aMaybe, aNotGoing, aBackToGoing, mNotGoing].every((r) => r.status < 300) && afterMaybe === 'secured' &&
  afterNotGoing.status === 0 && afterNotGoing.priv.provider_override === 'axs' && afterNotGoing.priv.question_state === 'reopened' && stillReopened &&
  answeredAgain.question_state === 'answered' && answeredAgain.provider_override === 'axs' &&
  afterNotGoing.costs === 1 && afterNotGoing.rsvp === 'not_going' && afterNotGoing.other === 'not_yet' && afterNotGoing.otherPriv === 'email' &&
  stayedUnset && clearedKeepsStatus &&
  Number(psql(`select count(*) from public.show_ticket_status where user_id = '${uM.id}' and show_id = '${TS}'`)) === 0 &&
  one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS}'`).status === 'secured' &&
  anonRsvp.status >= 400 && badRsvp.status >= 400 && nullRsvp.status >= 400,
  `going ${aGoing.status}, maybe ${aMaybe.status} (status ${afterMaybe}), not going ${aNotGoing.status} (status rows ${afterNotGoing.status}), anon ${anonRsvp.status}, invalid ${badRsvp.status}/${nullRsvp.status}`)
// Reopened question: dismissal, ownership and value limits through the real Data API (MIG-025, DEC-129).
const qBefore = one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state
const qNotGoing = await setRsvp(siA.token, TS2, 'not_going')
const qReopened = { state: one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state,
  status: Number(psql(`select count(*) from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TS2}'`)) }
const qIgnore = await rest('/show_ticket_private?on_conflict=show_id,user_id', { method: 'POST', body: { show_id: TS2, user_id: siA.id, question_state: 'dismissed' }, token: siA.token, headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' } })
const qStillReopened = one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state === 'reopened'
const qOtherPatch = await rest(`/show_ticket_private?show_id=eq.${TS2}&user_id=eq.${siA.id}`, { method: 'PATCH', body: { question_state: 'dismissed' }, token: uM.token, headers: { Prefer: 'return=representation' } })
const qBadValue = await rest(`/show_ticket_private?show_id=eq.${TS2}&user_id=eq.${siA.id}`, { method: 'PATCH', body: { question_state: 'bogus' }, token: siA.token, headers: { Prefer: 'return=representation' } })
const qMoveRow = await rest(`/show_ticket_private?show_id=eq.${TS2}&user_id=eq.${siA.id}`, { method: 'PATCH', body: { user_id: uM.id }, token: siA.token, headers: { Prefer: 'return=representation' } })
const qNotReopenedYet = one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state === 'reopened'
const qDismiss = await rest(`/show_ticket_private?show_id=eq.${TS2}&user_id=eq.${siA.id}&question_state=eq.reopened`, { method: 'PATCH', body: { question_state: 'dismissed' }, token: siA.token, headers: { Prefer: 'return=representation' } })
rec('LR-11i', 'reopened question through the Data API: Not Going reopens a dismissed question and clears the status; a duplicate dismissal insert leaves it reopened; another member cannot change it (0 rows); an invalid state and a changed owner are refused; the owner can dismiss it again and nothing else of theirs changes',
  qBefore === 'dismissed' && qNotGoing.status < 300 && qReopened.state === 'reopened' && qReopened.status === 0 && qIgnore.status < 300 && qStillReopened &&
  qOtherPatch.status < 300 && Array.isArray(qOtherPatch.json) && qOtherPatch.json.length === 0 && qBadValue.status >= 400 && qMoveRow.status >= 400 && qNotReopenedYet &&
  qDismiss.status < 300 && qDismiss.json?.[0]?.question_state === 'dismissed' &&
  one(`select question_state from public.show_ticket_private where user_id = '${siA.id}' and show_id = '${TS2}'`).question_state === 'dismissed' &&
  Number(psql(`select count(*) from public.show_ticket_private where user_id = '${uM.id}' and show_id = '${TS2}'`)) === 0,
  `before ${qBefore}, not going ${qNotGoing.status} -> ${JSON.stringify(qReopened)}, ignore ${qIgnore.status}, other ${qOtherPatch.status}/${qOtherPatch.json?.length}, bad ${qBadValue.status}, move ${qMoveRow.status}, dismiss ${qDismiss.status}`)
// Past-show validation inside set_my_rsvp (MIG-023), as real members through the Data API.
const TSP = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Past Ticket Fixture', now() - interval '5 days', 'V', '20:00') returning id`).split('\n')[0]
await saveTicket(siA.token, TSP, 'secured', 'axs')
const pastGoing = await setRsvp(siA.token, TSP, 'going')
const pastMaybe = await setRsvp(siA.token, TSP, 'maybe')
const pastNotGoing = await setRsvp(siA.token, TSP, 'not_going')
const pastFirstNotGoing = await setRsvp(uM.token, TSP, 'not_going')
const pastGhost = await setRsvp(siA.token, '00000000-0000-4000-8000-000000000000', 'going')
const pastAfter = { rsvp: one(`select status from public.rsvps where user_id = '${siA.id}' and show_id = '${TSP}'`).status,
  status: one(`select status from public.show_ticket_status where user_id = '${siA.id}' and show_id = '${TSP}'`).status,
  mRows: Number(psql(`select count(*) from public.rsvps where user_id = '${uM.id}' and show_id = '${TSP}'`)),
  ghostRows: Number(psql(`select count(*) from public.rsvps where show_id = '00000000-0000-4000-8000-000000000000'`)) }
const upcomingAfterRefusal = await setRsvp(siA.token, TS2, 'not_going')
rec('LR-11h', 'past-show RSVP through the Data API: historical Going is accepted; Maybe and Not Going are refused (PostgREST 4xx) and neither the attendance row nor the ticket status changes; a missing show is refused and writes nothing; an upcoming Not Going still works',
  pastGoing.status < 300 && pastMaybe.status >= 400 && pastNotGoing.status >= 400 && pastFirstNotGoing.status >= 400 && pastGhost.status >= 400 &&
  /55000|past shows/.test(JSON.stringify(pastNotGoing.json)) && /P0002|not found/i.test(JSON.stringify(pastGhost.json)) &&
  pastAfter.rsvp === 'going' && pastAfter.status === 'secured' && pastAfter.mRows === 0 && pastAfter.ghostRows === 0 && upcomingAfterRefusal.status < 300,
  `going ${pastGoing.status}, maybe ${pastMaybe.status}, not going ${pastNotGoing.status}, first not going ${pastFirstNotGoing.status}, ghost ${pastGhost.status}, after ${JSON.stringify(pastAfter)}`)
// DR-175 (MIG-062): the same rules cannot be bypassed by writing the table through the Data API.
const rsvpPatch = await rest(`/rsvps?show_id=eq.${TSP}&user_id=eq.${siA.id}`, { method: 'PATCH', token: siA.token, body: { status: 'maybe' } })
const rsvpInsert = await rest('/rsvps', { method: 'POST', token: uM.token, body: { show_id: TSP, user_id: uM.id, status: 'maybe' } })
const rsvpAfter = { rsvp: one(`select status from public.rsvps where user_id = '${siA.id}' and show_id = '${TSP}'`).status,
  mRows: Number(psql(`select count(*) from public.rsvps where user_id = '${uM.id}' and show_id = '${TSP}'`)) }
rec('LR-11m', 'a member cannot insert or update an RSVP through the Data API (DR-175): both are refused as not permitted and nothing changes',
  rsvpPatch.status === 403 && rsvpInsert.status === 403 && rsvpAfter.rsvp === 'going' && rsvpAfter.mRows === 0,
  `patch ${rsvpPatch.status}, insert ${rsvpInsert.status}, after ${JSON.stringify(rsvpAfter)}`)
psql('delete from public.show_ticket_status; delete from public.show_ticket_private; delete from public.shows')

// legacy isolation inside Invite only
const lgA = psql(`insert into public.legacy_identities (legacy_name) values ('Legacy Fixture Invited') returning id`).split('\n')[0]
const emL = `legacy-${rand()}@example.test`, tokL = 'tok-' + rand(12)
const invL = addInvitation(emL, tokL)
psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${invL}', '${lgA}')`)
const prL = await provision(emL, { token: tokL })
const attachedL = one(`select user_id from public.legacy_identities where id = '${lgA}'`).user_id
const claimL = await rpc('claim_my_legacy_identities', {}, prL.signIn?.token)
rec('LR-12', 'legacy identity: confirming the address of an invited member attaches exactly the identity mapped to their invitation, and claiming again attaches nothing',
  attachedL === userByEmail(emL).id && claimL.json?.identities_newly_claimed === 0 && claimL.json?.identities_owned === 1, `attached ${attachedL === userByEmail(emL).id}; ${JSON.stringify(claimL.json).slice(0, 90)}`)

// ---------------------------------------------------------------- admin and policy changes
const emAdmin = `admin-${rand()}@example.test`, tokAdmin = 'tok-' + rand(12)
addInvitation(emAdmin, tokAdmin)
const adm = await provision(emAdmin, { token: tokAdmin })
psql(`insert into public.app_admins (user_id) values ('${userByEmail(emAdmin).id}')`)
const T = adm.signIn.token
const settings0 = await rpc('get_registration_settings', {}, T)
// A stale revision is answered at once with HTTP 409 (PT409). SQLSTATE 40001 would be retried by PostgREST until the gateway timed out (504 after 60 s).
const t1 = Date.now()
const quick = await setMode(T, 'open', 99)
rec('LR-44', 'a stale revision answers at once with HTTP 409 and the settings-changed message', quick.status === 409 && /changed/i.test(message(quick)) && Date.now() - t1 < 3000, `${quick.status} in ${Date.now() - t1} ms`)
const notAdmin = await setMode(siA.token, 'open', 0)
const stale = await setMode(T, 'open', 99)
const bad = await setMode(T, 'sideways', 0)
rec('LR-20', 'policy change: a member cannot change the mode, a stale revision and an invalid mode are refused, and the mode is unchanged',
  notAdmin.status >= 400 && /Administrator/i.test(message(notAdmin)) && stale.status >= 400 && /changed/i.test(message(stale)) && bad.status >= 400 && mode().mode === 'invite_only', `${notAdmin.status}/${stale.status}/${bad.status}`)

// Phase 5C (MIG-028): show series through the real Data API as two real members and an administrator.
const SS1 = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Series Fixture 1', now() + interval '30 days', 'V', '20:00') returning id`).split('\n')[0]
const SS2 = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Series Fixture 2', now() - interval '30 days', 'V', '20:00') returning id`).split('\n')[0]
psql(`insert into public.rsvps (show_id, user_id, status) values ('${SS1}', '${siA.id}', 'going'), ('${SS2}', '${siA.id}', 'going');
  insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${SS1}', '${siA.id}', 'ticket', 8800)`)
const serviceRecords = () => JSON.stringify([rows('select * from public.rsvps order by show_id, user_id'), rows('select * from public.show_costs order by show_id, user_id, category'), rows('select * from public.user_badges order by 1, 2')])
const seriesBefore = serviceRecords()
const prefer = { Prefer: 'return=representation' }
const mkSeries = await rest('/show_series', { method: 'POST', body: { name: 'Fixture Tour', description: 'Two nights', type: 'tour' }, token: siA.token, headers: prefer })
const serId = mkSeries.json?.[0]?.id
const forgedId = await rest('/show_series', { method: 'POST', body: { id: '30000000-0000-4000-8000-000000000001', name: 'Forged id' }, token: siA.token, headers: prefer })
const badArtwork = await rest('/show_series', { method: 'POST', body: { name: 'Bad art', artwork_url: 'https://example.com/a.png' }, token: siA.token, headers: prefer })
const otherStoreArtwork = await rest('/show_series', { method: 'POST', body: { name: 'Other store', artwork_url: 'https://otherstore123.public.blob.vercel-storage.com/a.png' }, token: siA.token, headers: prefer })
const emptyName = await rest('/show_series', { method: 'POST', body: { name: '   ' }, token: siA.token, headers: prefer })
const anonSeries = await rest('/show_series?select=*')
// Which group an existing show is in is an administrator's decision (MIG-143).
const mAssign = await rest(`/shows?id=in.(${SS1},${SS2})`, { method: 'PATCH', body: { series_id: serId }, token: siA.token, headers: prefer })
const assign = await rest(`/shows?id=in.(${SS1},${SS2})`, { method: 'PATCH', body: { series_id: serId }, token: T, headers: prefer })
const serEmbed = await rest(`/shows?select=id,series_id,series:show_series(id,name,description,artwork_url,type)&series_id=eq.${serId}&order=date_time`, { token: uM.token })
const mEdit = await rest(`/show_series?id=eq.${serId}`, { method: 'PATCH', body: { name: 'Fixture Tour (edited by member two)', type: 'festival' }, token: uM.token, headers: prefer })
const mDelete = await rest(`/show_series?id=eq.${serId}`, { method: 'DELETE', token: uM.token, headers: prefer })
const mDetach = await rest(`/shows?id=eq.${SS2}`, { method: 'PATCH', body: { series_id: null }, token: uM.token, headers: prefer })
const aDetach = await rest(`/shows?id=eq.${SS2}`, { method: 'PATCH', body: { series_id: null }, token: T, headers: prefer })
const aReattach = await rest(`/shows?id=eq.${SS2}`, { method: 'PATCH', body: { series_id: serId }, token: T, headers: prefer })
const ghostSeries = await rest(`/shows?id=eq.${SS1}`, { method: 'PATCH', body: { series_id: '30000000-0000-4000-8000-0000000000ff' }, token: T, headers: prefer })
const serAssigned = serviceRecords() === seriesBefore
// Nobody deletes a group on the table any more (MIG-176): public.delete_group asks for the permission.
const aTableDelete = await rest(`/show_series?id=eq.${serId}`, { method: 'DELETE', token: T, headers: prefer })
const mFunctionDelete = await rpc('delete_group', { p_id: serId }, uM.token)
const aDelete = await rpc('delete_group', { p_id: serId }, T)
rec('LR-11j', 'series through the Data API: a member creates one (id, bad artwork host, another Blob store and an empty name are refused; anonymous cannot read), a second member sees it embedded and edits it; a member cannot assign or detach existing shows or delete it; the table refuses every delete; an administrator deletes it through delete_group, which detaches the shows and changes no RSVP, expense or badge',
  mkSeries.status === 201 && mkSeries.json?.[0]?.type === 'tour' && Boolean(serId) && forgedId.status >= 400 && badArtwork.status >= 400 && otherStoreArtwork.status >= 400 && emptyName.status >= 400 && anonSeries.status >= 400 &&
  mAssign.status === 403 && assign.status < 300 && assign.json?.length === 2 &&
  serEmbed.status === 200 && serEmbed.json?.length === 2 && serEmbed.json.every((show) => show.series?.id === serId && show.series.name === 'Fixture Tour' && show.series.type === 'tour') &&
  mEdit.status < 300 && mEdit.json?.[0]?.type === 'festival' && mDelete.status === 403 && aTableDelete.status === 403 && mFunctionDelete.status === 403 &&
  mDetach.status === 403 && aDetach.json?.length === 1 && aReattach.json?.length === 1 && ghostSeries.status >= 400 && serAssigned &&
  aDelete.status === 200 && aDelete.json === 'deleted' &&
  Number(psql(`select count(*) from public.shows where id in ('${SS1}', '${SS2}') and series_id is null`)) === 2 && serviceRecords() === seriesBefore,
  `create ${mkSeries.status}, forged id ${forgedId.status}, bad art ${badArtwork.status}/${otherStoreArtwork.status}, empty ${emptyName.status}, anon ${anonSeries.status}, assign ${assign.json?.length}, embed ${serEmbed.json?.length}, member edit ${mEdit.json?.length}, delete on the table ${mDelete.status}/${aTableDelete.status}, member function ${mFunctionDelete.status}, admin delete ${aDelete.json}`)
psql(`delete from public.rsvps where show_id in ('${SS1}', '${SS2}'); delete from public.show_costs where show_id in ('${SS1}', '${SS2}'); delete from public.shows where id in ('${SS1}', '${SS2}')`)

// Phase 6 (MIG-029, MIG-030), MAINT-01 (MIG-020) and Phase 6A (MIG-026) through the real Data API (DEC-137).
// Usernames: format, reserved names, ownership of previous names, no forged rows, nothing for anonymous callers.
const idAdmin = userByEmail(emAdmin).id
const setName = (token, name) => rpc('set_my_username', { p_username: name }, token)
const nameOf = (id) => one(`select username from public.profiles where id = '${id}'`).username
const unA = 'fx_' + rand(4), unA2 = 'fx_' + rand(4)
const claimA = await setName(siA.token, unA.toUpperCase())
const takenByM = await setName(uM.token, unA)
const reservedM = await setName(uM.token, 'Admin')
const shortM = await setName(uM.token, 'ab')
const badCharsM = await setName(uM.token, 'no-dashes')
const renameA = await setName(siA.token, unA2)
const oldTakenByM = await setName(uM.token, unA)
const forgedRow = await rest('/member_usernames', { method: 'POST', body: { username: 'fx_forged_' + rand(2), user_id: siA.id, claim_number: 5 }, token: uM.token })
const reservedRow = await rest('/member_usernames', { method: 'POST', body: { username: 'admin', user_id: uM.id, claim_number: 1 }, token: uM.token })
const stealDirect = await rest(`/profiles?id=eq.${uM.id}`, { method: 'PATCH', body: { username: unA }, token: uM.token, headers: { Prefer: 'return=representation' } })
const backA = await setName(siA.token, unA)
const anonNames = await rest('/member_usernames?select=*')
const anonClaim = await rpc('set_my_username', { p_username: 'fx_anon_' + rand(2) })
const namesAsM = await rest(`/member_usernames?select=username,user_id,claim_number,claimed_at&user_id=eq.${siA.id}&order=claim_number`, { token: uM.token })
rec('LR-60', 'usernames through the Data API: a claim is stored lower case; taken, reserved, short and invalid names are refused; a previous name stays with its account (another member cannot claim it, directly or by writing their profile) and its owner can return to it; forged and reserved rows are refused; anonymous callers can neither read nor claim',
  claimA.status === 200 && claimA.json === unA && takenByM.status === 409 && /taken/i.test(message(takenByM)) &&
  reservedM.status >= 400 && /reserved/i.test(message(reservedM)) && shortM.status >= 400 && badCharsM.status >= 400 &&
  renameA.status === 200 && nameOf(siA.id) === unA && oldTakenByM.status === 409 &&
  forgedRow.status >= 400 && reservedRow.status >= 400 && stealDirect.status >= 400 && nameOf(uM.id) === null &&
  backA.status === 200 && anonNames.status >= 400 && anonClaim.status >= 400 &&
  namesAsM.status === 200 && namesAsM.json.length === 2 && namesAsM.json.every((r) => Object.keys(r).sort().join() === 'claim_number,claimed_at,user_id,username'),
  `claim ${claimA.status}, taken ${takenByM.status}, reserved ${reservedM.status}, short ${shortM.status}, chars ${badCharsM.status}, old name ${oldTakenByM.status}, forged ${forgedRow.status}/${reservedRow.status}, direct ${stealDirect.status}, back ${backA.status}, anon ${anonNames.status}/${anonClaim.status}`)

// Concurrency: three accounts race for one name, twice each. Exactly one account owns it and every profile stays consistent.
const raceName = 'fx_race_' + rand(3)
const racers = [[siA, 'A'], [uM, 'M'], [{ id: idAdmin, token: T }, 'admin']]
const racedNames = await Promise.all(racers.flatMap(([u, who]) => [0, 1].map(async () => ({ who, id: u.id, res: await setName(u.token, raceName) }))))
const owners = rows(`select user_id from public.member_usernames where username = '${raceName}'`)
const raceWinners = racedNames.filter((x) => x.res.status === 200)
rec('LR-61', 'concurrent claims of one username by three members: exactly one account owns it, every other request is refused cleanly (taken or retry), and only the winner profile shows it',
  owners.length === 1 && raceWinners.length >= 1 && raceWinners.every((x) => x.id === owners[0].user_id) &&
  racedNames.filter((x) => x.id !== owners[0].user_id).every((x) => x.res.status >= 400 && /taken|try again/i.test(message(x.res))) &&
  Number(psql(`select count(*) from public.profiles where username = '${raceName}'`)) === 1 && nameOf(owners[0].user_id) === raceName,
  `winner ${raceWinners[0]?.who}, statuses ${racedNames.map((x) => x.res.status).join('/')}`)

// Community profile: the bio is owner-only plain text; badges come only through the projection (no secret or financial key, no metadata).
const bioOk = await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { bio: 'Fixture bio, line one.' }, token: siA.token, headers: { Prefer: 'return=representation' } })
const bioLong = await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { bio: 'x'.repeat(281) }, token: siA.token })
const bioControl = await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { bio: 'bell ' + String.fromCharCode(7) }, token: siA.token })
const bioOther = await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { bio: 'hijack' }, token: uM.token, headers: { Prefer: 'return=representation' } })
const profAsM = await rest(`/profiles?select=*&id=eq.${siA.id}`, { token: uM.token })
// V2.1 Task 8: pronouns are the owner's own optional one-line text (1 to 50 characters), readable with the profile and writable by nobody else.
const pronOk = await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { pronouns: 'She/They ✦' }, token: siA.token, headers: { Prefer: 'return=representation' } })
const pronBad = []
for (const bad of ['x'.repeat(51), 'he\nhim', 'he\u2028him', ' he/him', '']) pronBad.push((await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { pronouns: bad }, token: siA.token })).status)
const pronOther = await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { pronouns: 'hijack' }, token: uM.token, headers: { Prefer: 'return=representation' } })
const pronAnon = await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { pronouns: 'anon' } })
const pronSeen = await rest(`/profiles?select=pronouns&id=eq.${siA.id}`, { token: uM.token })
const pronCleared = await rest(`/profiles?id=eq.${siA.id}`, { method: 'PATCH', body: { pronouns: null }, token: siA.token, headers: { Prefer: 'return=representation' } })
rec('LR-62b', 'pronouns through the Data API: the owner sets, reads back and removes their own; over 50 characters, a line break, a line separator, outer spaces and an empty string are refused; another member and an anonymous caller cannot change them, and a member reads them with the profile',
  pronOk.status === 200 && pronOk.json?.[0]?.pronouns === 'She/They ✦' && pronBad.every((status) => status >= 400) &&
  pronOther.status < 300 && pronOther.json?.length === 0 && pronAnon.status >= 400 &&
  pronSeen.status === 200 && pronSeen.json?.[0]?.pronouns === 'She/They ✦' &&
  pronCleared.status === 200 && pronCleared.json?.[0]?.pronouns === null && one(`select pronouns from public.profiles where id = '${siA.id}'`).pronouns === null,
  `set ${pronOk.status}, refused ${pronBad.join('/')}, other ${pronOther.json?.length}, anon ${pronAnon.status}, seen ${pronSeen.json?.[0]?.pronouns}, cleared ${pronCleared.status}`)
psql(`insert into public.user_badges (user_id, badge_key, metadata, scope_year) values
  ('${siA.id}', 'first_show', null, null), ('${siA.id}', 'shows_5', null, 2026), ('${siA.id}', 'secret_fixture', '{"artist_name":"Fixture A"}', null),
  ('${siA.id}', 'merch_spend_fixture', '{"amount":1}', null)`)
const badgesViaFn = await rpc('member_badges', { p_member: siA.id }, uM.token)
const badgesAnon = await rpc('member_badges', { p_member: siA.id })
const badgesDirect = await rest(`/user_badges?select=*&user_id=eq.${siA.id}`, { token: uM.token })
rec('LR-62', 'community profile through the Data API: the owner sets a bio (281 characters and control characters refused), another member cannot change it; the profile row holds no email or auth data; member_badges returns only listed non-secret keys with key, year and date (no metadata), directly reading another member badges still returns nothing, and anonymous callers get nothing',
  bioOk.status === 200 && bioOk.json?.[0]?.bio === 'Fixture bio, line one.' && bioLong.status >= 400 && bioControl.status >= 400 &&
  bioOther.status < 300 && bioOther.json?.length === 0 && one(`select bio from public.profiles where id = '${siA.id}'`).bio === 'Fixture bio, line one.' &&
  profAsM.status === 200 && profAsM.json.length === 1 && !Object.keys(profAsM.json[0]).some((k) => /mail|phone|password|token|meta/i.test(k)) &&
  badgesViaFn.status === 200 && badgesViaFn.json.length === 2 &&
  badgesViaFn.json.every((b) => Object.keys(b).sort().join() === 'badge_key,scope_year,secret_description,secret_image_url,secret_kind,secret_name,unlocked_at' && b.secret_kind === null && b.secret_name === null) &&
  badgesViaFn.json.map((b) => b.badge_key).sort().join() === 'first_show,shows_5' &&
  badgesAnon.status >= 400 && badgesDirect.status === 200 && badgesDirect.json.length === 0,
  `bio ${bioOk.status}/${bioLong.status}/${bioControl.status}, other ${bioOther.json?.length}, badges ${badgesViaFn.json?.map((b) => b.badge_key).join(',')}, anon ${badgesAnon.status}, direct ${badgesDirect.json?.length}`)
psql('delete from public.user_badges')

// Artist identities: members create untracked identities (Spotify optional, identical names allowed), never tracked ones, and cannot delete;
// the lineup RPC keeps billing, order and billed names, is atomic, and a rename keeps history; an administrator deletes only unused identities.
const LS = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Lineup Fixture', now() + interval '40 days', 'V', '20:00') returning id`).split('\n')[0]
const mkArtist = (body, token = siA.token) => rest('/artists', { method: 'POST', body, token, headers: prefer })
const local1 = await mkArtist({ artist_name: 'Fixture Local Act', disambiguation: 'Boston', is_active: false })
const local2 = await mkArtist({ artist_name: 'Fixture Local Act', disambiguation: 'Denver', is_active: false }, uM.token)
const spare = await mkArtist({ artist_name: 'Fixture Spare', is_active: false })
const trackedForge = await mkArtist({ artist_name: 'Fixture Forge', spotify_id: 'A'.repeat(22), spotify_url: 'https://open.spotify.com/artist/' + 'A'.repeat(22), is_active: true })
const defaultTracked = await mkArtist({ artist_name: 'Fixture Default' })
const badSpotify = await mkArtist({ artist_name: 'Fixture Bad Id', spotify_id: 'short', is_active: false })
const badImage = await mkArtist({ artist_name: 'Fixture Bad Art', image_url: 'https://example.com/a.png', is_active: false })
const a1 = local1.json?.[0]?.id, a2 = local2.json?.[0]?.id, a3 = spare.json?.[0]?.id
const trackPatch = await rest(`/artists?id=eq.${a1}`, { method: 'PATCH', body: { is_active: true }, token: uM.token, headers: prefer })
const memberDelete = await rest(`/artists?id=eq.${a3}`, { method: 'DELETE', token: siA.token, headers: prefer })
const memberRpcDelete = await rpc('delete_unused_artist', { p_artist_id: a3 }, siA.token)
const lineup = await rpc('set_show_lineup', { p_show_id: LS, p_lineup: [
  { name: 'Fixture Local Act (Boston)', position: 'Headliner', artist_id: a1 },
  { name: 'Opening Fixture', position: 'Support' },
  { name: 'Fixture Local Act', position: 'Local', artist_id: a2 },
] }, uM.token)
const lineupRows = () => rows(`select slot, billed_name, billing, artist_id from public.show_lineup where show_id = '${LS}' order by slot`)
const savedRows = JSON.stringify(lineupRows())
// MIG-033: gateway secret-key requests must read the normalized badge source, without acquiring writes.
const serviceLineup = await rest(`/show_lineup?select=show_id,slot,billed_name,billing,artist_id&show_id=eq.${LS}`, { key: SEC })
const serviceLineupInsert = await rest('/show_lineup', { key: SEC, method: 'POST', body: { show_id: LS, slot: 49, billed_name: 'Forbidden' } })
const serviceLineupUpdate = await rest(`/show_lineup?show_id=eq.${LS}`, { key: SEC, method: 'PATCH', body: { billed_name: 'Forbidden' } })
const serviceLineupDelete = await rest(`/show_lineup?show_id=eq.${LS}`, { key: SEC, method: 'DELETE' })
rec('LR-69', 'MIG-033 real Data API: secret key reads normalized lineup; INSERT, UPDATE and DELETE remain denied and rows unchanged',
  serviceLineup.status === 200 && serviceLineup.json?.length === 3 &&
  [serviceLineupInsert, serviceLineupUpdate, serviceLineupDelete].every((r) => r.status === 403 && r.json?.code === '42501') &&
  JSON.stringify(lineupRows()) === savedRows)
// The current revision, so each refusal below is for its own reason and not for a stale page.
const ghostLineup = await rpc('set_show_lineup', { p_show_id: LS, p_expected_revision: 1, p_lineup: [{ name: 'Ghost', position: 'Headliner', artist_id: '30000000-0000-4000-8000-0000000000aa' }] }, siA.token)
const noBilling = await rpc('set_show_lineup', { p_show_id: LS, p_expected_revision: 1, p_lineup: [{ name: 'No Billing' }] }, siA.token)
const anonLineup = await rpc('set_show_lineup', { p_show_id: LS, p_lineup: [] })
const anonLineupRead = await rest('/show_lineup?select=*')
const renamed = await rest(`/artists?id=eq.${a1}`, { method: 'PATCH', body: { artist_name: 'Fixture Local Act Renamed' }, token: uM.token, headers: prefer })
const adminUsed = await rpc('delete_unused_artist', { p_artist_id: a1 }, T)
const adminUnused = await rpc('delete_unused_artist', { p_artist_id: a3 }, T)
const showJson = one(`select show_artists from public.shows where id = '${LS}'`).show_artists
const lr = lineupRows()
rec('LR-63', 'artist identities through the Data API: members create untracked identities with or without Spotify and identical names; tracked, default-tracked, malformed Spotify ID and untrusted artwork inserts are refused; a member cannot start tracking or delete; the lineup RPC stores billing, order and billed names in both forms, refuses a missing artist or billing atomically and anonymous calls; a rename keeps the billed history and the link; an administrator cannot delete a used identity but deletes an unused one',
  local1.status === 201 && local2.status === 201 && spare.status === 201 && a1 !== a2 &&
  trackedForge.status >= 400 && defaultTracked.status >= 400 && badSpotify.status >= 400 && badImage.status >= 400 &&
  trackPatch.status >= 400 && memberDelete.status >= 400 && memberRpcDelete.status >= 400 && /permission/i.test(message(memberRpcDelete)) &&
  lineup.status === 200 && lr.length === 3 && lr.map((r) => r.billing).join() === 'Headliner,Support,Local' &&
  lr[0].artist_id === a1 && lr[1].artist_id === null && lr[2].artist_id === a2 && lr[0].billed_name === 'Fixture Local Act (Boston)' &&
  Array.isArray(showJson) && showJson.length === 3 && showJson[0].artist_id === a1 && !('artist_id' in showJson[1]) && showJson[2].position === 'Local' &&
  ghostLineup.status >= 400 && noBilling.status >= 400 && anonLineup.status >= 400 && anonLineupRead.status >= 400 && JSON.stringify(lr) === savedRows &&
  renamed.status === 200 && lr[0].billed_name === 'Fixture Local Act (Boston)' &&
  adminUsed.status >= 400 && /lineup/i.test(message(adminUsed)) && adminUnused.status < 300 &&
  Number(psql(`select count(*) from public.artists where id = '${a3}'`)) === 0 && Number(psql(`select count(*) from public.artists where id = '${a1}'`)) === 1,
  `create ${local1.status}/${local2.status}, tracked ${trackedForge.status}, default ${defaultTracked.status}, bad id ${badSpotify.status}, bad art ${badImage.status}, track ${trackPatch.status}, delete ${memberDelete.status}/${memberRpcDelete.status}, lineup ${lineup.status}, ghost ${ghostLineup.status}, no billing ${noBilling.status}, anon ${anonLineup.status}/${anonLineupRead.status}, admin used ${adminUsed.status}, unused ${adminUnused.status}`)

// Venue identities: members create and edit them and link shows; untrusted artwork and anonymous reads are refused; nobody deletes one on the
// table (MIG-176), an administrator deletes through public.delete_unused_venue, and never a venue a show still uses.
const mkVenue = (body, token = siA.token) => rest('/venues', { method: 'POST', body, token, headers: prefer })
const v1 = await mkVenue({ name: 'Fixture Hall', city: 'Boston', address: '1 Fixture Way' })
const v2 = await mkVenue({ name: 'Fixture Hall', city: 'Boston' }, uM.token)
const vBadArt = await mkVenue({ name: 'Fixture Art', city: 'Boston', image_url: 'https://example.com/a.png' })
const vNoCity = await mkVenue({ name: 'Fixture Nowhere', city: '  ' })
const vId = v1.json?.[0]?.id, vId2 = v2.json?.[0]?.id
const vLink = await rest(`/shows?id=eq.${LS}`, { method: 'PATCH', body: { venue_id: vId }, token: uM.token, headers: prefer })
const vEdit = await rest(`/venues?id=eq.${vId}`, { method: 'PATCH', body: { name: 'Fixture Hall (renamed)' }, token: uM.token, headers: prefer })
const vMemberDelete = await rest(`/venues?id=eq.${vId2}`, { method: 'DELETE', token: uM.token, headers: prefer })
const vAnon = await rest('/venues?select=*')
const vTableDelete = await rest(`/venues?id=eq.${vId2}`, { method: 'DELETE', token: T, headers: prefer })
const vMemberFunction = await rpc('delete_unused_venue', { p_id: vId2 }, uM.token)
const vAdminUsed = await rpc('delete_unused_venue', { p_id: vId }, T)
const vAdminUnused = await rpc('delete_unused_venue', { p_id: vId2 }, T)
rec('LR-64', 'venue identities through the Data API: members create (identical names allowed) and edit venues and link a show while the show keeps its venue text; untrusted artwork, an empty city and anonymous reads are refused; the table refuses every delete and a member the function; an administrator cannot delete a venue in use and deletes an unused one',
  v1.status === 201 && v2.status === 201 && vId !== vId2 && vBadArt.status >= 400 && vNoCity.status >= 400 &&
  vLink.status === 200 && vLink.json?.[0]?.venue_id === vId && vLink.json?.[0]?.venue === 'V' && vEdit.status === 200 && vEdit.json?.length === 1 &&
  vMemberDelete.status === 403 && vTableDelete.status === 403 && vMemberFunction.status === 403 && vAnon.status >= 400 &&
  vAdminUsed.json === 'in_use' && vAdminUnused.json === 'deleted' &&
  Number(psql(`select count(*) from public.venues where id = '${vId}'`)) === 1,
  `create ${v1.status}/${v2.status}, bad art ${vBadArt.status}, no city ${vNoCity.status}, link ${vLink.status}, edit ${vEdit.status}, delete on the table ${vMemberDelete.status}/${vTableDelete.status}, member function ${vMemberFunction.status}, anon ${vAnon.status}, admin used ${vAdminUsed.json}, unused ${vAdminUnused.json}`)
// Atomic show save (B-54): save_show writes the show and its lineup in one transaction on the member's session; any refused
// part (a deleted artist, venue or series, an invalid billing) leaves nothing behind, and anonymous calls are refused.
const ssShow = { title: 'Fixture Atomic', date_time: new Date(Date.now() + 50 * 864e5).toISOString(), time_local: '20:00', venue: 'Fixture Hall', city: 'Boston', venue_id: vId }
const ssCreate = await rpc('save_show', { p_show_id: null, p_show: ssShow, p_lineup: [{ name: 'Fixture Billed', position: 'Headliner', artist_id: a2 }] }, uM.token)
const ssId = ssCreate.json?.id
const ssState = () => JSON.stringify([rows(`select title, notes, venue_id, series_id, show_artists from public.shows where id = '${ssId}'`), rows(`select slot, billed_name, billing, artist_id from public.show_lineup where show_id = '${ssId}' order by slot`)])
const ssBefore = ssState()
const ssGhostArtist = await rpc('save_show', { p_show_id: ssId, p_lineup_revision: 1, p_show: { title: 'Must Not Stick' }, p_lineup: [{ name: 'Ghost', position: 'Support', artist_id: '30000000-0000-4000-8000-0000000000ab' }] }, siA.token)
const ssBadBilling = await rpc('save_show', { p_show_id: ssId, p_lineup_revision: 1, p_show: { notes: 'Must Not Stick' }, p_lineup: [{ name: 'X', position: 'Opener' }] }, siA.token)
const ssGhostVenue = await rpc('save_show', { p_show_id: ssId, p_lineup_revision: 1, p_show: { title: 'Must Not Stick', venue_id: '30000000-0000-4000-8000-0000000000ac' }, p_lineup: [] }, siA.token)
const ssUnknown = await rpc('save_show', { p_show_id: ssId, p_show: { show_artists: [] }, p_lineup: null }, siA.token)
const ssAfterRefusals = ssState()
const ssNewGhost = await rpc('save_show', { p_show_id: null, p_show: { ...ssShow, title: 'Fixture Never Created' }, p_lineup: [{ name: 'Ghost', position: 'Support', artist_id: '30000000-0000-4000-8000-0000000000ab' }] }, uM.token)
const ssAnon = await rpc('save_show', { p_show_id: null, p_show: { ...ssShow, title: 'Fixture Anonymous' }, p_lineup: null })
const ssEdit = await rpc('save_show', { p_show_id: ssId, p_show: { title: 'Fixture Atomic (edited)' }, p_lineup: null }, siA.token)
const ssMissing = await rpc('save_show', { p_show_id: '30000000-0000-4000-8000-0000000000ad', p_show: { title: 'Ghost' }, p_lineup: null }, siA.token)
const ssEdited = one(`select title, venue_id, jsonb_array_length(show_artists) n from public.shows where id = '${ssId}'`)
rec('LR-65', 'atomic show save through the Data API: a member creates a show with a linked venue and lineup in one call; an edit refused for a deleted artist, an invalid billing, a deleted venue or an unknown field leaves the show and lineup exactly as they were; a create refused for a deleted artist leaves no show; anonymous calls are refused; a partial edit keeps the venue link and the lineup; a missing show is a 404-class error',
  ssCreate.status === 200 && Boolean(ssId) && ssCreate.json?.venue_id === vId && ssCreate.json?.show_artists?.[0]?.artist_id === a2 &&
  ssGhostArtist.status >= 400 && ssBadBilling.status >= 400 && ssGhostVenue.status >= 400 && ssUnknown.status >= 400 && ssAfterRefusals === ssBefore &&
  ssNewGhost.status >= 400 && ssAnon.status >= 400 && Number(psql(`select count(*) from public.shows where title in ('Fixture Never Created', 'Fixture Anonymous')`)) === 0 &&
  ssEdit.status === 200 && ssEdited.title === 'Fixture Atomic (edited)' && ssEdited.venue_id === vId && Number(ssEdited.n) === 1 &&
  ssMissing.status >= 400 && /not found/i.test(message(ssMissing)),
  `create ${ssCreate.status}, ghost artist ${ssGhostArtist.status}, billing ${ssBadBilling.status}, ghost venue ${ssGhostVenue.status}, unknown ${ssUnknown.status}, unchanged ${ssAfterRefusals === ssBefore}, new ghost ${ssNewGhost.status}, anon ${ssAnon.status}, edit ${ssEdit.status}, missing ${ssMissing.status} ${message(ssMissing)}`)
psql(`delete from public.shows where id = '${ssId}'`)
// Concurrency, deterministic (pattern of LR-42b): one side holds its transaction open on a real database session while the
// other side runs through the Data API. Whichever commits first, a deletion restriction or a username claim holds.
// The claims PostgREST sets for a member who signed in with a password: private.is_member() requires a primary credential in amr (MIG-056).
const memberClaims = (uid) => JSON.stringify({ sub: uid, role: 'authenticated', aal: 'aal1', amr: [{ method: 'password', timestamp: 1796900000 }] })
const asMemberSql = (uid, body) => `begin; set local role authenticated; select set_config('request.jwt.claims', '${memberClaims(uid)}', true), set_config('request.jwt.claim.sub', '${uid}', true); ${body} select pg_sleep(5); commit;`
// Five seconds: on a busy computer it takes seconds to see that the lock is held, and the other side must still find it (checked: over 700 ms).
const holdWhile = async (uid, body, apiCall) => {
  const hold = psqlAsync(asMemberSql(uid, body))
  // Until the held statement is done and its transaction sleeps: on a busy computer that takes longer than any fixed pause.
  for (let i = 0; i < 100 && psql(`select count(*) from pg_stat_activity where wait_event = 'PgSleep'`) === '0'; i++) await pause(50)
  const started = Date.now()
  const res = await apiCall()
  const waited = Date.now() - started
  await hold
  return { res, waited }
}
const cxShow = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Fixture Race Show', now() + interval '60 days', 'V', '20:00') returning id`).split('\n')[0]
const cxArtist1 = psql(`insert into public.artists (artist_name, is_active) values ('Fixture Race One', false) returning id`).split('\n')[0]
const cxArtist2 = psql(`insert into public.artists (artist_name, is_active) values ('Fixture Race Two', false) returning id`).split('\n')[0]
const cxVenue1 = psql(`insert into public.venues (name, city) values ('Fixture Race Hall', 'Boston') returning id`).split('\n')[0]
const cxVenue2 = psql(`insert into public.venues (name, city) values ('Fixture Race Room', 'Boston') returning id`).split('\n')[0]
const cxLineup = (artist) => JSON.stringify([{ name: 'Race Billing', position: 'Headliner', artist_id: artist }])
const cxState = () => JSON.stringify(rows(`select title, venue_id, show_artists from public.shows where id = '${cxShow}'`)) + JSON.stringify(rows(`select * from public.show_lineup where show_id = '${cxShow}'`))
const cxBefore = cxState()
// (1) The administrator's delete holds the artist row; a member's save linking it waits, then fails and saves nothing.
const delFirst = await holdWhile(idAdmin, `select public.delete_unused_artist('${cxArtist1}');`,
  () => rpc('save_show', { p_show_id: cxShow, p_show: { title: 'Must Not Stick' }, p_lineup: JSON.parse(cxLineup(cxArtist1)) }, uM.token))
const delFirstOk = delFirst.res.status === 409 && delFirst.waited > 700 && cxState() === cxBefore && Number(psql(`select count(*) from public.artists where id = '${cxArtist1}'`)) === 0
// (2) A member's save linking the artist is in flight; the administrator's delete waits, then is refused.
const saveFirst = await holdWhile(uM.id, `select public.save_show('${cxShow}', '{}'::jsonb, '${cxLineup(cxArtist2)}'::jsonb);`,
  () => rpc('delete_unused_artist', { p_artist_id: cxArtist2 }, T))
const saveFirstOk = saveFirst.res.status >= 400 && /lineup/i.test(message(saveFirst.res)) && saveFirst.waited > 700 &&
  Number(psql(`select count(*) from public.artists where id = '${cxArtist2}'`)) === 1 && Number(psql(`select count(*) from public.show_lineup where show_id = '${cxShow}' and artist_id = '${cxArtist2}'`)) === 1
// (3) Venues: the administrator's delete is in flight; a member's save linking the venue waits, then fails.
const vDelFirst = await holdWhile(idAdmin, `select public.delete_unused_venue('${cxVenue1}');`,
  () => rpc('save_show', { p_show_id: cxShow, p_show: { venue_id: cxVenue1 }, p_lineup: null }, uM.token))
const vDelFirstOk = vDelFirst.res.status === 409 && vDelFirst.waited > 700 && one(`select venue_id from public.shows where id = '${cxShow}'`).venue_id === null
// (4) A member's save linking the venue is in flight; the administrator's delete waits, then is refused.
const vSaveFirst = await holdWhile(uM.id, `select public.save_show('${cxShow}', '{"venue_id":"${cxVenue2}"}'::jsonb, null);`,
  () => rpc('delete_unused_venue', { p_id: cxVenue2 }, T))
const vSaveFirstOk = vSaveFirst.res.json === 'in_use' && vSaveFirst.waited > 700 && Number(psql(`select count(*) from public.venues where id = '${cxVenue2}'`)) === 1
// (5) Usernames: one member's claim is in flight; another member claiming the same name (in another case) waits, then is told it is taken.
const cxName = 'fx_race_' + rand(3)
const nameRace = await holdWhile(siA.id, `select public.set_my_username('${cxName}');`, () => rpc('set_my_username', { p_username: cxName.toUpperCase() }, uM.token))
const nameRaceOk = nameRace.res.status === 409 && /taken/i.test(message(nameRace.res)) && nameRace.waited > 700 &&
  JSON.stringify(rows(`select user_id from public.member_usernames where username = '${cxName}'`).map((r) => r.user_id)) === JSON.stringify([siA.id]) && nameOf(siA.id) === cxName
rec('LR-66', 'concurrency, deterministic: an artist delete in flight makes a concurrent lineup save wait and fail with nothing saved, and a lineup save in flight makes the delete wait and be refused; the same holds for a venue delete and a show save linking the venue; a username claim in flight makes a concurrent claim of the same name wait and be refused as taken',
  delFirstOk && saveFirstOk && vDelFirstOk && vSaveFirstOk && nameRaceOk,
  `artist delete first ${delFirst.res.status} after ${delFirst.waited} ms, save first ${saveFirst.res.status} after ${saveFirst.waited} ms, venue delete first ${vDelFirst.res.status} after ${vDelFirst.waited} ms, venue save first ${vSaveFirst.res.status} after ${vSaveFirst.waited} ms, name ${nameRace.res.status} after ${nameRace.waited} ms`)
psql(`delete from public.shows where id = '${cxShow}'; delete from public.artists where id = '${cxArtist2}'; delete from public.venues where id = '${cxVenue2}'`)

// MAINT-07.2 (MIG-031): an unlocked secret badge reaches another member through the projection with its display fields; a locked
// one never does (no key, name, description or artwork); financial badges and raw award rows stay private.
psql(`insert into public.secret_badge_definitions (key, spotify_id, name, description, image_url, scope) values
  ('secret_lr_earned', 'lrEarnedAAAAAAAAAAAAAA', 'Fixture Earned Secret', 'Fixture earned description.', null, 'lifetime'),
  ('secret_lr_locked', 'lrLockedAAAAAAAAAAAAAA', 'Fixture Locked Secret', 'Fixture locked description.', null, 'lifetime');
  insert into public.user_badges (user_id, badge_key, metadata) values
  ('${siA.id}', 'secret_lr_earned', '{"artist_name":"Fixture Artist","image_url":"https://i.scdn.co/image/lr"}'),
  ('${siA.id}', 'merch_whale', null), ('${siA.id}', 'shows_5', null)`)
const secretAsM = await rpc('member_badges', { p_member: siA.id }, uM.token)
const secretAnon = await rpc('member_badges', { p_member: siA.id })
const secretDirect = await rest(`/user_badges?select=*&user_id=eq.${siA.id}`, { token: uM.token })
const secretDefs = await rest('/secret_badge_definitions?select=*', { token: uM.token })
const earnedRow = secretAsM.json?.find?.((b) => b.badge_key === 'secret_lr_earned')
rec('LR-67', 'unlocked secret badges through the Data API (MIG-031): another member receives an earned secret badge with its name, description and artwork, never a locked one (no key, name, description or artwork anywhere in the response), never a financial badge or other metadata; raw award rows and the definitions stay unreadable; anonymous callers get nothing',
  secretAsM.status === 200 && earnedRow?.secret_kind === 'artist' && earnedRow.secret_name === 'Fixture Earned Secret' &&
  earnedRow.secret_description === 'Fixture earned description.' && earnedRow.secret_image_url === 'https://i.scdn.co/image/lr' &&
  !/secret_lr_locked|Fixture Locked|lrLocked|Fixture Artist/.test(secretAsM.text) &&
  secretAsM.json.map((b) => b.badge_key).sort().join() === 'secret_lr_earned,shows_5' &&
  secretAnon.status >= 400 && secretDirect.status === 200 && secretDirect.json.length === 0 && secretDefs.status >= 400,
  `projection ${secretAsM.status} ${secretAsM.json?.map?.((b) => b.badge_key).join(',')}, anon ${secretAnon.status}, direct ${secretDirect.json?.length}, definitions ${secretDefs.status}`)
// An awarded definition can never be deleted (MIG-040); fixture cleanup bypasses that rule only here.
psql(`delete from public.user_badges; alter table public.secret_badge_definitions disable trigger secret_badge_lifecycle;
  delete from public.secret_badge_definitions where key like 'secret_lr_%';
  alter table public.secret_badge_definitions enable trigger secret_badge_lifecycle`)

// MAINT-07.3 (MIG-032): the expense preference is private to its owner, saved through the owner's own session, and a missing row
// means the default (hidden).
const prefOf = (token) => rest('/member_preferences?select=*', { token })
const prefInitial = await prefOf(siA.token)
const prefOn = await rpc('set_my_expense_visibility', { p_show: true }, siA.token)
const prefAsM = await prefOf(uM.token)
const prefPatchM = await rest(`/member_preferences?user_id=eq.${siA.id}`, { method: 'PATCH', body: { show_expenses_by_default: false }, token: uM.token, headers: prefer })
const prefForge = await rest('/member_preferences', { method: 'POST', body: { user_id: siA.id, show_expenses_by_default: false }, token: uM.token })
const prefMOwn = await rpc('set_my_expense_visibility', { p_show: false }, uM.token)
const prefAnon = await prefOf(undefined)
const prefAnonSet = await rpc('set_my_expense_visibility', { p_show: true })
const prefAfter = await prefOf(siA.token)
const prefOff = await rpc('set_my_expense_visibility', { p_show: false }, siA.token)
rec('LR-68', 'expense preference through the Data API (MIG-032): an existing account has no row (hidden by default); the owner turns it on and off through the RPC; another member reads none of it, cannot change or forge it and saves their own independently; anonymous calls are refused',
  prefInitial.status === 200 && prefInitial.json.length === 0 && prefOn.status === 200 && prefOn.json === true &&
  prefAsM.status === 200 && prefAsM.json.every((r) => r.user_id === uM.id) && prefPatchM.status < 300 && prefPatchM.json?.length === 0 &&
  prefForge.status >= 400 && prefMOwn.status === 200 && prefMOwn.json === false && prefAnon.status >= 400 && prefAnonSet.status >= 400 &&
  prefAfter.status === 200 && JSON.stringify(prefAfter.json) === JSON.stringify([{ user_id: siA.id, show_expenses_by_default: true, badges_acknowledged_through: null, introduction_claimed_at: null, share_attendance_names: true, account_checklist_dismissed_at: null, badges_to_reveal: [], export_brand_name: true, passport_stamped: null, feature_visibility: {}, music_service: null, maps_service: null, recap_posters: {}, journal_view: null, hall_of_fame: {}, showdown: {} }]) &&
  prefOff.status === 200 && prefOff.json === false && one(`select show_expenses_by_default v from public.member_preferences where user_id = '${siA.id}'`).v === false,
  `initial ${prefInitial.json?.length}, on ${prefOn.json}, as other ${prefAsM.json?.length}, patch ${prefPatchM.json?.length}, forge ${prefForge.status}, anon ${prefAnon.status}/${prefAnonSet.status}`)
psql('delete from public.member_preferences')
psql(`delete from public.shows where id = '${LS}'; delete from public.venues where id = '${vId}'; delete from public.artists where id in ('${a1}', '${a2}')`)

// MAINT-09 (MIG-034, MIG-035): stable lineup entries and artist attendance through the real Data API, with real Auth
// sessions, and races between real database connections.
const AS = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Attendance Fixture', now() - interval '3 days', 'V', '20:00') returning id`).split('\n')[0]
const acts = (n) => Array.from({ length: n }, (_, i) => ({ name: `Fixture Act ${i + 1}`, position: i === 0 ? 'Headliner' : 'Support' }))
const asEntries = () => rows(`select id, billed_name, billing from public.show_lineup where show_id = '${AS}' order by slot`)
const asRevision = () => one(`select lineup_revision r from public.shows where id = '${AS}'`).r
const sent = () => asEntries().map((e) => ({ entry_id: e.id, name: e.billed_name, position: e.billing }))
const writeAs = (token, list, revision) => rpc('set_show_lineup', { p_show_id: AS, p_lineup: list, p_expected_revision: revision }, token)
const first = await writeAs(siA.token, acts(200), 0)
const tooMany = await writeAs(siA.token, acts(201), asRevision())
const ids = asEntries().map((e) => e.id)
const staleWrite = await writeAs(uM.token, sent().slice(0, 3), 0)
const staleSame = await writeAs(uM.token, sent(), 0)
const directInsert = await rest('/show_lineup', { method: 'POST', token: uM.token, body: { show_id: AS, slot: 300, billed_name: 'Direct' } })
const directDelete = await rest(`/show_lineup?show_id=eq.${AS}`, { method: 'DELETE', token: uM.token })
const directJson = await rest(`/shows?id=eq.${AS}`, { method: 'PATCH', token: uM.token, body: { show_artists: [] } })
const adminDelete = await rest(`/show_lineup?show_id=eq.${AS}`, { method: 'DELETE', token: T })
rec('LR-70', 'lineup writes through the Data API (MIG-034): 200 entries save and 201 are refused; a stale changed lineup is HTTP 409 and a stale unchanged one writes nothing; members and administrators cannot write lineup rows or the billing JSON directly',
  first.status === 200 && first.json.length === 200 && tooMany.status === 400 && ids.length === 200 && asRevision() === 1 &&
  staleWrite.status === 409 && staleSame.status === 200 && asEntries().map((e) => e.id).join() === ids.join() &&
  [directInsert, directDelete, directJson, adminDelete].every((r) => r.status === 403 && r.json?.code === '42501'),
  `first ${first.status}, 201 ${tooMany.status}, stale ${staleWrite.status}/${staleSame.status}, direct ${directInsert.status}/${directDelete.status}/${directJson.status}, admin ${adminDelete.status}`)

psql(`insert into public.rsvps (show_id, user_id, status) values ('${AS}', '${siA.id}', 'going'), ('${AS}', '${uM.id}', 'going')`)
const counters = (user) => rows(`select version from public.member_attendance_state where user_id = '${user}'`)[0] ?? { version: 0 }
const badgeEpoch = () => psql('select public.read_badge_input_epoch()')
const saveBody = (user, entryIds, over = {}) => ({
  p_user: user, p_show_id: AS, p_custom: true, p_entry_ids: entryIds, p_lineup_revision: asRevision(),
  p_state_version: counters(user).version, p_badge_epoch: badgeEpoch(), p_evaluated_at: new Date().toISOString(),
  p_revoke: [], ...over,
})
const serverRpc = (fn, body) => rest('/rpc/' + fn, { method: 'POST', body, key: SEC })
const chosen = (user) => rows(`select entry_id from public.show_attendance_entries where user_id = '${user}' and show_id = '${AS}' order by entry_id`).map((r) => r.entry_id)
const attempts = []
for (const [who, token] of [['owner', siA.token], ['another member', uM.token], ['administrator', T], ['anonymous', undefined]]) {
  attempts.push([who, await rpc('save_attendance_selection', saveBody(siA.id, ids.slice(0, 1)), token)])
  attempts.push([who, await rpc('award_badges', { p_user: siA.id, p_badge_epoch: badgeEpoch(), p_awards: [{ badge_key: 'shows_100' }] }, token)])
  attempts.push([who, await rest('/show_attendance_selections', { method: 'POST', token, body: { user_id: siA.id, show_id: AS, reviewed_revision: 1 } })])
  attempts.push([who, await rest('/show_attendance_entries', { method: 'POST', token, body: { user_id: siA.id, show_id: AS, entry_id: ids[0] } })])
}
const nothingWritten = chosen(siA.id).length === 0 && Number(psql(`select count(*) from public.user_badges where badge_key = 'shows_100'`)) === 0
const saved = await serverRpc('save_attendance_selection', saveBody(siA.id, ids.slice(0, 199)))
const reads = async (token) => (await Promise.all(ATTENDANCE_TABLES.map((t) => rest(`/${t}?select=user_id&limit=500`, { token })))).map((r) => (r.status === 200 ? r.json.length : r.status))
const readOwner = await reads(siA.token), readOther = await reads(uM.token), readAdmin = await reads(T), readAnon = await reads(undefined)
const seen = await rpc('attendance_overrides', { p_show_ids: [AS] }, uM.token)
const anonSeen = await rpc('attendance_overrides', { p_show_ids: [AS] })
const anonDupes = await rpc('claimed_duplicate_rsvps', { p_show_ids: [AS] })
const memberEdit = await rest(`/show_attendance_entries?user_id=eq.${siA.id}`, { method: 'DELETE', token: uM.token })
const serviceEdit = await rest(`/show_attendance_selections?user_id=eq.${siA.id}`, { method: 'DELETE', key: SEC })
rec('LR-71', 'artist attendance authorization (MIG-035): no session, including the owner and an administrator, can execute either write function or write a table; only the secret key saves; owners read their own rows only; others learn the seen entries through the one function; anonymous callers get nothing; even the secret key cannot write the tables directly',
  attempts.every(([, r]) => r.status === 401 || r.status === 403) && nothingWritten && saved.status === 200 && saved.json === 1 &&
  JSON.stringify(readOwner) === '[1,199,1]' && JSON.stringify(readOther.slice(0, 2)) === '[0,0]' && JSON.stringify(readAdmin.slice(0, 2)) === '[0,0]' && readAnon.every((r) => r === 401) &&
  seen.status === 200 && seen.json.length === 1 && seen.json[0].user_id === siA.id && seen.json[0].entry_ids.length === 199 && Object.keys(seen.json[0]).sort().join() === 'entry_ids,show_id,user_id' &&
  anonSeen.status === 401 && anonDupes.status === 401 && memberEdit.status === 403 && serviceEdit.status === 403 && chosen(siA.id).length === 199,
  `writes ${attempts.map(([, r]) => r.status).join()}, saved ${saved.status}, reads ${JSON.stringify([readOwner, readOther, readAdmin, readAnon])}, overrides ${seen.status}`)

const staleState = await serverRpc('save_attendance_selection', saveBody(siA.id, ids.slice(0, 2), { p_state_version: 0 }))
const staleLineup = await serverRpc('save_attendance_selection', saveBody(siA.id, ids.slice(0, 2), { p_lineup_revision: 0 }))
const staleNoop = await serverRpc('save_attendance_selection', saveBody(siA.id, ids.slice(0, 199), { p_state_version: 0, p_lineup_revision: 0 }))
// Six saves from one starting point, all different: exactly one may win.
const base = saveBody(siA.id, [])
const racedSaves = await Promise.all(Array.from({ length: 6 }, (_, i) => serverRpc('save_attendance_selection', { ...base, p_entry_ids: [ids[i]] })))
const lineupBase = { list: sent(), revision: asRevision() }
const racedLineups = await Promise.all(Array.from({ length: 6 }, (_, i) => writeAs(i % 2 ? uM.token : siA.token, [...lineupBase.list.slice(0, 20), { name: `Raced ${i}`, position: 'Local' }], lineupBase.revision)))
rec('LR-72', 'conflicts and simultaneous requests: stale attendance and stale lineup are HTTP 409 and an unchanged stale save succeeds without writing; of six simultaneous saves of one selection exactly one wins, and of six simultaneous lineup edits from one revision exactly one wins',
  staleState.status === 409 && message(staleState) === 'attendance_changed' && staleLineup.status === 409 && message(staleLineup) === 'lineup_changed' &&
  staleNoop.status === 200 && staleNoop.json === 1 &&
  racedSaves.filter((r) => r.status === 200).length === 1 && racedSaves.filter((r) => r.status === 409).length === 5 && counters(siA.id).version === 2 &&
  racedLineups.filter((r) => r.status === 200).length === 1 && racedLineups.filter((r) => r.status === 409).length === 5 && asRevision() === lineupBase.revision + 1 && asEntries().length === 21,
  `stale ${staleState.status}/${staleLineup.status}/${staleNoop.status}, saves ${racedSaves.map((r) => r.status).join()}, lineups ${racedLineups.map((r) => r.status).join()}`)

// One side holds its transaction open on its own database session while the other runs through the Data API.
const holdServer = async (body, apiCall) => {
  const { observed, result } = await atBadgeWriteBoundary('set local role service_role; ' + body, apiCall)
  return { res: result, blocked: observed }
}
const sqlSave = (b) => `select public.save_attendance_selection('${b.p_user}', '${b.p_show_id}', ${b.p_custom}, '{${b.p_entry_ids.join()}}', ${b.p_lineup_revision}, ${b.p_state_version}, '${b.p_badge_epoch}', '${b.p_evaluated_at}', '${JSON.stringify(b.p_revoke)}');`
const kept = () => asEntries().map((e) => e.id)
// (1) A lineup edit is in flight: a selection save made against the old lineup waits, then is refused.
let inFlight = saveBody(siA.id, [kept()[1], kept()[2]])
const editFirst = await atBadgeWriteBoundary(`set local role authenticated; select set_config('request.jwt.claims', '${memberClaims(uM.id)}', true), set_config('request.jwt.claim.sub', '${uM.id}', true);
  select public.set_show_lineup('${AS}', '${JSON.stringify([...sent(), { name: 'Added While Choosing', position: 'Local' }])}', ${asRevision()});`,
  () => serverRpc('save_attendance_selection', inFlight))
// (2) A selection save is in flight: a lineup edit waits for it, then applies; removing the chosen entry removes it from the selection.
inFlight = saveBody(siA.id, [kept()[1]])
const dropped = kept()[1]
const saveHeld = await holdServer(sqlSave(inFlight), () => writeAs(uM.token, sent().filter((e) => e.entry_id !== dropped), inFlight.p_lineup_revision))
const afterDrop = chosen(siA.id)
// (3) Two saves of one member: the second waits and is told the selection moved.
inFlight = saveBody(siA.id, [kept()[0]])
const twoSaves = await holdServer(sqlSave(inFlight), () => serverRpc('save_attendance_selection', { ...inFlight, p_entry_ids: [kept()[2]] }))
// (4) A badge is awarded while a removal list is being applied: the save waits, then must work the list out again.
inFlight = saveBody(siA.id, [kept()[3]])
const awardHeld = await holdServer(`select public.award_badges('${siA.id}', '${inFlight.p_badge_epoch}', '[{"badge_key":"artist_fan","scope_year":2026}]');`,
  () => serverRpc('save_attendance_selection', inFlight))
// (5) A selection is saved while an evaluation is awarding: the awards computed from the old selection are not written.
inFlight = saveBody(siA.id, [kept()[3]])
const lateAward = await holdServer(sqlSave(inFlight), () => serverRpc('award_badges', { p_user: siA.id, p_badge_epoch: inFlight.p_badge_epoch, p_awards: [{ badge_key: 'diverse_taste_5' }] }))
rec('LR-73', 'concurrency between real database sessions: a lineup edit makes a selection save wait and be refused; a selection save makes a lineup edit wait; a second save of the same member waits and is refused; a new award makes a save recompute its removals; a new selection makes an evaluation write nothing',
  editFirst.result.status === 409 && message(editFirst.result) === 'lineup_changed' && editFirst.observed &&
  saveHeld.res.status === 200 && saveHeld.blocked && afterDrop.length === 0 &&
  twoSaves.res.status === 409 && message(twoSaves.res) === 'attendance_changed' && twoSaves.blocked &&
  awardHeld.res.status === 409 && message(awardHeld.res) === 'badges_changed' && awardHeld.blocked &&
  lateAward.res.status === 200 && lateAward.res.json === false && lateAward.blocked && Number(psql(`select count(*) from public.user_badges where badge_key = 'diverse_taste_5'`)) === 0,
  `edit first ${editFirst.result.status}, save first ${saveHeld.res.status} (left ${afterDrop.length}), two saves ${twoSaves.res.status}, award first ${awardHeld.res.status} ${message(awardHeld.res)}, late award ${lateAward.res.json}`)
const oldAward = await rest('/user_badges', { method: 'POST', key: SEC, body: { user_id: siA.id, badge_key: 'diverse_taste_5' } })
rec('LR-74', 'the retired badge writer is refused through the real Data API after a customized selection',
  oldAward.status === 403 && oldAward.json?.code === '42501' && Number(psql("select count(*) from public.user_badges where badge_key = 'diverse_taste_5'")) === 0,
  `old insert ${oldAward.status}`)

// MAINT-12 (MIG-040, R-13): unlock notifications are claimed once per member across real sessions, and a claim never moves its
// watermark past an award still being written.
const v1Meta = (on) => JSON.stringify({ v: 1, achievedOn: on, evidence: {}, rule: 1, origin: 'badges' })
psql(`delete from public.user_badges where user_id = '${siA.id}' and badge_key in ('new_years_eve', 'doubleheader');
  insert into public.member_preferences (user_id, badges_acknowledged_through) values ('${siA.id}', now())
    on conflict (user_id) do update set badges_acknowledged_through = now();`)
const awardInFlight = await atBadgeWriteBoundary(`set local role service_role; select public.award_badges('${siA.id}', '${badgeEpoch()}', '[{"badge_key":"new_years_eve","scope_year":2026,"metadata":${v1Meta('2026-12-31')}}]');`,
  () => rpc('claim_badge_notifications', {}, siA.token))
const afterFlight = await rpc('claim_badge_notifications', {}, siA.token)
psql(`insert into public.user_badges (user_id, badge_key, scope_year, metadata) values ('${siA.id}', 'doubleheader', 2025, '${v1Meta('2025-06-01')}')`)
const claimHeld = await atBadgeWriteBoundary(`set local role authenticated; select set_config('request.jwt.claims', '${memberClaims(siA.id)}', true), set_config('request.jwt.claim.sub', '${siA.id}', true); select public.claim_badge_notifications();`,
  () => rpc('claim_badge_notifications', {}, siA.token))
const claimMark = psql(`select badges_acknowledged_through = (select unlocked_at from public.user_badges where user_id = '${siA.id}' and badge_key = 'doubleheader')
  from public.member_preferences where user_id = '${siA.id}'`)
const anonNotify = await rpc('claim_badge_notifications', {})
const serverNotify = await serverRpc('claim_badge_notifications', {})
rec('LR-82', 'unlock notification claims between real sessions (MIG-040): a claim waits for an award being written and then delivers it; it is delivered once; a second session claiming at the same moment waits and receives nothing already delivered; anonymous and secret-key callers cannot claim',
  awardInFlight.observed && awardInFlight.result.status === 200 && awardInFlight.result.json?.items?.map((i) => i.badge_key).join() === 'new_years_eve' &&
  afterFlight.status === 200 && afterFlight.json?.items?.length === 0 &&
  claimHeld.observed && claimHeld.result.status === 200 && claimHeld.result.json?.items?.length === 0 && claimMark === 't' &&
  anonNotify.status >= 400 && serverNotify.status >= 400,
  `in flight ${awardInFlight.observed} ${awardInFlight.result.status} ${JSON.stringify(awardInFlight.result.json)?.slice(0, 160)}, after ${afterFlight.json?.items?.length}, held ${claimHeld.observed} ${claimHeld.result.json?.items?.length} mark ${claimMark}, anon ${anonNotify.status}, server ${serverNotify.status}`)
psql(`delete from public.user_badges where user_id = '${siA.id}' and badge_key in ('new_years_eve', 'doubleheader')`)

// MAINT-16 (MIG-044): the one-time introduction is claimed by exactly one of many simultaneous real sessions (two
// sign-ins of one member, as two devices), whether the preference row exists already or is created by the claim.
const siA2 = await signIn(emA, passA)
const introBurst = (tokens) => Promise.all(Array.from({ length: 8 }, (_, i) => rpc('claim_introduction', {}, tokens[i % tokens.length])))
const introWins = (burst) => burst.filter((r) => r.status === 200 && r.json === true).length
const introAnswered = (burst) => burst.every((r) => r.status === 200 && typeof r.json === 'boolean')
const rowBeforeA = psql(`select count(*) from public.member_preferences where user_id = '${siA.id}'`)
const rowBeforeM = psql(`select count(*) from public.member_preferences where user_id = '${uM.id}'`)
const burstA = await introBurst([siA.token, siA2.token])
const burstM = await introBurst([uM.token])
const introAgain = await rpc('claim_introduction', {}, siA2.token)
const introOther = await rest(`/member_preferences?select=introduction_claimed_at&user_id=eq.${siA.id}`, { token: uM.token })
const introClear = await rest(`/member_preferences?user_id=eq.${siA.id}`, { method: 'PATCH', body: { introduction_claimed_at: null }, token: siA.token })
const introAnon = await rpc('claim_introduction', {})
const introServer = await serverRpc('claim_introduction', {})
const introKept = psql(`select count(*) from public.member_preferences where user_id in ('${siA.id}', '${uM.id}') and introduction_claimed_at is not null`)
rec('LR-83', 'one-time introduction between real sessions (MIG-044): of eight simultaneous claims across two sign-ins exactly one succeeds, with and without an existing preference row; a later claim is refused; another member reads nothing; the owner cannot clear it; anonymous and secret-key callers cannot claim',
  introAnswered(burstA) && introWins(burstA) === 1 && introAnswered(burstM) && introWins(burstM) === 1 && introAgain.status === 200 && introAgain.json === false &&
  introOther.status === 200 && introOther.json?.length === 0 && introClear.status >= 400 && introAnon.status >= 400 && introServer.status >= 400 && introKept === '2',
  `rows before ${rowBeforeA}/${rowBeforeM}, wins ${introWins(burstA)}/${introWins(burstM)}, again ${introAgain.json}, other ${introOther.json?.length}, clear ${introClear.status}, anon ${introAnon.status}, server ${introServer.status}, kept ${introKept}`)

// MAINT-17 (MIG-045): bulk import through the real Data API. Two operations of the same approved batch run at the same
// moment from two sign-ins of one administrator: exactly one creates the show, the other waits on the import lock and
// returns the first result. Members, anonymous and secret-key callers are refused; nothing is left behind.
psql(`insert into public.app_admins (user_id) values ('${siA.id}')`)
const IMPORT_DIGEST = 'f'.repeat(64)
const importBatch = {
  venues: [{ key: 'v', create: { name: 'Import Fixture Hall', city: 'Boston', address: null } }],
  artists: [{ key: 'a', create: { name: 'Import Fixture Band', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null } }],
  groups: [],
  shows: [{ import_id: 's1', date: '2027-03-03', venue: 'v', group: null, poster: null, separate: [],
    show: { title: 'Import Fixture Night', date_time: '2027-03-04T00:00:00.000Z', time_local: '19:00', venue: 'Import Fixture Hall', city: 'Boston', ticket_url: null, ticket_provider: null, notes: null },
    lineup: [{ artist: 'a', name: 'Import Fixture Band', position: 'Headliner' }] }],
}
const importOps = [crypto.randomUUID(), crypto.randomUUID()]
const importBegin = await Promise.all(importOps.map((id, i) => rpc('begin_show_import', { p_id: id, p_digest: IMPORT_DIGEST, p_show_count: 1, p_posters: [] }, [siA.token, siA2.token][i])))
const importRuns = await Promise.all(importOps.map((id, i) => rpc('run_show_import', { p_id: id, p_digest: IMPORT_DIGEST, p_batch: importBatch }, [siA.token, siA2.token][i])))
const importShows = rows("select id from public.shows where title = 'Import Fixture Night'")
const importMember = await rpc('run_show_import', { p_id: crypto.randomUUID(), p_digest: IMPORT_DIGEST, p_batch: importBatch }, uM.token)
const importMemberBegin = await rpc('begin_show_import', { p_id: crypto.randomUUID(), p_digest: IMPORT_DIGEST, p_show_count: 1, p_posters: [] }, uM.token)
const importAnon = await rpc('run_show_import', { p_id: crypto.randomUUID(), p_digest: IMPORT_DIGEST, p_batch: importBatch })
const importServer = await serverRpc('begin_show_import', { p_id: crypto.randomUUID(), p_digest: IMPORT_DIGEST, p_show_count: 1, p_posters: [] })
const importTable = await rest('/show_imports?select=*', { token: siA.token })
const importAudit = psql(`select count(*) from private.audit_changes where entity_type = 'show_import'`)
const importRsvps = psql(`select count(*) from public.rsvps r join public.shows s on s.id = r.show_id where s.title = 'Import Fixture Night'`)
rec('LR-84', 'bulk import between real sessions (MIG-045): two simultaneous runs of the same approved batch create the show once and both report the same result; members, anonymous and secret-key callers are refused; the operation table is unreachable; one audit summary, no RSVP',
  importBegin.every((r) => r.status === 200 && r.json?.status === 'pending') && importRuns.every((r) => r.status === 200 && r.json?.status === 'completed') &&
  importShows.length === 1 && importRuns.every((r) => r.json?.shows?.[0]?.id === importShows[0].id) &&
  importRuns.filter((r) => r.json?.replayed === true).length === 1 &&
  importMember.status === 403 && importMemberBegin.status === 403 && importAnon.status === 401 && importServer.status >= 400 &&
  importTable.status >= 400 && importAudit === '1' && importRsvps === '0',
  `begin ${importBegin.map((r) => r.status).join('/')}, runs ${importRuns.map((r) => `${r.status} ${r.json?.replayed ?? ''}`).join('/')}, shows ${importShows.length}, member ${importMember.status}/${importMemberBegin.status}, anon ${importAnon.status}, server ${importServer.status}, table ${importTable.status}, audit ${importAudit}, rsvps ${importRsvps}`)
psql(`delete from public.shows where title = 'Import Fixture Night'; delete from public.artists where artist_name = 'Import Fixture Band';
  delete from public.venues where name = 'Import Fixture Hall'; delete from private.show_imports; delete from public.app_admins where user_id = '${siA.id}';`)

// MAINT-17B (MIG-046): mixed import through the real Data API. Two operations carrying the same approved plan run at the same
// moment: exactly one appends the artists and fills the ticket link, the other returns the first result. A stale Edit Show
// save is refused with 409 in both orders, a member, anonymous and secret-key callers are refused, and nothing is left behind.
psql(`insert into public.app_admins (user_id) values ('${siA.id}')`)
const mixedAuditBefore = Number(psql(`select count(*) from private.audit_changes where entity_type = 'show_import'`))
const mixedShow = await rpc('save_show', { p_show_id: null, p_show: { title: 'Mixed Fixture Night', date_time: '2027-06-05T23:00:00Z', time_local: '19:00', venue: 'Mixed Fixture Hall', city: 'Boston' },
  p_lineup: [{ name: 'Mixed Fixture Headliner', position: 'Headliner' }] }, siA.token)
const mixedRow = mixedShow.json
const mixedPlan = {
  venues: [], groups: [], shows: [],
  artists: [{ key: 'n', create: { name: 'Mixed Fixture Newcomer', disambiguation: null, spotify_id: null, spotify_url: null, image_url: null } }],
  updates: [{ import_id: 'u1', id: mixedRow.id, date: '2027-06-05', revision: mixedRow.lineup_revision,
    match: { title: mixedRow.title, time_local: mixedRow.time_local, venue: mixedRow.venue, city: mixedRow.city, venue_id: mixedRow.venue_id, date_time: mixedRow.date_time, series_id: mixedRow.series_id },
    expected: { ticket_url: null, ticket_provider: null }, patch: { ticket_url: 'https://www.ticketmaster.com/event/mixed', ticket_provider: 'ticketmaster' }, poster: null,
    lineup: [{ artist: null, name: 'Mixed Fixture Opener', position: 'Support' }, { artist: 'n', name: 'Mixed Fixture Newcomer', position: 'Local' }] }],
}
const mixedOps = [crypto.randomUUID(), crypto.randomUUID()]
const mixedBegin = await Promise.all(mixedOps.map((id, i) => rpc('begin_mixed_show_import', { p_id: id, p_batch: mixedPlan, p_posters: [] }, [siA.token, siA2.token][i])))
const mixedRuns = await Promise.all(mixedOps.map((id, i) => rpc('run_show_import', { p_id: id, p_digest: null, p_batch: null }, [siA.token, siA2.token][i])))
const mixedAfter = rows(`select ticket_url, ticket_provider, lineup_revision, (select count(*) from public.show_lineup l where l.show_id = s.id) entries from public.shows s where id = '${mixedRow.id}'`)[0]
const mixedMember = await rpc('begin_mixed_show_import', { p_id: crypto.randomUUID(), p_batch: mixedPlan, p_posters: [] }, uM.token)
const mixedAnon = await rpc('begin_mixed_show_import', { p_id: crypto.randomUUID(), p_batch: mixedPlan, p_posters: [] })
const mixedServer = await serverRpc('begin_mixed_show_import', { p_id: crypto.randomUUID(), p_batch: mixedPlan, p_posters: [] })
const mixedMemberRun = await rpc('run_show_import', { p_id: mixedOps[0], p_digest: null, p_batch: null }, uM.token)
const mixedAppend = await rpc('append_show_import_lineup', { p_id: mixedRow.id, p_lineup: [], p_revision: 0 }, siA.token)
const mixedAudit = Number(psql(`select count(*) from private.audit_changes where entity_type = 'show_import'`)) - mixedAuditBefore
const staleEdit = await rpc('save_show_checked', { p_show_id: mixedRow.id, p_show: { ticket_url: 'https://www.example.org/typed' }, p_lineup: null, p_lineup_revision: null, p_expected: { ticket_url: null, ticket_provider: null } }, uM.token)
const harmlessEdit = await rpc('save_show_checked', { p_show_id: mixedRow.id, p_show: { notes: 'Edited without touching tickets' }, p_lineup: null, p_lineup_revision: null, p_expected: {} }, uM.token)
const currentEdit = await rpc('save_show_checked', { p_show_id: mixedRow.id, p_show: { ticket_url: 'https://www.example.org/final' }, p_lineup: null, p_lineup_revision: null,
  p_expected: { ticket_url: 'https://www.ticketmaster.com/event/mixed', ticket_provider: 'ticketmaster' } }, uM.token)
const mixedLate = await rpc('begin_mixed_show_import', { p_id: crypto.randomUUID(), p_batch: { ...mixedPlan, artists: [], updates: [{ ...mixedPlan.updates[0], import_id: 'u2', lineup: [],
  patch: { ticket_url: 'https://www.example.org/from-package' }, expected: { ticket_url: null, ticket_provider: null } }] }, p_posters: [] }, siA.token)
const mixedLateRun = await rpc('run_show_import', { p_id: mixedLate.json?.id, p_digest: null, p_batch: null }, siA.token)
const mixedTable = await rest('/show_imports?select=approved_plan', { token: siA.token })
rec('LR-85', 'mixed import and checked Edit Show saves between real sessions (MIG-046): two simultaneous runs of one approved plan append the two artists and fill the ticket link exactly once under one revision step; members, anonymous and secret-key callers are refused, so is the private append writer; a stale Edit Show is refused with 409 and a harmless or current one saves; an import reviewed before a later edit is refused; one audit summary; the plan table is unreachable',
  mixedBegin.every((r) => r.status === 200 && r.json?.status === 'pending') && mixedRuns.every((r) => r.status === 200 && r.json?.status === 'completed') &&
  mixedRuns.filter((r) => r.json?.replayed === true).length === 1 && mixedRuns.every((r) => r.json?.counts?.updated === 1) &&
  mixedAfter?.ticket_provider === 'ticketmaster' && Number(mixedAfter?.entries) === 3 && Number(mixedAfter?.lineup_revision) === Number(mixedRow.lineup_revision) + 1 &&
  mixedMember.status === 403 && mixedAnon.status === 401 && mixedServer.status >= 400 && mixedMemberRun.status === 403 && mixedAppend.status >= 400 &&
  mixedAudit === 1 && staleEdit.status === 409 && harmlessEdit.status === 200 && currentEdit.status === 200 &&
  mixedLate.status === 200 && mixedLateRun.status === 409 && mixedTable.status >= 400,
  `begin ${mixedBegin.map((r) => r.status).join('/')}, runs ${mixedRuns.map((r) => `${r.status} ${r.json?.replayed ?? ''}`).join('/')}, after ${JSON.stringify(mixedAfter)}, member ${mixedMember.status}/${mixedMemberRun.status}, anon ${mixedAnon.status}, server ${mixedServer.status}, append ${mixedAppend.status}, audit ${mixedAudit}, stale ${staleEdit.status}, harmless ${harmlessEdit.status}, current ${currentEdit.status}, late ${mixedLate.status}/${mixedLateRun.status}, table ${mixedTable.status}`)
psql(`delete from public.shows where title = 'Mixed Fixture Night'; delete from public.artists where artist_name = 'Mixed Fixture Newcomer';
  delete from private.show_imports; delete from public.app_admins where user_id = '${siA.id}';`)

// Hold the exact transaction until PostgreSQL confirms the competing Data API session is blocked.
async function atBadgeWriteBoundary(change, competing, finish = 'commit') {
  const child = spawn('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'])
  let output = ''
  let error = ''
  const stopped = new Promise((resolve) => child.on('close', resolve))
  child.stderr.on('data', (chunk) => { error += chunk })
  const pid = new Promise((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      output += chunk
      const match = /ready:(\d+)/.exec(output)
      if (match) resolve(Number(match[1]))
    })
    child.once('error', reject)
    stopped.then((code) => reject(new Error(`Badge transaction exited prematurely (${code})`)))
  })
  child.stdin.write(`begin; ${change} select 'ready:' || pg_backend_pid();\n`)
  let pending
  let observed = false
  try {
    const holder = await pid
    pending = competing()
    for (let i = 0; i < 50; i++) {
      const waiters = psql(`select count(*) from pg_stat_activity a where ${holder} = any(pg_blocking_pids(a.pid))`)
      if (Number(waiters) > 0) { observed = true; break }
      await pause(50)
    }
  } finally {
    child.stdin.end(`${finish};\n`)
    if (await stopped !== 0) throw new Error('Badge transaction fixture failed: ' + error.slice(0, 220))
  }
  return { observed, result: await pending }
}

const supportingShow = 'd3400000-0000-4000-8000-000000000001'
const raceArtist = 'd3400000-0000-4000-8000-000000000002'
psql(`insert into public.shows(id, title, date_time, time_local, venue, city) values
      ('${supportingShow}', 'Other Support Fixture', now() - interval '4 days', '20:00', 'Hall', 'City');
    insert into public.rsvps(show_id, user_id, status) values ('${supportingShow}', '${siA.id}', 'not_going');
    insert into public.artists(id, artist_name, spotify_id, is_active) values
      ('${raceArtist}', 'Synthetic Badge Artist', '${'A'.repeat(22)}', false);
    insert into public.user_badges(user_id, badge_key, unlocked_at, metadata) values
      ('${siA.id}', 'diverse_taste_5', '2024-02-01T00:00Z', '{"preserve":true}');`)
const earnedFixture = () => rows(`select * from public.user_badges where user_id = '${siA.id}' order by badge_key`)
const originalAwards = JSON.stringify(earnedFixture())
const originalSelection = chosen(siA.id).join()
const proposedSave = () => saveBody(siA.id, [kept()[4]], { p_revoke: [{ badge_key: 'diverse_taste_5', scope_year: null }] })
const writeRsvp = `update public.rsvps set status = 'going' where show_id = '${supportingShow}';`
const writeSpotify = `update public.artists set spotify_id = '${'B'.repeat(22)}' where id = '${raceArtist}';`
const retryable = saveBody(siA.id, [kept()[5]])
const rollbackWrite = await atBadgeWriteBoundary(writeSpotify, () => serverRpc('save_attendance_selection', retryable), 'rollback')
const afterRollback = chosen(siA.id).join()
const inputRaces = []
for (const write of [writeRsvp, writeSpotify, `update public.shows set date_time = now() where id = '${supportingShow}';`,
  `insert into public.show_lineup(show_id, slot, billed_name, billing) values ('${supportingShow}', 0, 'Other Act', 'Headliner');`]) {
  const proposed = proposedSave()
  inputRaces.push(await atBadgeWriteBoundary(write, () => serverRpc('save_attendance_selection', proposed)))
}
const preserved = JSON.stringify(earnedFixture()) === originalAwards && chosen(siA.id).join() === afterRollback
const reverseSave = saveBody(siA.id, [kept()[6]])
const reversed = await atBadgeWriteBoundary(sqlSave(reverseSave), () => serverRpc('award_badges', {
  p_user: siA.id, p_badge_epoch: reverseSave.p_badge_epoch, p_awards: [{ badge_key: 'artist_devotee' }],
}))
rec('LR-75', 'full-history writes are observed blocking the save; committed inputs invalidate it, a rolled-back input allows it, and selection first invalidates an award',
  rollbackWrite.observed && rollbackWrite.result.status === 200 && afterRollback !== originalSelection && preserved &&
  inputRaces.every(({ observed, result }) => observed && result.status === 409 && message(result) === 'badges_changed') &&
  reversed.observed && reversed.result.json === false && JSON.stringify(earnedFixture()) === originalAwards,
  `rollback ${rollbackWrite.result.status}, committed ${inputRaces.map(({ result }) => result.status)}, reverse ${reversed.result.json}`)
const canonicalEntry = kept()[6]
const linkArtist = await writeAs(uM.token, [
  ...sent().map((entry) => entry.entry_id === canonicalEntry ? { ...entry, artist_id: raceArtist, same_act: true } : entry),
  { name: 'Extra Review Fixture', position: 'Local' },
], asRevision())
const seriesFixture = 'd3400000-0000-4000-8000-000000000003'
psql(`insert into public.show_series(id, name) values ('${seriesFixture}', 'Synthetic Series');
  update public.shows set series_id = '${seriesFixture}' where id = '${AS}';
  insert into public.legacy_identities(legacy_name, user_id, claimed_at) values ('Claim Fixture Alias', '${uM.id}', now());
  insert into public.rsvps(show_id, name, status) values ('${AS}', 'Claim Fixture Alias', 'going');
  insert into public.show_ticket_private(show_id, user_id, question_state, access_method) values
    ('${AS}', '${siA.id}', 'answered', 'physical'), ('${AS}', '${uM.id}', 'answered', 'guest_list');`)
const { createClient } = await import('@supabase/supabase-js')
const { registerHooks } = await import('node:module')
await import('../helpers/app/load-app-typescript.mjs')
const { stubResolution } = await import('../helpers/app/tsx-loader.mjs')
const localHook = registerHooks({ resolve(specifier, context, next) {
  return stubResolution({
    'server-only': '',
    '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.localArtistSession',
  }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
} })
try {
  globalThis.localArtistSession = { user: { id: siA.id }, supabase: createClient(API, PUB, {
    auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: 'Bearer ' + siA.token } },
  }) }
  const { GET } = await import('../../app/api/artists/[id]/route.ts')
  const response = await GET(new Request(API), { params: Promise.resolve({ id: raceArtist }) })
  const body = await response.json()
  const showCard = body.shows?.[0]
  const other = await rpc('attendance_review_shows', { p_show_ids: [AS] }, uM.token)
  const confirmed = await rpc('confirm_attendance_selection', { p_show_id: AS, p_lineup_revision: asRevision() }, siA.token)
  const reviewed = await rpc('attendance_review_shows', { p_show_ids: [AS] }, siA.token)
  const notTheirs = await rpc('confirm_attendance_selection', { p_show_id: AS, p_lineup_revision: asRevision() - 1 }, siA.token)
  rec('LR-76B', 'a member confirms the lineup they looked at, and an added artist is no longer new (MIG-140)',
    confirmed.json === true && reviewed.status === 200 && reviewed.json.length === 0 && notTheirs.json === false,
    `confirm ${confirmed.status} ${confirmed.json}, review rows ${reviewed.json?.length}, older lineup ${notTheirs.json}`)
  rec('LR-76', 'artist detail uses real PostgREST relations and a real Auth session, shares claimed RSVP counts, and keeps ticket and review data owner-only',
    linkArtist.status === 200 && response.status === 200 && response.headers.get('cache-control') === 'private, no-store' &&
    body.stats?.personal.attended === 1 && body.stats?.community.attendances === 2 && showCard?.rsvps.going.length === 2 &&
    showCard.series?.id === seriesFixture && showCard.myTicket.accessMethod === 'physical' && showCard.artistsSeenReview === true &&
    !JSON.stringify(body).includes('guest_list') && other.status === 200 && other.json.length === 0,
    `lineup ${linkArtist.status}, artist ${response.status}, other member review rows ${other.json?.length}`)
} finally {
  delete globalThis.localArtistSession
  localHook.deregister()
}
psql(`delete from public.legacy_identities where legacy_name = 'Claim Fixture Alias'; delete from public.show_series where id = '${seriesFixture}';`)
psql(`delete from public.shows where id = '${AS}';`)
psql(`delete from public.shows where id = '${supportingShow}'; delete from public.artists where id = '${raceArtist}';`)

psql('delete from public.user_badges; delete from public.member_attendance_state')

// MAINT-11 (MIG-039): the audit log through the real gateway, request roles, headers and commit.
const auditMark = () => Number(psql('select coalesce(max(id), 0) from private.audit_events'))
const auditSince = (m) => rows(`select e.actor_kind, e.actor_id, e.actor_name, e.actor_is_admin,
    (select json_agg(json_build_object('type', c.entity_type, 'op', c.operation, 'changes', c.changes, 'replaced', c.replaced) order by c.id)
       from private.audit_changes c where c.event_id = e.id) changes
  from private.audit_events e where e.id > ${m} order by e.id`)
const adminId = adm.signIn.id
let auditAt = auditMark()
const auditVenue = await rest('/venues', { method: 'POST', body: { name: 'Audit Fixture Hall', city: 'Boston' }, token: uM.token, headers: { ...prefer, 'x-audit-actor': adminId } })
const auditArtist = await rest('/artists', { method: 'POST', body: { artist_name: 'Audit Fixture Act', is_active: false }, token: uM.token, headers: prefer }) // no Spotify id: a member cannot write one (WP-02, MIG-053)
const auditShow = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Audit Fixture Show', now() + interval '60 days', 'V', '20:00') returning id`).split('\n')[0]
const setup = auditSince(auditAt)
auditAt = auditMark()
const direct = await rest(`/shows?id=eq.${auditShow}`, { method: 'PATCH', body: { notes: 'AUDIT-PRIVATE-NOTE', ticket_url: 'https://tickets.example/order/AUDIT-SECRET?token=AUDIT-SECRET' }, token: uM.token, headers: { ...prefer, 'x-audit-actor': adminId } })
const directEvents = auditSince(auditAt)
rec('LR-78', 'audit: direct Data API writes are recorded for the signed-in member even when the request names another actor; note text and link secrets are not stored; operator SQL is the database operator',
  auditVenue.status === 201 && auditArtist.status === 201 && direct.status === 200 &&
  setup.map((e) => `${e.actor_kind}:${e.actor_id === uM.id}`).join() === 'member:true,member:true,operator:false' &&
  directEvents.length === 1 && directEvents[0].actor_id === uM.id && directEvents[0].actor_is_admin === false &&
  directEvents[0].changes[0].changes.ticket_url.to === 'https://tickets.example/\u2026' &&
  Number(psql("select count(*) from private.audit_changes where changes::text like '%AUDIT-%'")) === 0,
  `venue ${auditVenue.status}, patch ${direct.status}, actors ${setup.map((e) => e.actor_kind).join()}/${directEvents.map((e) => e.actor_kind).join()}`)

// WP-02 (MIG-053, B-91): over the real Data API a member cannot write, change or clear a Spotify identity on an artist, nor create one with it;
// an administrator can. The member's own session and the administrator's own session, through the gateway, as in production.
const guardId = auditArtist.json?.[0]?.id
const guardSpotify = 'AuditFixture0000000000'
const memberSet = await rest(`/artists?id=eq.${guardId}`, { method: 'PATCH', body: { spotify_id: guardSpotify }, token: uM.token, headers: prefer })
const memberCreate = await rest('/artists', { method: 'POST', body: { artist_name: 'Guard Fixture Act', spotify_id: 'GuardFixture0000000000', is_active: false }, token: uM.token, headers: prefer })
const memberLink = await rest(`/artists?id=eq.${guardId}`, { method: 'PATCH', body: { spotify_url: `https://open.spotify.com/artist/${guardSpotify}` }, token: uM.token, headers: prefer })
const memberOther = await rest(`/artists?id=eq.${guardId}`, { method: 'PATCH', body: { disambiguation: 'Guard Fixture' }, token: uM.token, headers: prefer })
const memberRpc = await rpc('link_artist_spotify', { p_artist_id: guardId, p_spotify_id: guardSpotify, p_expected_spotify_id: null, p_expected_image_url: null, p_image_url: null, p_candidates: null }, uM.token)
const adminLink = await rpc('link_artist_spotify', { p_artist_id: guardId, p_spotify_id: guardSpotify, p_expected_spotify_id: null, p_expected_image_url: null, p_image_url: null, p_candidates: null }, T)
const guardState = one(`select spotify_id, spotify_url from public.artists where id = '${guardId}'`)
rec('LR-78b', 'WP-02 guard over the real Data API: a member cannot set a Spotify id or link, nor create an artist that carries one, nor call the link function; a member can still edit the note; an administrator links through the function',
  memberSet.status === 403 && /Only administrators can link/.test(message(memberSet)) && memberCreate.status === 403 && memberLink.status === 403 &&
  memberOther.status === 200 && memberRpc.status === 403 && adminLink.status === 200 && adminLink.json?.status === 'linked' &&
  guardState.spotify_id === guardSpotify && guardState.spotify_url === `https://open.spotify.com/artist/${guardSpotify}` &&
  Number(psql("select count(*) from public.artists where artist_name = 'Guard Fixture Act'")) === 0,
  `set ${memberSet.status}, create ${memberCreate.status}, url ${memberLink.status}, note ${memberOther.status}, member rpc ${memberRpc.status}, admin rpc ${adminLink.status} ${adminLink.json?.status ?? ''}`)

// The application's own secret-key client and tracking route name the verified member.
auditAt = auditMark()
const auditHook = registerHooks({ resolve(specifier, context, next) {
  return stubResolution({
    'server-only': '',
    '@/lib/supabase/server': 'export const getAuthenticatedUser = async () => globalThis.localAuditSession',
    // Not the membership probe (LR-124 covers that): the stand-in keeps the real helper out of the module cache, where it would stay bound to this stub for the later sections.
    '@/lib/active-member.server': 'export const getActiveMember = async () => globalThis.localAuditSession',
    // isDemoMode: the local stack is never Demo Mode (TD-01b), as the real guard reports for these variables.
    './project-guard': `export const getSupabaseServerEnv = () => ({ url: ${JSON.stringify(API)}, secretKey: globalThis.localAuditKey }); export const isDemoMode = () => false`,
  }, specifier) ?? next(specifier === 'next/server' ? 'next/server.js' : specifier, context)
} })
let tracked, anonymousServer
try {
  globalThis.localAuditSession = { user: { id: uM.id } }
  globalThis.localAuditKey = SEC
  psql(`update public.artists set is_active = true where id = '${auditArtist.json[0].id}'`) // linked above by the administrator's function
  auditAt = auditMark()
  const { DELETE } = await import('../../app/api/artists/[id]/tracking/route.ts')
  tracked = await DELETE(new Request(API, { method: 'DELETE' }), { params: Promise.resolve({ id: auditArtist.json[0].id }) })
  const { createSupabaseAdminClient } = await import('../../lib/supabase/admin.ts')
  anonymousServer = await createSupabaseAdminClient().from('artists').update({ is_active: true }).eq('id', auditArtist.json[0].id)
} finally {
  delete globalThis.localAuditSession
  delete globalThis.localAuditKey
  auditHook.deregister()
}
const serverEvents = auditSince(auditAt)
rec('LR-79', 'audit: a secret-key write from the application names the verified member through the gateway; without a named member it is System',
  tracked.status === 200 && !anonymousServer.error && serverEvents.length === 2 && serverEvents[0].actor_kind === 'member' && serverEvents[0].actor_id === uM.id &&
  serverEvents[1].actor_kind === 'system' && serverEvents[1].actor_id === null,
  `route ${tracked.status}, actors ${serverEvents.map((e) => e.actor_kind).join()}`)

// Lineups and deletion across a real commit.
const auditLineup = (list, revision) => rpc('set_show_lineup', { p_show_id: auditShow, p_lineup: list, p_expected_revision: revision }, uM.token)
const auditRevision = () => Number(psql(`select lineup_revision from public.shows where id = '${auditShow}'`))
const auditEntries = () => rows(`select id, billed_name from public.show_lineup where show_id = '${auditShow}' order by slot`)
await auditLineup([{ name: 'First Act', position: 'Headliner' }], null)
const wasEntry = auditEntries()[0].id
auditAt = auditMark()
const same = await auditLineup([{ entry_id: wasEntry, name: 'First Act', position: 'Headliner' }], auditRevision())
const noopEvents = auditSince(auditAt)
const swapAct = await auditLineup([{ entry_id: wasEntry, name: 'Second Act', position: 'Headliner' }], auditRevision())
const swapEvents = auditSince(auditAt)
const nowEntry = auditEntries()[0].id
auditAt = auditMark()
// A direct delete is refused for every API role (shows leave through the recycling bin); the administrator's recycle keeps the show and lineup.
const removed = await rest(`/shows?id=eq.${auditShow}`, { method: 'DELETE', token: T, headers: prefer })
const refusedEvents = auditSince(auditAt)
const recycledCall = await rpc('recycle_shows', { p_ids: [auditShow], p_note: null }, T)
const removedEvents = auditSince(auditAt)
const keptLineup = auditEntries().length
const keptShow = psql(`select count(*) from public.shows where id = '${auditShow}' and recycled_at is not null`) === '1'
rec('LR-80', 'audit: an unchanged lineup leaves nothing, a replacement is tied to the real entries, and an administrator delete keeps the show and lineup',
  same.status === 200 && noopEvents.length === 0 && swapAct.status === 200 && swapEvents.length === 1 && nowEntry !== wasEntry &&
  swapEvents[0].changes[0].replaced?.length === 1 && swapEvents[0].changes[0].replaced[0].from === wasEntry && swapEvents[0].changes[0].replaced[0].to === nowEntry &&
  removed.status === 403 && refusedEvents.length === 0 && recycledCall.status === 200 && keptShow && keptLineup === 1 &&
  removedEvents.length === 1 && removedEvents[0].actor_is_admin === true && JSON.stringify(removedEvents[0].changes).includes('recycled'),
  `noop ${noopEvents.length}, replace ${swapEvents.length}, direct delete ${removed.status}, recycle ${recycledCall.status}, kept ${keptShow}/${keptLineup}, ${JSON.stringify(removedEvents[0]?.changes)}`)

const auditReadAdmin = await rpc('admin_audit_log', { p_filter: { record: 'show', search: 'Audit Fixture' } }, T)
const auditReadPeople = await rpc('admin_audit_actors', {}, T)
const auditReadMember = await rpc('admin_audit_log', {}, uM.token)
const auditReadAnon = await rpc('admin_audit_log', {})
const auditReadServer = await rest('/rpc/admin_audit_log', { method: 'POST', body: {}, key: SEC })
const auditReadTable = await rest('/audit_events', { token: T })
const auditReadSchema = await rest('/audit_events', { token: T, headers: { 'Accept-Profile': 'private' } })
const auditStartImport = await rest('/rpc/audit_begin_import', { method: 'POST', body: { p_label: 'x' }, token: T, headers: { 'Content-Profile': 'private' } })
rec('LR-81', 'audit: only an administrator reads the log; the tables and import mode are unreachable through the Data API',
  auditReadAdmin.status === 200 && auditReadAdmin.json.events.length > 0 && auditReadPeople.status === 200 && auditReadPeople.json.some((a) => a.id === uM.id) &&
  auditReadMember.status === 403 && auditReadAnon.status >= 400 && auditReadServer.status >= 400 && auditReadTable.status >= 400 && auditReadSchema.status >= 400 && auditStartImport.status >= 400,
  `admin ${auditReadAdmin.status}, member ${auditReadMember.status}, anon ${auditReadAnon.status}, secret ${auditReadServer.status}, table ${auditReadTable.status}/${auditReadSchema.status}, import ${auditStartImport.status}`)
psql(`delete from public.artists where id = '${auditArtist.json?.[0]?.id}'; delete from public.venues where id = '${auditVenue.json?.[0]?.id}';`)

// ---------------------------------------------------------------- Open
const toOpen = await setMode(T, 'open', settings0.json.revision)
rec('LR-21', 'an administrator switches to Open through the audited setter (revision and audit row)', toOpen.status === 200 && mode().mode === 'open' && rows('select * from private.registration_policy_audit').length === 1)

const emO = `open-${rand()}@example.test`
const openMember = await provision(emO)
rec('LR-22', 'Open: a direct signup with no invitation succeeds, the email still has to be verified, and a profile is created (not an administrator)',
  openMember.signup.status === 200 && Boolean(openMember.verified?.access_token) && openMember.signIn.status === 200 && userByEmail(emO).profiles === 1 && rows(`select 1 from public.app_admins where user_id = '${userByEmail(emO).id}'`).length === 0)
const openUnverified = `open-unv-${rand()}@example.test`, ps = password()
await signup(openUnverified, ps)
const unv = await signIn(openUnverified, ps)
rec('LR-23', 'Open: an unverified account still cannot sign in', unv.status >= 400, `${unv.status}`)
const anonOpen = await auth('/signup', { method: 'POST', body: {} })
rec('LR-24', 'Open: an anonymous sign-up is still refused', anonOpen.status >= 400, `${anonOpen.status}`)

// invitation preservation and legacy isolation in Open
const lgB = psql(`insert into public.legacy_identities (legacy_name) values ('Legacy Fixture Preserved') returning id`).split('\n')[0]
const emY = `preserved-${rand()}@example.test`, tokY = 'tok-' + rand(12)
const invY = addInvitation(emY, tokY)
psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${invY}', '${lgB}')`)
const openY = await provision(emY, { token: tokY })
const claimY = await rpc('claim_my_legacy_identities', {}, openY.signIn?.token)
const iY = invitation(emY)
rec('LR-25', 'Open: signing up through the link of an unused invitation does not consume it (preserved)', openY.signIn?.status === 200 && iY.used_at === null && iY.used_by === null, JSON.stringify(iY).slice(0, 80))
const holderY = one(`select user_id from public.legacy_identities where id = '${lgB}'`).user_id
const claimOther = await rpc('claim_my_legacy_identities', {}, openMember.signIn.token)
rec('LR-26', 'legacy isolation: in Open the history mapped to a preserved invitation goes to the account created through its link, and an unrelated Open member gets nothing',
  holderY === userByEmail(emY).id && claimY.json?.identities_owned === 1 && claimOther.json?.identities_owned === 0 && iY.used_at === null && iY.used_by === null,
  `holder is the invited address ${holderY === userByEmail(emY).id}; unrelated ${claimOther.json?.identities_owned}`)

// ---------------------------------------------------------------- Closed and existing-member recovery
const s1 = (await rpc('get_registration_settings', {}, T)).json
const toClosed = await setMode(T, 'closed', s1.revision)
rec('LR-30', 'an administrator switches to Closed', toClosed.status === 200 && mode().mode === 'closed')
const emC = `closed-${rand()}@example.test`, tokC = 'tok-' + rand(12)
addInvitation(emC, tokC)
const cnt = userCount()
const c1 = await signup(`closed-open-${rand()}@example.test`, password())
const c2 = await signup(emC, password(), tokC)
rec('LR-31', 'Closed: every signup is refused, including an address with a valid invitation and token, and nothing is created',
  c1.status >= 400 && c2.status >= 400 && /closed/i.test(message(c1)) && userCount() === cnt && invitation(emC).used_at === null, `${c1.status}/${c2.status}`)
const stillIn = await signIn(emA, passA)
rec('LR-32', 'Closed: an existing member can still sign in', stillIn.status === 200 && stillIn.id === uA.id)

await clearMail()
const rec1 = await auth('/recover', { method: 'POST', body: { email: emA } })
const recMail = await mailLink(emA)
rec('LR-33a', 'Closed: an existing member can request a recovery email and it arrives', rec1.status === 200 && Boolean(recMail?.link), `subject "${recMail?.subject}"`)
const recFollow = recMail?.link ? await follow(recMail.link) : null
const newPass = password()
const setPw = recFollow?.access_token ? await auth('/user', { method: 'PUT', body: { password: newPass }, token: recFollow.access_token }) : { status: 0 }
const afterRec = await signIn(emA, newPass)
rec('LR-33b', 'Closed: the recovery link signs them in, they set a new password, and they sign in with it as the same account (UUID unchanged)',
  Boolean(recFollow?.access_token) && setPw.status === 200 && afterRec.status === 200 && afterRec.id === uA.id, `redirect ${recFollow?.status}`)
const oldPw = await signIn(emA, passA)
rec('LR-33c', 'the old password no longer works', oldPw.status >= 400)
const cntU = userCount()
await clearMail()
const ghost = await auth('/recover', { method: 'POST', body: { email: `ghost-${rand()}@example.test` } })
await pause(1500)
const ghostMail = (await http(MAIL, '/api/v1/messages', { key: '' })).json?.messages?.length
rec('LR-34', 'Closed: a recovery request for an unknown address creates no account, sends no mail and does not reveal that it is unknown', ghost.status === 200 && userCount() === cntU && ghostMail === 0, `${ghost.status}, mails ${ghostMail}`)

// ---------------------------------------------------------------- Invite only again: legacy claim after invitation
const s2 = (await rpc('get_registration_settings', {}, adm.signIn.token)).json
await setMode(adm.signIn.token, 'invite_only', s2.revision)
rec('LR-35', 'back to Invite only through the setter; the audit trail lists every change in order',
  mode().mode === 'invite_only' && JSON.stringify(rows('select revision, previous_mode, mode from private.registration_policy_audit order by revision').map((r) => `${r.revision}:${r.previous_mode}>${r.mode}`)) === JSON.stringify(['1:invite_only>open', '2:open>closed', '3:closed>invite_only']))

// ---------------------------------------------------------------- Email links are not sign-ins (Phase 9 parallel A, AUTH-D01 to AUTH-D05)
// The application's real routes, actions and proxy against this stack's real Auth server (tests/local-auth/recovery-lifecycle.mjs).
const { recoveryLifecycle } = await import('./recovery-lifecycle.mjs')
await recoveryLifecycle({ rec, psql, rows, one, auth, http, API, PUB, SEC, rand, pause, REPO, clearMail, mailLink, addInvitation, provision, password, signIn, userByEmail })

// ---------------------------------------------------------------- concurrency
// (a) two administrators race from the same revision
const emAdmin2 = `admin2-${rand()}@example.test`, tokAdmin2 = 'tok-' + rand(12)
addInvitation(emAdmin2, tokAdmin2)
const adm2 = await provision(emAdmin2, { token: tokAdmin2 })
psql(`insert into public.app_admins (user_id) values ('${userByEmail(emAdmin2).id}')`)
const rev = mode().revision
const [r1, r2] = await Promise.all([setMode(adm.signIn.token, 'open', rev), setMode(adm2.signIn.token, 'closed', rev)])
const winners = [r1, r2].filter((r) => r.status === 200), losers = [r1, r2].filter((r) => r.status >= 400)
rec('LR-40', 'concurrent policy changes from the same revision: exactly one wins, the other is told the settings changed, and the audit trail is contiguous',
  winners.length === 1 && losers.length === 1 && /changed/i.test(message(losers[0])) && mode().revision === rev + 1 &&
  JSON.stringify(rows('select revision from private.registration_policy_audit order by revision').map((r) => r.revision)) === JSON.stringify([1, 2, 3, 4]), `winner mode ${mode().mode}`)

// (b) in-flight signups while the mode flips Open <-> Closed
async function currentRevision() { return mode().revision }
let flipping = true
const modes = []
const flipper = (async () => {
  let next = mode().mode === 'open' ? 'closed' : 'open'
  while (flipping) {
    const r = await setMode(adm.signIn.token, next, await currentRevision())
    if (r.status === 200) { modes.push(next); next = next === 'open' ? 'closed' : 'open' }
    await pause(40)
  }
})()
const burst = Array.from({ length: 24 }, (_, i) => `flip-${i}-${rand(3)}@example.test`)
const flipResults = await Promise.all(burst.map(async (email, i) => { await pause((i % 8) * 25); return { email, res: await signup(email, password()) } }))
flipping = false
await flipper
const created = flipResults.filter((x) => x.res.status === 200), refused = flipResults.filter((x) => x.res.status >= 400)
const inconsistent = flipResults.filter(({ email, res }) => { const u = userByEmail(email); return res.status === 200 ? !(u && u.profiles === 1) : Boolean(u) })
const orphans = one('select count(*)::int c from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)').c
rec('LR-41', 'in-flight signups while the policy flips between Open and Closed: every request is a complete success or a clean refusal, no account without a profile',
  inconsistent.length === 0 && orphans === 0 && created.length + refused.length === 24 && refused.every((x) => /closed|unavailable/i.test(message(x.res))),
  `${created.length} created, ${refused.length} refused, ${modes.length} flips, orphans ${orphans}`)

// (c) invitation consumed versus revoked at the same time (Invite only)
const finalRev = mode()
if (finalRev.mode !== 'invite_only') await setMode(adm.signIn.token, 'invite_only', finalRev.revision)
const race = Array.from({ length: 24 }, (_, i) => ({ email: `race-${i}-${rand(3)}@example.test`, token: 'tok-' + rand(8) }))
race.forEach((r) => { r.id = addInvitation(r.email, r.token) })
// Revocations are fired asynchronously with a spread of offsets so some land before, some during, some after the signup.
const raced = await Promise.all(race.map(async (r, i) => {
  const [res] = await Promise.all([
    (async () => { await pause(i * 8); return signup(r.email, password(), r.token) })(),
    (async () => { await pause(0); await psqlAsync(`update public.invitations set revoked_at = now() where id = '${r.id}'`) })(),
  ])
  return { ...r, res }
}))
const bad2 = raced.filter((r) => { const u = userByEmail(r.email); const inv = invitation(r.email); return r.res.status === 200 ? !(u && u.profiles === 1 && inv.used_by === u.id && inv.used_at) : Boolean(u) || inv.used_by !== null })
rec('LR-42', 'in-flight invitation: signing up while the invitation is being revoked ends in one consistent state (account and consumed invitation, or no account and an unused one)',
  bad2.length === 0, `${raced.filter((r) => r.res.status === 200).length} accounts, ${raced.filter((r) => r.res.status >= 400).length} refused`)

// (c2) deterministic: a revocation transaction holds the invitation row while the signup is in flight
const held = Array.from({ length: 4 }, (_, i) => ({ email: `held-${i}-${rand(3)}@example.test`, token: 'tok-' + rand(8) }))
held.forEach((r) => { r.id = addInvitation(r.email, r.token) })
const heldOut = await Promise.all(held.map(async (r) => {
  const revoke = psqlAsync(`begin; select 1 from public.invitations where id = '${r.id}' for update; select pg_sleep(1.5); update public.invitations set revoked_at = now() where id = '${r.id}'; commit;`)
  await pause(500)
  const res = await signup(r.email, password(), r.token)
  await revoke
  return { ...r, res }
}))
const badHeld = heldOut.filter((r) => { const u = userByEmail(r.email); const inv = invitation(r.email); return r.res.status === 200 ? !(u && u.profiles === 1 && inv.used_by === u.id) : Boolean(u) || inv.used_by !== null })
rec('LR-42b', 'in-flight invitation, deterministic: the invitation row is locked by a revoking transaction while the signup runs; the outcome is one consistent state, no orphan',
  badHeld.length === 0, `${heldOut.filter((r) => r.res.status === 200).length} accounts, ${heldOut.filter((r) => r.res.status >= 400).length} refused (${message(heldOut[0].res).slice(0, 50)})`)

// B-122 (MIG-061): link regeneration and invitation email claims through the real gateway (service role, audited actor header)
// and real concurrent sessions. No email is sent: the claim and its result are database records only.
const invRpc = (fn, body) => rest('/rpc/' + fn, { method: 'POST', body, key: SEC, headers: { 'x-audit-actor': adminId } })
const issuedAt = (id) => one(`select token_issued_at from public.invitations where id = '${id}'`).token_issued_at
{
  // (a) A regeneration racing a signup with the previous link: one consistent state, never both.
  const regen = Array.from({ length: 12 }, (_, i) => ({ email: `regen-${i}-${rand(3)}@example.test`, token: 'tok-' + rand(8), next: 'tok-' + rand(8) }))
  regen.forEach((r) => { r.id = addInvitation(r.email, r.token) })
  const out = await Promise.all(regen.map(async (r, i) => {
    const [res, again] = await Promise.all([
      (async () => { await pause(i % 2 ? 0 : 400); return signup(r.email, password(), r.token) })(),
      (async () => { await pause(i % 2 ? i * 40 : 0); return invRpc('regenerate_invitation_link', { p_invitation: r.id, p_token_hash: sha(r.next), p_days: 7 }) })(),
    ])
    return { ...r, res, again }
  }))
  const badRegen = out.filter((r) => {
    const u = userByEmail(r.email)
    const row = one(`select token_hash, used_by from public.invitations where id = '${r.id}'`)
    if (r.res.status === 200) return !(u && u.profiles === 1 && row.used_by === u.id && r.again.json?.reason === 'used' && row.token_hash === sha(r.token))
    return Boolean(u) || row.used_by !== null || r.again.json?.ok !== true || row.token_hash !== sha(r.next)
  })
  rec('LR-B122a', 'regeneration racing a signup with the previous link: either the account exists and the regeneration reports "used" (hash unchanged), or the signup is refused and the new hash is stored',
    badRegen.length === 0 && out.every((r) => r.again.status === 200) && out.some((r) => r.res.status === 200) && out.some((r) => r.res.status >= 400), `${out.filter((r) => r.res.status === 200).length} signed up first, ${out.filter((r) => r.res.status >= 400).length} regenerated first`)

  // (b) The regenerated link registers through the real Auth service; the previous one is refused.
  const rr = { email: `regen-ok-${rand(3)}@example.test`, token: 'tok-' + rand(8), next: 'tok-' + rand(8) }
  rr.id = addInvitation(rr.email, rr.token)
  const rgo = await invRpc('regenerate_invitation_link', { p_invitation: rr.id, p_token_hash: sha(rr.next), p_days: 3 })
  const oldTry = await signup(rr.email, password(), rr.token)
  const newTry = await signup(rr.email, password(), rr.next)
  rec('LR-B122b', 'after a regeneration the previous link is refused by the real signup and the new link registers',
    rgo.json?.ok === true && oldTry.status >= 400 && newTry.status === 200 && invitation(rr.email).used_by === userByEmail(rr.email)?.id, `${oldTry.status} then ${newTry.status}`)

  // (c) Parallel claims of one invitation's email: exactly one wins.
  const one1 = addInvitation(`claim-${rand(3)}@example.test`, 'tok-' + rand(8))
  const at = issuedAt(one1)
  const claims = await Promise.all(Array.from({ length: 8 }, () => invRpc('claim_invitation_email', { p_invitation: one1, p_token_issued_at: at, p_limit: 1000, p_cooldown_seconds: 60 })))
  const won = claims.filter((c) => c.json?.ok === true)
  rec('LR-B122c', 'eight parallel claims of one invitation email: exactly one is accepted, the others are refused as in progress',
    won.length === 1 && claims.filter((c) => c.json?.reason === 'in_progress').length === 7 && one(`select count(*)::int n from private.invitation_email_sends where invitation_id = '${one1}'`).n === 1,
    claims.map((c) => c.json?.reason ?? (c.json?.ok ? 'ok' : c.status)).join(','))

  // (d) Parallel claims across invitations at the daily limit: no more than the limit is accepted.
  const used = one(`select count(*)::int n from private.invitation_email_sends where requested_at > now() - interval '24 hours' and status in ('sending','submitted','unknown')`).n
  const many = Array.from({ length: 8 }, () => addInvitation(`limit-${rand(3)}@example.test`, 'tok-' + rand(8)))
  const limited = await Promise.all(many.map((id) => invRpc('claim_invitation_email', { p_invitation: id, p_token_issued_at: issuedAt(id), p_limit: used + 3, p_cooldown_seconds: 60 })))
  rec('LR-B122d', 'eight parallel claims for different invitations with three emails left: exactly three are accepted and five refused at the daily limit',
    limited.filter((c) => c.json?.ok === true).length === 3 && limited.filter((c) => c.json?.reason === 'daily_limit').length === 5,
    limited.map((c) => c.json?.reason ?? (c.json?.ok ? 'ok' : c.status)).join(','))

  // (e) The gateway refuses the functions to a member and to the anonymous key, and a server call without an administrator actor.
  const asMember = await rpc('claim_invitation_email', { p_invitation: one1, p_token_issued_at: at, p_limit: 40, p_cooldown_seconds: 60 }, adm.signIn.token)
  const asAnon = await rpc('invitation_email_state', { p_limit: 40 })
  const noActor = await rest('/rpc/invitation_email_state', { method: 'POST', body: { p_limit: 40 }, key: SEC })
  rec('LR-B122e', 'the invitation email functions are refused to a signed-in member (even an administrator\'s own session), to anon, and to the server without an administrator actor',
    asMember.status >= 400 && asAnon.status >= 400 && noActor.status >= 400 && /administrator/i.test(message(noActor)), `${asMember.status} ${asAnon.status} ${noActor.status}`)
}

// Bundle 4 (MIG-059): member removal through the real gateway, the real Auth service and request roles.
const rmName = 'rm_' + rand(3)
const rmEmail = `rm-${rand()}@example.test`, rmTok = 'tok-' + rand(8)
addInvitation(rmEmail, rmTok)
const rm = await provision(rmEmail, { token: rmTok })
const rmId = rm.signIn.id
await setName(rm.signIn.token, rmName)
const rmShow = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Removal Fixture Show', now() + interval '70 days', 'V', '20:00') returning id`).split('\n')[0]
psql(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${rmShow}', '${rmId}', (enum_range(null::public.cost_category))[1], 4200)`)
const rmRefresh = rm.signIn.json.refresh_token
const rmEmailLower = rmEmail.toLowerCase()

// A dashboard-style deletion (the Auth admin API) must not bypass the lifecycle: refused while the account holds member data.
const dashboardDelete = await auth('/admin/users/' + rmId, { method: 'DELETE', key: SEC })
const survivor = rows(`select (select count(*)::int from auth.users where id = '${rmId}') users, (select count(*)::int from public.profiles where id = '${rmId}') profiles, (select count(*)::int from public.show_costs where user_id = '${rmId}') costs`)[0]
rec('LR-B4-1', 'deleting a member in the Auth dashboard (admin API) is refused: the account, profile and expense are all still there',
  dashboardDelete.status >= 400 && survivor.users === 1 && survivor.profiles === 1 && survivor.costs === 1, `status ${dashboardDelete.status}, ${JSON.stringify(survivor)}`)

// Authorization: members and signed-out callers cannot preview or remove.
const rmPreviewMember = await rpc('admin_member_removal_preview', { p_user: rmId }, uM.token)
const rmPreviewAnon = await rpc('admin_member_removal_preview', { p_user: rmId })
const rmRemoveMember = await rpc('admin_remove_member', { p_user: rmId, p_confirm: rmName, p_digest: '0'.repeat(64) }, uM.token)
const rmRemoveAnon = await rpc('admin_remove_member', { p_user: rmId, p_confirm: rmName, p_digest: '0'.repeat(64) })
rec('LR-B4-2', 'a member and a signed-out caller can neither preview nor remove a member',
  rmPreviewMember.status >= 400 && rmPreviewAnon.status >= 400 && rmRemoveMember.status >= 400 && rmRemoveAnon.status >= 400 && rows(`select 1 from auth.users where id = '${rmId}'`).length === 1,
  `${rmPreviewMember.status}/${rmPreviewAnon.status}/${rmRemoveMember.status}/${rmRemoveAnon.status}`)

// The administrator's preview, then the guarded removal: self, wrong confirmation, stale digest.
const rmPreview = await rpc('admin_member_removal_preview', { p_user: rmId }, T)
const rmSelf = await rpc('admin_remove_member', { p_user: adminId, p_confirm: 'x', p_digest: '0'.repeat(64) }, T)
const rmSelfPreview = await rpc('admin_member_removal_preview', { p_user: adminId }, T)
const rmWrong = await rpc('admin_remove_member', { p_user: rmId, p_confirm: 'not-the-name', p_digest: rmPreview.json?.digest }, T)
const rmStale = await rpc('admin_remove_member', { p_user: rmId, p_confirm: rmName, p_digest: '0'.repeat(64) }, T)
rec('LR-B4-3', 'the preview reports what changes; self-removal, a wrong confirmation and a stale digest are each refused with their own code and change nothing',
  rmPreview.status === 200 && rmPreview.json.status === 'ok' && rmPreview.json.delete.show_costs === 1 && rmPreview.json.retire_usernames === 1 && rmPreview.json.confirm_with === rmName &&
  rmSelfPreview.status === 200 && rmSelfPreview.json.blocked === 'self' && rmSelf.json?.code === '23503' && rmSelf.json?.hint === 'self' &&
  rmWrong.status >= 400 && rmWrong.json?.code === '22023' && rmStale.json?.code === 'PT409' &&
  rows(`select 1 from auth.users where id = '${rmId}'`).length === 1,
  `preview ${rmPreview.status}, self ${rmSelf.json?.code}/${rmSelf.json?.hint}, wrong ${rmWrong.json?.code}, stale ${rmStale.json?.code}`)

// The removal itself.
const rmDone = await rpc('admin_remove_member', { p_user: rmId, p_confirm: rmName.toUpperCase(), p_digest: rmPreview.json.digest }, T)
const rmAfter = rows(`select (select count(*)::int from auth.users where id = '${rmId}') users, (select count(*)::int from auth.identities where user_id = '${rmId}') identities, (select count(*)::int from auth.sessions where user_id = '${rmId}') sessions,
  (select count(*)::int from auth.refresh_tokens where user_id = '${rmId}') refresh, (select count(*)::int from public.profiles where id = '${rmId}') profiles, (select count(*)::int from public.show_costs where user_id = '${rmId}') costs,
  (select count(*)::int from public.invitations where email = '${rmEmailLower}') invitations_with_email,
  (select count(*)::int from public.invitations where used_by = '${rmId}') invitations_by_id,
  (select count(*)::int from private.member_removals where user_sha256 = encode(sha256('${rmId}'::text::bytea), 'hex')) records,
  (select count(*)::int from public.member_usernames where username = '${rmName}' and user_id is null and retired_at is not null) tombstones`)[0]
rec('LR-B4-4', 'the supported removal deletes the account, sign-in methods, sessions, profile and expenses, anonymises the invitation, keeps one removal record and tombstones the username',
  rmDone.status === 200 && rmDone.json?.status === 'removed' && rmAfter.users === 0 && rmAfter.identities === 0 && rmAfter.sessions === 0 && rmAfter.refresh === 0 && rmAfter.profiles === 0 && rmAfter.costs === 0 &&
  rmAfter.invitations_with_email === 0 && rmAfter.invitations_by_id === 0 && rmAfter.tombstones === 1,
  `${rmDone.status} ${JSON.stringify(rmAfter)}`)

// Sessions after removal: the old access token, the refresh token and the password are all useless; nothing is writable.
const rmUserCall = await auth('/user', { token: rm.signIn.token })
const rmRefreshed = await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: rmRefresh } })
const rmSignIn = await signIn(rmEmail, rm.pass)
const rmWriteCost = await rest('/show_costs', { method: 'POST', body: { show_id: rmShow, user_id: rmId, category: rows(`select (enum_range(null::public.cost_category))[1]::text c`)[0].c, amount_minor: 100 }, token: rm.signIn.token })
const rmWriteRpc = await rpc('set_my_rsvp', { p_show_id: rmShow, p_status: 'going' }, rm.signIn.token)
const rmListMembers = await rpc('list_registration_members', { p_offset: 0 }, rm.signIn.token)
rec('LR-B4-5', 'after removal the old access token, the refresh token and the password no longer work, and the stale token cannot write through the Data API',
  rmUserCall.status >= 400 && rmRefreshed.status >= 400 && rmSignIn.status >= 400 && rmWriteCost.status >= 400 && rmWriteRpc.status >= 400 && rmListMembers.status >= 400 &&
  rows(`select 1 from public.show_costs where user_id = '${rmId}'`).length === 0 && rows(`select 1 from public.rsvps where user_id = '${rmId}'`).length === 0,
  `user ${rmUserCall.status}, refresh ${rmRefreshed.status}, password ${rmSignIn.status}, cost ${rmWriteCost.status}, rpc ${rmWriteRpc.status}, list ${rmListMembers.status}`)

// The retired username is reserved for good, and a second removal is a clean "gone".
const rmReclaim = await setName(uM.token, rmName)
const rmReclaimUpper = await setName(uM.token, rmName.toUpperCase())
const rmAgain = await rpc('admin_remove_member', { p_user: rmId, p_confirm: rmName, p_digest: rmPreview.json.digest }, T)
const rmPreviewGone = await rpc('admin_member_removal_preview', { p_user: rmId }, T)
const rmRegistry = await rest('/member_usernames?select=retired_at&limit=1', { token: uM.token })
rec('LR-B4-6', 'a retired username cannot be claimed again (any case), a repeat removal reports the member gone, and members cannot read the retirement column',
  rmReclaim.status === 409 && rmReclaimUpper.status === 409 && nameOf(uM.id) !== rmName && rmAgain.json?.code === 'P0002' && rmPreviewGone.json?.status === 'not_found' && rmRegistry.status >= 400,
  `reclaim ${rmReclaim.status}/${rmReclaimUpper.status}, repeat ${rmAgain.json?.code}, preview ${rmPreviewGone.json?.status}, column ${rmRegistry.status}`)

// A removed account's registry row is invisible on the member page query path (user_id null), and unrelated members are untouched.
const rmOthers = rows(`select (select count(*)::int from auth.users) users, (select count(*)::int from public.profiles) profiles`)[0]
rec('LR-B4-7', 'removing one member leaves every other account and profile in place', rmOthers.users === rmOthers.profiles && rmOthers.users > 0 && rows(`select 1 from public.profiles where id = '${siA.id}'`).length === 1, JSON.stringify(rmOthers))

// Bundle 4 (MIG-059), concurrency on real PostgreSQL 17: two sessions, real interleavings. Each scenario interleaves a removal with a
// historical claim or with an update of an existing record. The invariants: the removal either completes exactly as previewed or is
// refused as stale and changes nothing; no deadlock; no row is ever left pointing at a removed account.
const claimsOf = (sub) => JSON.stringify({ sub, role: 'authenticated', amr: [{ method: 'password' }] }).replace(/'/g, "''")
const asAdminSql = (body) => `begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${adminId}', true), set_config('request.jwt.claims', '${claimsOf(adminId)}', true); ${body}`
/** One psql session, never throws: the outcome is data. */
const session = (sql) => new Promise((resolve) => {
  const c = spawn('docker', ['exec', '-i', DB, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-q', '-v', 'ON_ERROR_STOP=1'])
  let out = '', err = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { err += d })
  c.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() })); c.stdin.end(sql)
})
// Until the session just started has done its work and sleeps with its locks held: on a busy computer that takes longer than any fixed pause.
const asleep = async () => {
  for (let i = 0; i < 100; i++) { if (psql(`select count(*) from pg_stat_activity where wait_event = 'PgSleep' and usename = 'postgres'`) !== '0') return; await pause(50) }
  throw new Error('the other session never reached its sleep')
}
const previewOf = (id) => { const r = JSON.parse(psql(asAdminSql(`select public.admin_member_removal_preview('${id}')::text; rollback;`), ['-q']).split('\n').filter((l) => l.startsWith('{')).pop()); return r }
const removeSql = (m, digest, hold = 0) => asAdminSql(`select public.admin_remove_member('${m.id}', '${m.name}', '${digest}')::text; ${hold ? `select pg_sleep(${hold});` : ''} commit;`)
const costCategory = rows(`select (enum_range(null::public.cost_category))[1]::text c`)[0].c
async function concMember(label) {
  const email = `cc-${label}-${rand(3)}@example.test`, tok = 'tok-' + rand(8), legacyName = `Conc Legacy ${label} ${rand(2)}`
  const inv = addInvitation(email, tok)
  const lg = psql(`insert into public.legacy_identities (legacy_name) values ('${legacyName}') returning id`).split('\n')[0]
  psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${inv}', '${lg}')`)
  const pr = await provision(email, { token: tok })
  const name = ('cc' + label + rand(3)).toLowerCase()
  await setName(pr.signIn.token, name)
  const m = { id: pr.signIn.id, name, legacyName, lg }
  psql(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${rmShow}', '${m.id}', '${costCategory}', 100)`)
  m.orphan = psql(`insert into public.show_costs (show_id, legacy_user_name, category, amount_minor) values ('${rmShow}', '${legacyName}', '${costCategory}', 200) returning id`).split('\n')[0]
  return m
}
const references = (m) => rows(`select (select count(*)::int from auth.users where id = '${m.id}') users, (select count(*)::int from public.profiles where id = '${m.id}') profiles,
  (select count(*)::int from public.show_costs where user_id = '${m.id}') costs, (select count(*)::int from public.legacy_identities where user_id = '${m.id}') identities,
  (select count(*)::int from public.member_usernames where user_id = '${m.id}') usernames`)[0]
const nothingLeft = (r) => r.users === 0 && r.profiles === 0 && r.costs === 0 && r.identities === 0 && r.usernames === 0
const intact = (r) => r.users === 1 && r.profiles === 1 && r.usernames === 1

// A: a claim that is in flight finishes first; the removal then sees the larger scope and refuses the old preview; nothing changed
const cA = await concMember('a')
const pA = previewOf(cA.id)
const claimARun = session(`select private.apply_legacy_claims('${cA.id}')::text; select pg_sleep(2.5);`)
await asleep()
const removeA = await session(removeSql(cA, pA.digest))
await claimARun
const aState = references(cA)
const pA2 = previewOf(cA.id)
const removeA2 = await session(removeSql(cA, pA2.digest))
rec('LR-B4-8', 'a historical claim in flight when a removal starts: the removal waits for it, sees the larger scope, refuses the old preview (stale) and removes nothing; a fresh preview then removes the claimed expense and releases the identity',
  removeA.code !== 0 && /PT409|changed after the preview/.test(removeA.err) && intact(aState) && aState.identities === 1 && aState.costs === 2 && pA2.delete.show_costs === 2 && pA2.release_legacy_identities === 1 &&
  removeA2.code === 0 && nothingLeft(references(cA)) && rows(`select 1 from public.legacy_identities where id = '${cA.lg}' and user_id is null`).length === 1 && rows(`select 1 from public.show_costs where id = '${cA.orphan}'`).length === 0,
  `first ${removeA.code} ${removeA.err.slice(0, 80)}, state ${JSON.stringify(aState)}, second ${removeA2.code}`)

// B: the removal holds its locks; a claim that arrives meanwhile waits for it and then attaches nothing; no deadlock, no stray row
const cB = await concMember('b')
const pB = previewOf(cB.id)
const removeB = session(removeSql(cB, pB.digest, 2.5))
await asleep()
const claimBRun = await session(`select private.apply_legacy_claims('${cB.id}')::text;`)
const removeBDone = await removeB
const bState = references(cB)
rec('LR-B4-9', 'a claim that arrives while a removal is running waits for it and attaches nothing: the member is gone, the identity stays unclaimed, the historical expense stays unattached, no error',
  removeBDone.code === 0 && claimBRun.code === 0 && nothingLeft(bState) && rows(`select 1 from public.legacy_identities where id = '${cB.lg}' and user_id is null`).length === 1 &&
  rows(`select 1 from public.show_costs where id = '${cB.orphan}' and user_id is null`).length === 1 && !/deadlock/i.test(removeBDone.err + claimBRun.err),
  `removal ${removeBDone.code}, claim ${claimBRun.code} ${claimBRun.out.slice(0, 60)} ${claimBRun.err.slice(0, 60)}, ${JSON.stringify(bState)}`)

// C1: an existing record moved INTO the scope by an update that is still uncommitted when the removal starts
const cC = await concMember('c')
const pC = previewOf(cC.id)
const writerC = session(`begin; update public.show_costs set user_id = '${cC.id}' where id = '${cC.orphan}'; select pg_sleep(2.5); commit;`)
await asleep()
const removeC = await session(removeSql(cC, pC.digest))
await writerC
const cState = references(cC)
rec('LR-B4-10', 'an existing record updated into the member\'s scope (not an insert) while the removal waits: the removal sees it after the wait, refuses the old preview and removes nothing',
  removeC.code !== 0 && /PT409|changed after the preview/.test(removeC.err) && intact(cState) && rows(`select 1 from public.show_costs where id = '${cC.orphan}' and user_id = '${cC.id}'`).length === 1,
  `${removeC.code} ${removeC.err.slice(0, 80)}, ${JSON.stringify(cState)}`)

// C2: an existing record moved OUT of the scope by an uncommitted update that holds its row while the removal deletes: the count differs
const cD = await concMember('d')
psql(`update public.show_costs set user_id = '${cD.id}' where id = '${cD.orphan}'`)
const pD = previewOf(cD.id)
const writerD = session(`begin; update public.show_costs set user_id = null where id = '${cD.orphan}'; select pg_sleep(2.5); commit;`)
await asleep()
const removeD = await session(removeSql(cD, pD.digest))
await writerD
const dState = references(cD)
rec('LR-B4-11', 'an existing record moved out of the scope by an update the removal had to wait for: the statement changes fewer rows than approved, the whole removal rolls back and the member is intact',
  removeD.code !== 0 && /changed while the removal was running/.test(removeD.err) && intact(dState) && dState.costs === 1 && rows(`select 1 from public.show_costs where id = '${cD.orphan}' and user_id is null`).length === 1,
  `${removeD.code} ${removeD.err.slice(0, 100)}, ${JSON.stringify(dState)}`)

// D: claims and removals started together with staggered offsets: each pair ends consistent and none ends in a deadlock
const raceMembers = await Promise.all(['e', 'f', 'g', 'h'].map((l) => concMember(l)))
const previews = raceMembers.map((m) => previewOf(m.id))
const raced2 = await Promise.all(raceMembers.map(async (m, i) => {
  const [claim, removal] = await Promise.all([
    (async () => { await pause(i * 120); return session(`select private.apply_legacy_claims('${m.id}')::text;`) })(),
    (async () => { await pause(((i * 7) % 4) * 90); return session(removeSql(m, previews[i].digest)) })(),
  ])
  return { m, claim, removal, state: references(m) }
}))
const badRace = raced2.filter((x) => /deadlock|40P01/i.test(x.claim.err + x.removal.err) || x.claim.code !== 0 ||
  !(x.removal.code === 0 ? nothingLeft(x.state) : (/PT409|changed after the preview/.test(x.removal.err) && intact(x.state))))
rec('LR-B4-12', 'claims and removals racing for the same accounts: every pair ends with the member either fully removed (nothing points at the account) or untouched with a stale refusal; no deadlock, no claim error',
  badRace.length === 0, `${raced2.filter((x) => x.removal.code === 0).length} removed, ${raced2.filter((x) => x.removal.code !== 0).length} refused as stale; ${badRace.map((x) => `${x.removal.code}/${x.claim.code} ${x.removal.err.slice(0, 40)}${x.claim.err.slice(0, 40)}`).join(' | ')}`)

// ---------------------------------------------------------------- historical association (MIG-063), through the real API and Auth
const histMember = async (label) => {
  const email = `hist-${label}-${rand(3)}@example.test`, tok = 'tok-' + rand(8)
  addInvitation(email, tok)
  const pr = await provision(email, { token: tok })
  const name = ('h' + label + rand(3)).toLowerCase()
  await setName(pr.signIn.token, name)
  return { id: pr.signIn.id, name, token: pr.signIn.token }
}
const histIdentity = (label) => {
  const name = `History Fixture ${label} ${rand(2)}`
  const id = psql(`insert into public.legacy_identities (legacy_name) values ('${name}') returning id`).split('\n')[0]
  psql(`insert into public.show_costs (show_id, legacy_user_name, category, amount_minor) values ('${rmShow}', '${name}', '${costCategory}', 300)`)
  return { id, name }
}
const holderOf = (identity) => rows(`select user_id from public.legacy_identities where id = '${identity.id}'`)[0].user_id
const costsOf = (identity) => rows(`select user_id from public.show_costs where legacy_user_name = '${identity.name}'`).map((r) => r.user_id)

const hA = await histMember('a'), hB = await histMember('b'), h1 = histIdentity('one')
const histRefusals = []
for (const [who, token] of [['member', hA.token], ['signed out', undefined]]) {
  for (const [fn, body] of [['admin_history_association_preview', { p_user: hB.id, p_identity_ids: [h1.id] }], ['admin_associate_history', { p_user: hB.id, p_identity_ids: [h1.id], p_confirm: hB.name, p_digest: '0'.repeat(64) }],
    ['admin_member_history', { p_user: hB.id }], ['admin_release_history', { p_user: hB.id, p_identity: h1.id, p_digest: '0'.repeat(64) }], ['admin_apply_invitation_claims', { p_invitation: h1.id }]]) {
    const r = await rpc(fn, body, token)
    if (r.status < 400) histRefusals.push(`${who} ${fn} ${r.status}`)
  }
}
const histServerOnly = await rpc('admin_apply_invitation_claims', { p_invitation: h1.id }, T)
rec('LR-110', 'historical association: members and signed-out callers can neither preview, associate, list nor release, and applying an approval is closed to every signed-in account',
  histRefusals.length === 0 && histServerOnly.status >= 400 && holderOf(h1) === null, histRefusals.join(' | ') || `apply as administrator ${histServerOnly.status}`)

const hPlan = await rpc('admin_history_association_preview', { p_user: hA.id, p_identity_ids: [h1.id] }, T)
const hDone = await rpc('admin_associate_history', { p_user: hA.id, p_identity_ids: [h1.id], p_confirm: hA.name, p_digest: hPlan.json?.digest }, T)
const attached = holderOf(h1) === hA.id && costsOf(h1).join() === hA.id
const hList = await rpc('admin_member_history', { p_user: hA.id }, T)
const histListed = hList.json?.identities?.find((i) => i.id === h1.id)
const hReleased = await rpc('admin_release_history', { p_user: hA.id, p_identity: h1.id, p_digest: histListed?.digest }, T)
rec('LR-111', 'an administrator associates a member through the Data API, sees the association and releases it again, leaving the records unclaimed',
  hPlan.json?.status === 'ok' && hDone.json?.status === 'associated' && attached && histListed?.authority === 'administrator' && histListed?.blocker === null &&
  hReleased.json?.status === 'released' && holderOf(h1) === null && costsOf(h1).join() === '',
  `preview ${hPlan.status}, associate ${hDone.status}, release ${hReleased.status}`)

const h2 = histIdentity('two')
const histPlanFor = async (m) => (await rpc('admin_history_association_preview', { p_user: m.id, p_identity_ids: [h2.id] }, T)).json
const histAssociateSql = (m, digest, identity, hold = 0) => asAdminSql(`select public.admin_associate_history('${m.id}', array['${identity.id}']::uuid[], '${m.name}', '${digest}')::text; ${hold ? `select pg_sleep(${hold});` : ''} commit;`)
const histPlanA = await histPlanFor(hA), histPlanB = await histPlanFor(hB)
const histFirstRun = session(histAssociateSql(hA, histPlanA.digest, h2, 2.5))
await asleep()
const histSecondRun = await session(histAssociateSql(hB, histPlanB.digest, h2))
const histFirst = await histFirstRun
rec('LR-112', 'two associations of one identity to different members at the same moment: one succeeds, the other is refused and attaches nothing; no deadlock',
  histFirst.code === 0 && histSecondRun.code !== 0 && /cannot be associated|changed after the preview/.test(histSecondRun.err) && !/deadlock/i.test(histFirst.err + histSecondRun.err) &&
  holderOf(h2) === hA.id && costsOf(h2).join() === hA.id, `${histFirst.code}/${histSecondRun.code} ${histSecondRun.err.slice(0, 90)}`)

const hC = await histMember('c'), h3 = histIdentity('three')
const histRemovalPlan = previewOf(hC.id)
const histPlanC = (await rpc('admin_history_association_preview', { p_user: hC.id, p_identity_ids: [h3.id] }, T)).json
const histAssociating = session(histAssociateSql(hC, histPlanC.digest, h3, 2.5))
await asleep()
const histRemoving = await session(removeSql(hC, histRemovalPlan.digest))
const histAssociated = await histAssociating
rec('LR-113', 'a removal that meets an association of the same member waits for it and is refused as out of date; nothing is left half done',
  histAssociated.code === 0 && histRemoving.code !== 0 && /changed after the preview/.test(histRemoving.err) && !/deadlock/i.test(histAssociated.err + histRemoving.err) && holderOf(h3) === hC.id,
  `${histAssociated.code}/${histRemoving.code} ${histRemoving.err.slice(0, 90)}`)

// Auth's own confirmation must go through even when the claim cannot run at that moment.
const busyEmail = `hist-busy-${rand(3)}@example.test`, busyTok = 'tok-' + rand(8), busyPass = password(), h4 = histIdentity('four')
const busyInvitation = addInvitation(busyEmail, busyTok)
psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${busyInvitation}', '${h4.id}')`)
await clearMail()
await signup(busyEmail, busyPass, busyTok)
const busyId = userByEmail(busyEmail).id
const busyLink = (await mailLink(busyEmail)).link
const histHolding = session(`begin; select pg_advisory_xact_lock(hashtextextended('legacy_claim:${busyId}', 0)); select pg_sleep(4); commit;`)
// Until the other connection really holds the lock: on a busy computer that takes longer than any fixed pause.
for (let i = 0; i < 100 && psql(`select pg_try_advisory_xact_lock(hashtextextended('legacy_claim:${busyId}', 0))`) === 't'; i++) await pause(50)
await follow(busyLink)
const confirmedWhileBusy = userByEmail(busyEmail).email_confirmed_at !== null
const heldDuring = holderOf(h4)
await histHolding
const busySession = await signIn(busyEmail, busyPass)
const histLater = await rpc('claim_my_legacy_identities', {}, busySession.token)
rec('LR-114', 'confirming an address succeeds while the claim lock is busy, attaches nothing then, and the next claim attaches the history',
  confirmedWhileBusy && heldDuring === null && histLater.json?.identities_newly_claimed === 1 && holderOf(h4) === busyId,
  `confirmed ${confirmedWhileBusy}, held during ${heldDuring}, later ${histLater.json?.identities_newly_claimed}`)

// ---------------------------------------------------------------- account consolidation (MIG-064), on the real Auth schema
const cKept = await histMember('k'), cDup = await histMember('x')
const cDupAuth = one(`select email from auth.users where id = '${cDup.id}'`).email
const cShow = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Consolidation Fixture Show', now() + interval '40 days', 'V', '20:00') returning id`).split('\n')[0]
await rpc('set_my_rsvp', { p_show_id: cShow, p_status: 'going' }, cDup.token)
psql(`insert into public.show_costs (show_id, user_id, category, amount_minor) values ('${cShow}', '${cDup.id}', '${costCategory}', 500)`)
const cPreview = () => JSON.parse(psql(`select private.preview_consolidation('${cKept.id}', '${cDup.id}')::text`))
const cBefore = cPreview()
// A password the fixture knows, so that the frozen account's sign-in can be tried.
const cPass = password()
await auth('/admin/users/' + cDup.id, { method: 'PUT', key: SEC, body: { password: cPass } })
const cSession = await signIn(cDupAuth, cPass)
const cBan = await auth('/admin/users/' + cDup.id, { method: 'PUT', key: SEC, body: { ban_duration: '720h' } })
const cRefresh = await auth('/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: cSession.json?.refresh_token } })
const cSignIn = await signIn(cDupAuth, cPass)
const cRecent = cPreview()
psql(`update auth.sessions set created_at = now() - interval '2 hours', updated_at = now() - interval '2 hours', refreshed_at = (now() - interval '2 hours') at time zone 'UTC' where user_id = '${cDup.id}'`)
const cReady = cPreview()
rec('LR-115', 'consolidation: the duplicate must be frozen, a frozen account can neither sign in nor refresh, and recent sessions must have run out',
  cBefore.blocked === 'secondary_not_frozen' && cSession.status === 200 && cBan.status === 200 && cRefresh.status >= 400 && cSignIn.status >= 400 && cRecent.blocked === 'recent_session' && cReady.blocked === null,
  `${cBefore.blocked}; ban ${cBan.status}, refresh ${cRefresh.status}, sign-in ${cSignIn.status}; ${cRecent.blocked}; ${cReady.blocked}`)

// The kept member writes while the consolidation holds its locks: the write waits, then both stand; no deadlock.
const cShow2 = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Consolidation Fixture Show Two', now() + interval '41 days', 'V', '20:00') returning id`).split('\n')[0]
const cRun = session(`begin; select private.consolidate_accounts('${cKept.id}', '${cDup.id}', '${adminId}', 'signed_in_to_both', '${cReady.digest}', '${cReady.confirm_with}')::text; select pg_sleep(2.5); commit;`)
await asleep()
const cStarted = Date.now()
const cWrite = await rpc('set_my_rsvp', { p_show_id: cShow2, p_status: 'maybe' }, cKept.token)
const cWaited = Date.now() - cStarted
const cDone = await cRun
const cHeld = rows(`select (select count(*)::int from public.rsvps where user_id = '${cKept.id}') rsvps, (select count(*)::int from public.show_costs where user_id = '${cKept.id}') costs,
  (select count(*)::int from public.rsvps where user_id = '${cDup.id}') + (select count(*)::int from public.show_costs where user_id = '${cDup.id}') left_behind`)[0]
rec('LR-116', 'a consolidation moves the data on the real schema while the kept member keeps using the app: their write waits and then stands, with no deadlock',
  cDone.code === 0 && cWrite.status === 200 && cWaited > 1000 && cHeld.rsvps === 2 && cHeld.costs === 1 && cHeld.left_behind === 0,
  `${cDone.code} ${cDone.err.slice(0, 120)}, write ${cWrite.status} after ${cWaited} ms, ${JSON.stringify(cHeld)}`)
const cApi = await rest('/rpc/preview_consolidation', { method: 'POST', body: { p_canonical: cKept.id, p_secondary: cDup.id }, token: T })
const cApiKey = await rest('/rpc/consolidate_accounts', { method: 'POST', body: {}, key: SEC })
rec('LR-117', 'consolidation is not reachable through the Data API, by an administrator or with the server key', cApi.status === 404 && cApiKey.status === 404, `${cApi.status}/${cApiKey.status}`)

// ---------------------------------------------------------------- identity safeguards (MIG-065), through the real API and Auth
const setModeRow = (value) => psql(`update private.registration_policy set mode = '${value}'`)
const approve = (invitationId, identity) => psql(`insert into public.invitation_legacy_identities (invitation_id, legacy_identity_id) values ('${invitationId}', '${identity.id}')`)
const seenShows = async (token) => (await rest('/shows?select=id&limit=1', { token })).json?.length ?? 0

setModeRow('open')
const victim = `hist-victim-${rand(3)}@example.test`, victimTok = 'tok-' + rand(8), h5 = histIdentity('five')
const victimInvitation = addInvitation(victim, victimTok)
approve(victimInvitation, h5)
// Somebody else registers the address first, without the link; the owner of the mailbox then presses Confirm.
const squat = await provision(victim)
const squatClaim = await rpc('claim_my_legacy_identities', {}, squat.signIn?.token)
const squatApply = psql(`select public.admin_apply_invitation_claims('${victimInvitation}')::text`)
rec('LR-118', 'open registration: an account created without the invitation link receives nothing when the owner of the address confirms it',
  Boolean(userByEmail(victim)?.email_confirmed_at) && squat.signIn?.status === 200 && squatClaim.json?.identities_newly_claimed === 0 && JSON.parse(squatApply).identities_newly_claimed === 0 && holderOf(h5) === null && costsOf(h5).join() === '',
  `confirmed ${Boolean(userByEmail(victim)?.email_confirmed_at)}, claimed ${squatClaim.json?.identities_newly_claimed}, held by ${holderOf(h5) ? 'the account' : 'nobody'}`)

const invitee = `hist-invitee-${rand(3)}@example.test`, inviteeTok = 'tok-' + rand(8), h6 = histIdentity('six')
const inviteeInvitation = addInvitation(invitee, inviteeTok)
approve(inviteeInvitation, h6)
const arrived = await provision(invitee, { token: inviteeTok })
const stored = one(`select (select count(*)::int from auth.users where raw_user_meta_data ? 'invite_token') users, (select count(*)::int from auth.identities where identity_data ? 'invite_token') identities`)
rec('LR-119', 'open registration with the invitation link: the history attaches at confirmation and the invitation stays unused',
  holderOf(h6) === arrived.signIn?.id && invitation(invitee).used_at === null && stored.users === 0 && stored.identities === 0,
  `held ${holderOf(h6) === arrived.signIn?.id}; token stored on ${stored.users} account(s), in ${stored.identities} identity record(s)`)
// MIG-066 (SEC-042, DR-381): the stripping is a database trigger, so a later write of the token into an identity record is stripped too.
const identityRow = one(`select id, identity_data from auth.identities where user_id = '${arrived.signIn?.id}'`)
psql(`update auth.identities set identity_data = identity_data || '{"invite_token":"synthetic-late-token","marker":"kept"}'::jsonb where id = '${identityRow.id}'`)
const afterLateWrite = one(`select identity_data, (select count(*)::int from auth.identities where identity_data::text like '%synthetic-late-token%') leaked,
  (select count(*)::int from pg_trigger where tgrelid = 'auth.identities'::regclass and tgname = 'strip_invite_token_on_identity' and not tgisinternal) triggers from auth.identities where id = '${identityRow.id}'`)
const reSignIn = await signIn(invitee, arrived.pass)
rec('LR-131', 'a write of the invitation token into an Auth identity record is stripped by the database, other keys are kept, and the account still signs in',
  afterLateWrite.triggers === 1 && afterLateWrite.leaked === 0 && !('invite_token' in afterLateWrite.identity_data) && afterLateWrite.identity_data.marker === 'kept' && reSignIn.status === 200,
  `trigger ${afterLateWrite.triggers}; leaked in ${afterLateWrite.leaked} record(s); marker ${afterLateWrite.identity_data?.marker}; sign-in ${reSignIn.status}`)
setModeRow('invite_only')

const mover = await histMember('m'), wanted = `hist-wanted-${rand(3)}@example.test`, h7 = histIdentity('seven')
const moverEmail = one(`select email from auth.users where id = '${mover.id}'`).email
approve(addInvitation(wanted, 'tok-' + rand(8)), h7)
await clearMail()
const changing = await auth('/user', { method: 'PUT', token: mover.token, body: { email: wanted } })
const fromOld = await mailLink(moverEmail), fromNew = await mailLink(wanted)
if (fromOld?.link) await follow(fromOld.link)
if (fromNew?.link) await follow(fromNew.link)
const moved = one(`select email from auth.users where id = '${mover.id}'`).email === wanted
const moverClaim = await rpc('claim_my_legacy_identities', {}, mover.token)
rec('LR-120', 'a member who moves their account to an invited address, confirmed by that address, receives none of its history',
  changing.status === 200 && moved && holderOf(h7) === null && moverClaim.json?.identities_newly_claimed === 0,
  `change ${changing.status}, moved ${moved}, held by ${holderOf(h7) === mover.id ? 'the mover' : holderOf(h7) ? 'another' : 'nobody'}`)

const leaver = await histMember('v'), leaverEmail = one(`select email from auth.users where id = '${leaver.id}'`).email, leaverTok = 'tok-' + rand(8)
addInvitation(leaverEmail, leaverTok)
const leaverRemoval = await session(removeSql(leaver, previewOf(leaver.id).digest))
await clearMail()
const comeback = await signup(leaverEmail, password(), leaverTok)
rec('LR-121', 'removing a member revokes the open invitation for their address, which can then no longer register',
  leaverRemoval.code === 0 && invitation(leaverEmail).revoked_at !== null && comeback.status >= 400 && !userByEmail(leaverEmail),
  `removal ${leaverRemoval.code}, revoked ${invitation(leaverEmail).revoked_at !== null}, sign-up ${comeback.status}`)

const froze = await histMember('f')
const sawBefore = await seenShows(froze.token)
// The probe getActiveMember() uses (SEC-041 (c)): a person's own profile, read through their own session.
const ownProfile = async (id, token) => (await rest('/profiles?select=id&id=eq.' + id, { token })).json?.length ?? 0
const probeBefore = await ownProfile(froze.id, froze.token)
await auth('/admin/users/' + froze.id, { method: 'PUT', key: SEC, body: { ban_duration: '720h' } })
const sawFrozen = await seenShows(froze.token)
const frozenClaim = await rpc('claim_my_legacy_identities', {}, froze.token)
const frozenUser = await auth('/user', { token: froze.token })
// The consolidated duplicate of LR-116, unfrozen by mistake: it can sign in again, and still is not a member.
await auth('/admin/users/' + cDup.id, { method: 'PUT', key: SEC, body: { ban_duration: 'none' } })
const retiredSignIn = await signIn(cDupAuth, cPass)
const retiredSees = await seenShows(retiredSignIn.token)
const retiredWrite = await rpc('set_my_rsvp', { p_show_id: cShow, p_status: 'going' }, retiredSignIn.token)
const probeFrozen = await ownProfile(froze.id, froze.token)
const probeRetired = await ownProfile(cDup.id, retiredSignIn.token)
rec('LR-122', 'a frozen account loses access at once with its unexpired token, and a consolidated duplicate stays without access even if it is unfrozen',
  sawBefore > 0 && sawFrozen === 0 && frozenClaim.json?.status === 'account_inactive' && retiredSignIn.status === 200 && retiredSees === 0 && retiredWrite.status >= 400,
  `before ${sawBefore}, frozen ${sawFrozen} (${frozenClaim.json?.status}, Auth /user ${frozenUser.status}); retired sign-in ${retiredSignIn.status}, sees ${retiredSees}, write ${retiredWrite.status}`)
rec('LR-124', 'the profile read that guards the secret-key routes answers an active member and nobody else: not a frozen account, not an unfrozen consolidated duplicate',
  probeBefore === 1 && probeFrozen === 0 && retiredSignIn.status === 200 && probeRetired === 0,
  `member ${probeBefore}, frozen ${probeFrozen}, unfrozen duplicate ${probeRetired} (signed in ${retiredSignIn.status})`)

// The Discord configuration through the real Data API (FT-0314). PostgREST loads pg_safeupdate, which refuses an UPDATE without
// a WHERE clause that the in-process database accepts, so every function that writes the configuration is called here.
const dcAdmin = await histMember('d')
psql(`insert into public.app_admins (user_id) values ('${dcAdmin.id}')`)
const DC = { guild: '100000000000000001', channel: '100000000000000002', moved: '100000000000000003', actor: '100000000000000004' }
const asBot = (fn, body) => rest('/rpc/' + fn, { method: 'POST', body, key: SEC })
const dcDest = (kind, channel, extra = {}) => rpc('admin_set_discord_destination', { p_kind: kind, p_channel_id: channel, p_role_id: null, ...extra }, dcAdmin.token)
const dcCalls = [
  await rpc('admin_set_discord_server', { p_guild_id: DC.guild }, dcAdmin.token),
  await rpc('admin_set_discord_server', { p_guild_id: DC.guild, p_time_zone: 'America/New_York' }, dcAdmin.token),
  await dcDest('shows', DC.channel),
  await dcDest('shows', DC.moved),
  await dcDest('birthdays', DC.channel, { p_time_zone: 'Europe/London' }),
  await asBot('bot_set_presale_settings', { p_guild_id: DC.guild, p_actor_user_id: DC.actor, p_actor_can_manage: true, p_time_zone: 'America/Chicago' }),
  await asBot('recover_stale_announcement_claims', {}),
]
const dcRead = await asBot('bot_get_discord_settings', {})
const dcRow = dcRead.json?.[0] ?? {}
rec('LR-130', 'the Discord configuration is written through the real Data API by an administrator and by the bot (a non-null time zone included), and the bot reads the birthday destination and time zone',
  dcCalls.every((r) => r.status < 300) && dcRow.time_zone === 'America/Chicago' && dcRow.birthdays_channel_id === DC.channel && dcRow.birthdays_time_zone === 'Europe/London',
  `statuses ${dcCalls.map((r) => r.status).join(',')}; ${dcCalls.filter((r) => r.status >= 300).map(message).join(' | ')}; read ${dcRead.status}`)
// FT-0317: the screen's own reads and writes through the real Data API. A member (and a signed-out caller) cannot read or change the
// configuration or the delivery history, and nothing changes; an administrator reads the settings and the paged history, changes a
// destination, and the Audit Log records the change (ids only) with the administrator as its actor.
const dcMember = await histMember('f')
const dcMemberCalls = []
for (const [who, token] of [['member', dcMember.token], ['signed out', undefined]]) {
  for (const [fn, body] of [['admin_discord_settings', {}], ['admin_set_discord_server', { p_guild_id: DC.guild }],
    ['admin_set_discord_destination', { p_kind: 'releases', p_channel_id: DC.moved, p_role_id: null }], ['admin_discord_deliveries', { p_limit: 5, p_offset: 0 }]]) {
    const r = await rpc(fn, body, token)
    dcMemberCalls.push(`${who} ${fn}: ${r.status}`)
    if (!(r.status === 401 || r.status === 403)) dcMemberCalls.push('REFUSAL MISSING')
  }
}
const dcAuditBefore = rows(`select count(*)::int c from private.audit_changes where entity_type = 'discord_configuration'`)[0].c
const dcReleasesBefore = rows(`select channel_id from private.discord_destinations where kind = 'releases'`)
const dcSettings = await rpc('admin_discord_settings', {}, dcAdmin.token)
const dcSetNew = await dcDest('releases', DC.moved)
const dcSetSame = await dcDest('releases', DC.moved)
const dcHistory = await rpc('admin_discord_deliveries', { p_limit: 5, p_offset: 0 }, dcAdmin.token)
const dcHistoryBad = await rpc('admin_discord_deliveries', { p_kind: 'birthdays' }, dcAdmin.token)
const dcAudit = rows(`select e.actor_id, e.actor_name, c.operation, c.entity_label, c.changes from private.audit_changes c join private.audit_events e on e.id = c.event_id
  where c.entity_type = 'discord_configuration' and c.entity_label = 'Discord releases destination' order by c.id desc limit 3`)
const dcAuditAfter = rows(`select count(*)::int c from private.audit_changes where entity_type = 'discord_configuration'`)[0].c
const dcAuditRead = await rpc('admin_audit_log', { p_filter: { record: 'discord_configuration' } }, dcAdmin.token)
rec('LR-132', 'Discord administration through the real Data API: a member and a signed-out caller can neither read nor change the configuration or the delivery history; an administrator reads the settings and the paged history, and a change is audited once, as the administrator',
  dcMemberCalls.length === 8 && !dcMemberCalls.includes('REFUSAL MISSING') && dcReleasesBefore.length === 0 &&
  dcSettings.status === 200 && dcSettings.json?.server?.guild_id === DC.guild && dcSettings.json?.destinations?.shows?.channel_id === DC.moved &&
  dcSetNew.status < 300 && dcSetSame.status < 300 && dcAuditAfter === dcAuditBefore + 1 &&
  dcAudit.length === 1 && dcAudit[0].actor_id === dcAdmin.id && dcAudit[0].operation === 'created' &&
  JSON.stringify(Object.keys(dcAudit[0].changes).sort()) === JSON.stringify(['announce_from', 'channel_id']) && dcAudit[0].changes.channel_id.to === DC.moved &&
  dcHistory.status === 200 && Array.isArray(dcHistory.json) && dcHistoryBad.status === 400 &&
  dcAuditRead.status === 200 && dcAuditRead.json?.events?.[0]?.changes?.[0]?.entity_type === 'discord_configuration',
  `${dcMemberCalls.join('; ')}; settings ${dcSettings.status}; set ${dcSetNew.status}/${dcSetSame.status}; audit ${dcAuditBefore} -> ${dcAuditAfter}; history ${dcHistory.status}, bad filter ${dcHistoryBad.status}; audit read ${dcAuditRead.status}`)
psql(`delete from public.app_admins where user_id = '${dcAdmin.id}'`)

// FT-0053: the personal calendar feed through the real Data API, real GoTrue sessions and real concurrency.
const cfAda = await histMember('ca'), cfBen = await histMember('cb')
const cfDigest = () => sha(rand(32))
const cfShows = psql(`insert into public.shows (title, date_time, venue, city, time_local, notes) values
  ('CF Soon', now() + interval '5 days', 'CF Hall', 'Boston', '20:00', 'cf-private-note'), ('CF Later', now() + interval '20 days', 'CF Hall', 'Boston', '17:30', 'cf-private-note'),
  ('CF Maybe', now() + interval '6 days', 'CF Hall', 'Boston', '20:00', 'cf-private-note'), ('CF Ben', now() + interval '7 days', 'CF Hall', 'Boston', '20:00', 'cf-private-note') returning id`).split('\n').slice(0, 4)
psql(`insert into public.rsvps (show_id, user_id, status) values ('${cfShows[0]}', '${cfAda.id}', 'going'), ('${cfShows[1]}', '${cfAda.id}', 'going'), ('${cfShows[2]}', '${cfAda.id}', 'maybe'), ('${cfShows[3]}', '${cfBen.id}', 'going')`)
const cfA1 = cfDigest(), cfB1 = cfDigest()
const cfIssueA = await rpc('rotate_my_calendar_feed', { p_token_hash: cfA1 }, cfAda.token)
const cfIssueB = await rpc('rotate_my_calendar_feed', { p_token_hash: cfB1 }, cfBen.token)
const cfStatusA = await rpc('get_my_calendar_feed', {}, cfAda.token)
const cfFeedA = await serverRpc('calendar_feed_events', { p_token_hash: cfA1 })
const cfFeedB = await serverRpc('calendar_feed_events', { p_token_hash: cfB1 })
const cfUnknown = await serverRpc('calendar_feed_events', { p_token_hash: cfDigest() })
const cfExposed = [
  await rpc('calendar_feed_events', { p_token_hash: cfA1 }, cfBen.token), await rpc('calendar_feed_events', { p_token_hash: cfA1 }),
  await rpc('rotate_my_calendar_feed', { p_token_hash: cfDigest() }), await rpc('get_my_calendar_feed', {}), await rpc('revoke_my_calendar_feed', {}),
  await serverRpc('rotate_my_calendar_feed', { p_token_hash: cfDigest() }), await serverRpc('get_my_calendar_feed', {}),
  await rest('/calendar_feed_credentials?select=*', { token: cfAda.token, headers: { 'Accept-Profile': 'private' } }),
  await rest('/calendar_feed_credentials?select=*', { key: SEC, headers: { 'Accept-Profile': 'private' } }),
]
rec('LR-135', 'calendar feed: a member issues and reads only their own credential; the feed function answers the server alone, with each member\'s own Going shows in the restricted shape and null for an unknown digest; the credential table is unreachable for every API role',
  cfIssueA.status === 200 && cfIssueB.status === 200 && cfStatusA.json?.active === true && cfStatusA.json?.last_fetched_at === null &&
  JSON.stringify(cfFeedA.json?.map((e) => e.title)) === JSON.stringify(['CF Soon', 'CF Later']) && JSON.stringify(cfFeedB.json?.map((e) => e.title)) === JSON.stringify(['CF Ben']) &&
  cfFeedA.json.every((e) => JSON.stringify(Object.keys(e).sort()) === JSON.stringify(['city', 'country', 'date_time', 'id', 'lifecycle_status', 'region', 'schedule', 'time_local', 'time_zone', 'title', 'venue'])) && !cfFeedA.text.includes('cf-private-note') &&
  cfUnknown.status === 200 && cfUnknown.json === null && cfExposed.every((r) => r.status >= 400),
  `issue ${cfIssueA.status}/${cfIssueB.status}, feed A ${JSON.stringify(cfFeedA.json?.map((e) => e.title))}, B ${JSON.stringify(cfFeedB.json?.map((e) => e.title))}, unknown ${cfUnknown.json}, refusals ${cfExposed.map((r) => r.status).join(',')}`)

// RSVP changes, an edit and a deletion appear on the next call; a stored digest is not a feed for another member.
psql(`update public.rsvps set status = 'going' where show_id = '${cfShows[2]}' and user_id = '${cfAda.id}'; update public.rsvps set status = 'not_going' where show_id = '${cfShows[0]}' and user_id = '${cfAda.id}'; update public.shows set title = 'CF Later (moved)' where id = '${cfShows[1]}'`)
const cfChanged = await serverRpc('calendar_feed_events', { p_token_hash: cfA1 })
psql(`delete from public.shows where id = '${cfShows[2]}'`)
const cfDeleted = await serverRpc('calendar_feed_events', { p_token_hash: cfA1 })
rec('LR-136', 'calendar feed: an RSVP change, a show edit and a deleted show are in the next feed answer',
  JSON.stringify(cfChanged.json?.map((e) => e.title)) === JSON.stringify(['CF Maybe', 'CF Later (moved)']) && JSON.stringify(cfDeleted.json?.map((e) => e.title)) === JSON.stringify(['CF Later (moved)']),
  `${JSON.stringify(cfChanged.json?.map((e) => e.title))} then ${JSON.stringify(cfDeleted.json?.map((e) => e.title))}`)

// Real concurrency: many simultaneous feed reads, and many simultaneous replacements by the same member.
const cfReads = await Promise.all(Array.from({ length: 30 }, () => serverRpc('calendar_feed_events', { p_token_hash: cfA1 })))
const cfCandidates = Array.from({ length: 12 }, () => cfDigest())
const cfRaces = await Promise.all([...cfCandidates.map((d) => rpc('rotate_my_calendar_feed', { p_token_hash: d }, cfAda.token)), ...Array.from({ length: 12 }, () => serverRpc('calendar_feed_events', { p_token_hash: cfA1 }))])
const cfStored = rows(`select token_hash from private.calendar_feed_credentials where user_id = '${cfAda.id}'`)
const cfValid = []
for (const d of cfCandidates) if ((await serverRpc('calendar_feed_events', { p_token_hash: d })).json !== null) cfValid.push(d)
const cfBenStill = await serverRpc('calendar_feed_events', { p_token_hash: cfB1 })
rec('LR-137', 'calendar feed: 30 simultaneous reads agree; 12 simultaneous replacements by one member leave exactly one valid credential (the stored one), never an error, and another member\'s credential is untouched',
  cfReads.every((r) => r.status === 200 && JSON.stringify(r.json) === JSON.stringify(cfReads[0].json)) &&
  cfRaces.slice(0, 12).every((r) => r.status === 200) && cfRaces.slice(12).every((r) => r.status === 200) &&
  cfStored.length === 1 && cfValid.length === 1 && cfValid[0] === cfStored[0].token_hash && cfBenStill.json?.length === 1,
  `reads ${cfReads.map((r) => r.status).filter((x) => x !== 200).length} bad, valid after race ${cfValid.length}, stored ${cfStored.length}`)

// Revocation, a frozen account and removal of the member.
const cfRevoked = await rpc('revoke_my_calendar_feed', {}, cfAda.token)
const cfAfterRevoke = await serverRpc('calendar_feed_events', { p_token_hash: cfValid[0] })
psql(`update auth.users set banned_until = now() + interval '1 day' where id = '${cfBen.id}'`)
const cfFrozen = await serverRpc('calendar_feed_events', { p_token_hash: cfB1 })
psql(`update auth.users set banned_until = null where id = '${cfBen.id}'`)
const cfThawed = await serverRpc('calendar_feed_events', { p_token_hash: cfB1 })
psql(`delete from public.profiles where id = '${cfBen.id}'`)
const cfRemoved = await serverRpc('calendar_feed_events', { p_token_hash: cfB1 })
rec('LR-138', 'calendar feed: revoking ends the feed at once; a frozen account gets nothing until it is restored; a removed member\'s credential is gone',
  cfRevoked.status === 200 && cfRevoked.json?.active === false && cfAfterRevoke.json === null && cfFrozen.json === null && cfThawed.json?.length === 1 &&
  cfRemoved.json === null && rows(`select 1 from private.calendar_feed_credentials where user_id = '${cfBen.id}'`).length === 0,
  `revoked ${cfAfterRevoke.json}, frozen ${cfFrozen.json}, thawed ${cfThawed.json?.length}, removed ${cfRemoved.json}`)
psql(`delete from public.shows where title like 'CF %'`)

// Operational alerts to the administrator (MIG-180), through the real Data API: a member and a visitor reach nothing, an administrator the switches and the test,
// the server the reports; the switch of the channel alone sends nothing, and reports that arrive together are one alert. And the question of the health address.
const alFns = [['admin_alert_status'], ['set_admin_alert_switch', { p_name: 'pushover', p_enabled: true }], ['claim_admin_alert_test'], ['claim_admin_alert', { p_categories: ['scheduled_jobs'], p_on_by_default: ['scheduled_jobs'] }],
  ['report_admin_alert', { p_category: 'scheduled_jobs', p_subject: 'x', p_kind: 'over', p_event: null, p_facts: {}, p_rule: { reports: 3, cooldown: 60, forget: 60 }, p_default: true }], ['finish_admin_alert', { p_delivery: 1, p_status: 'sent', p_failure: null, p_request: null }]]
const alMember = await Promise.all(alFns.map(([fn, body]) => rpc(fn, body, cfAda.token)))
const alVisitor = await Promise.all(alFns.map(([fn, body]) => rpc(fn, body)))
psql(`insert into public.app_admins (user_id) values ('${cfAda.id}')`)
const alAdmin = await Promise.all(alFns.map(([fn, body]) => rpc(fn, body, cfAda.token)))
rec('LR-180', 'administrator alerts: a member and a visitor are refused by all six functions, an administrator by the three of the server',
  alMember.every((r) => r.status === 403) && alVisitor.every((r) => r.status === 401 || r.status === 403) && alAdmin.map((r) => r.status).join() === '200,200,200,403,403,403',
  `member ${alMember.map((r) => r.status)} visitor ${alVisitor.map((r) => r.status)} administrator ${alAdmin.map((r) => r.status)}`)
const alReport = (subject) => serverRpc('report_admin_alert', { p_category: 'scheduled_jobs', p_subject: subject, p_kind: 'failing', p_event: null, p_facts: {}, p_rule: { reports: 3, minutes: 60, cooldown: 60, remind: 1440, forget: 4320, recovery: true }, p_default: false })
await serverRpc('finish_admin_alert', { p_delivery: alAdmin[2].json?.delivery, p_status: 'sent', p_failure: null, p_request: null })
const alOff = await alReport('notifications')
await rpc('set_admin_alert_switch', { p_name: 'scheduled_jobs', p_enabled: true }, cfAda.token)
const alTogether = await Promise.all(Array.from({ length: 12 }, () => alReport('notifications')))
rec('LR-181', 'administrator alerts: the channel alone reports no category, and 12 failures reported at the same time are one alert',
  alOff.json?.status === 'off' && alTogether.every((r) => r.status === 200) && alTogether.filter((r) => r.json?.status === 'send').length === 1,
  alTogether.map((r) => r.json?.status).join())
const alHealth = await rpc('get_registration_mode')
rec('LR-182', 'the health address asks what a visitor may ask: the registration mode, with the public key and no session', alHealth.status === 200 && typeof alHealth.json === 'string', String(alHealth.status))
psql(`delete from private.admin_alert_states; delete from private.admin_alert_deliveries; delete from private.admin_alert_switches; delete from public.app_admins where user_id = '${cfAda.id}'`)

// A second connection holds the row every claim has to update. Auth's confirmation must not wait for it beyond the bound.
setModeRow('open')
const slowEmail = `hist-slow-${rand(3)}@example.test`, slowTok = 'tok-' + rand(8), slowPass = password(), h8 = histIdentity('eight')
approve(addInvitation(slowEmail, slowTok), h8)
await clearMail()
await signup(slowEmail, slowPass, slowTok)
const slowLink = (await mailLink(slowEmail)).link
const epochHeld = session(`begin; select * from private.badge_input_epoch for update; select pg_sleep(9); commit;`)
// Wait until the lock is observed held (the holder is inside pg_sleep) instead of guessing how long the connection takes to start.
// psql reads the holder's SQL from stdin one statement at a time, so while it sleeps its visible query is only the sleep itself: 9 seconds is
// used by this holder and by nothing else in this file.
for (let n = 0; n < 100 && psql(`select count(*) from pg_stat_activity where wait_event = 'PgSleep' and query like 'select pg_sleep(9)%'`) === '0'; n += 1) await pause(100)
const slowStarted = Date.now()
await follow(slowLink)
const slowTook = Date.now() - slowStarted
const slowConfirmed = userByEmail(slowEmail).email_confirmed_at !== null
const slowDuring = holderOf(h8)
await epochHeld
const slowSession = await signIn(slowEmail, slowPass)
const slowLater = await rpc('claim_my_legacy_identities', {}, slowSession.token)
rec('LR-123', 'confirming an address waits at most about two seconds for a lock another connection holds, succeeds, and leaves the claim to the next sign-in',
  slowConfirmed && slowTook >= 1500 && slowTook < 6000 && slowDuring === null && slowLater.json?.identities_newly_claimed === 1 && holderOf(h8) === slowSession.id,
  `confirmed ${slowConfirmed} after ${slowTook} ms, held during ${slowDuring}, later ${slowLater.json?.identities_newly_claimed}`)
setModeRow('invite_only')

// Optional guest attendance (FT-0315), as real members through the Data API: the count is written only by set_my_guests for a Going
// member, members read each other's counts, no one writes the table directly, and stopping being Going clears the count.
const GS = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Guest Fixture', now() + interval '6 days', 'V', '20:00') returning id`).split('\n')[0]
const guestsOf = (user) => Number(psql(`select coalesce(sum(guests), 0) from public.rsvp_guests where show_id = '${GS}' and user_id = '${user}'`))
const setGuests = (token, count) => rpc('set_my_guests', { p_show_id: GS, p_guests: count }, token)
const gNotGoing = await setGuests(siA.token, 2)
await setRsvp(siA.token, GS, 'going')
const gSet = await setGuests(siA.token, 2)
const gTooMany = await setGuests(siA.token, 6)
const gRead = await rest(`/rsvp_guests?show_id=eq.${GS}&select=user_id,guests`, { token: uM.token })
const gDirect = await rest('/rsvp_guests', { method: 'POST', body: { show_id: GS, user_id: uM.id, guests: 1 }, token: uM.token })
const gAnon = await setGuests(undefined, 1)
const gAnonRead = await rest('/rsvp_guests?select=guests', {})
await setRsvp(siA.token, GS, 'maybe')
const gCleared = guestsOf(siA.id)
rec('LR-134', 'guest counts through the Data API: refused unless the caller is Going (55000), saved for a Going member, refused above five, readable by another member, never writable directly, closed to a signed-out caller, and cleared when the member stops being Going',
  gNotGoing.status >= 400 && gSet.status < 300 && gSet.json === 2 && gTooMany.status >= 400 &&
  gRead.status < 300 && gRead.json?.length === 1 && gRead.json[0].user_id === siA.id && gRead.json[0].guests === 2 &&
  gDirect.status >= 400 && gAnon.status >= 400 && gAnonRead.status >= 400 && gCleared === 0,
  `before going ${gNotGoing.status}, set ${gSet.status}=${gSet.json}, six ${gTooMany.status}, read ${gRead.status}/${gRead.json?.length}, direct ${gDirect.status}, anon ${gAnon.status}/${gAnonRead.status}, after Maybe ${gCleared}`)

// Notification history and push devices (FT-0226, FT-0227), as real members through the Data API. Synthetic recipients only; nothing is sent
// anywhere (no VAPID keys exist on this stack, and the delivery worker functions are only exercised in the database suite).
const nIns = (user, key, extra = '') => psql(`insert into public.notifications (user_id, category, kind, title, url, reason, dedup_key ${extra ? ', ' + extra.split('=')[0] : ''}) values ('${user}', 'show_changes', 'show.changed', 'Synthetic ${key}', '/shows', 'Fixture', 'lr-${key}' ${extra ? ', ' + extra.split('=')[1] : ''}) returning id`).split('\n')[0]
const nVisible = nIns(siA.id, 'visible')
nIns(siA.id, 'later', `visible_at=now() + interval '1 day'`)
nIns(siA.id, 'silent', 'in_app=false')
const nWithdrawn = nIns(siA.id, 'withdrawn')
psql(`update public.notifications set cancelled_at = now() where id = '${nWithdrawn}'`)
const nOther = nIns(uM.id, 'other')
const nOwn = await rest('/notifications?select=id,title', { token: siA.token })
const nOtherRead = await rest('/notifications?select=id', { token: uM.token })
const nMark = await rest(`/notifications?id=eq.${nVisible}`, { method: 'PATCH', body: { read_at: new Date().toISOString() }, token: siA.token, headers: { Prefer: 'return=representation' } })
const nEdit = await rest(`/notifications?id=eq.${nVisible}`, { method: 'PATCH', body: { title: 'Changed' }, token: siA.token })
const nTheirs = await rest(`/notifications?id=eq.${nOther}`, { method: 'PATCH', body: { read_at: new Date().toISOString() }, token: siA.token, headers: { Prefer: 'return=representation' } })
const nForged = await rest('/notifications', { method: 'POST', body: { user_id: siA.id, category: 'show_changes', kind: 'show.changed', title: 'Forged', reason: 'x', dedup_key: 'forged' }, token: siA.token })
const nAchievement = { user_id: siA.id, category: 'achievements', kind: 'achievement.unlocked', title: 'You unlocked a thing', reason: 'You earned this achievement.', dedup_key: 'achievement:lr' }
const nAchieved = await rest('/notifications', { method: 'POST', body: nAchievement, token: siA.token })
const nAchievedAgain = await rest('/notifications', { method: 'POST', body: nAchievement, token: siA.token })
const nForOther = await rest('/notifications', { method: 'POST', body: { ...nAchievement, user_id: uM.id, dedup_key: 'achievement:lr2' }, token: siA.token })
const nAnon = await rest('/notifications?select=id', {})
rec('LR-140', 'notification history through the Data API: a member reads only their own visible entries (not scheduled, silent or withdrawn ones, nobody else\'s), marks their own read but changes no text and no one else\'s, creates only their own achievement unlock once, forges nothing, and anon reads nothing',
  nOwn.status < 300 && nOwn.json?.length === 1 && nOwn.json[0].id === nVisible && nOtherRead.json?.length === 1 &&
  nMark.status < 300 && nMark.json?.length === 1 && nMark.json[0].id === nVisible && nEdit.status >= 400 && nTheirs.json?.length === 0 &&
  nForged.status >= 400 && nAchieved.status < 300 && nAchievedAgain.status === 409 && nForOther.status >= 400 && nAnon.status >= 400,
  `own ${nOwn.status}/${nOwn.json?.length}, other ${nOtherRead.json?.length}, mark ${nMark.status}, edit ${nEdit.status}, theirs ${nTheirs.json?.length}, forged ${nForged.status}, unlock ${nAchieved.status}/${nAchievedAgain.status}, forOther ${nForOther.status}, anon ${nAnon.status}`)

const KEY = { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }
const DEVICE = 'https://fcm.googleapis.com/fcm/send/lr-synthetic-device'
const register = (token, endpoint = DEVICE) => rpc('register_push_subscription', { p_endpoint: endpoint, p_p256dh: KEY.p256dh, p_auth: KEY.auth, p_label: 'Synthetic phone' }, token)
const dRegistered = await register(siA.token)
const dList = await rest('/push_subscriptions?select=id,label,endpoint_digest', { token: siA.token })
const dEndpoint = await rest('/push_subscriptions?select=endpoint', { token: siA.token })
const dKeys = await rest('/push_subscriptions?select=p256dh,auth', { token: siA.token })
const dDirect = await rest('/push_subscriptions', { method: 'POST', body: { user_id: siA.id, endpoint: DEVICE + '-2', endpoint_digest: 'a'.repeat(64), p256dh: KEY.p256dh, auth: KEY.auth }, token: siA.token })
const dMoved = await register(uM.token)
const dFirstAfter = await rest('/push_subscriptions?select=id', { token: siA.token })
const dSecondAfter = await rest('/push_subscriptions?select=id', { token: uM.token })
const dAnon = await register(undefined)
const dBadHost = await rpc('register_push_subscription', { p_endpoint: 'http://fcm.googleapis.com/x', p_p256dh: KEY.p256dh, p_auth: KEY.auth }, uM.token)
const dRemove = await rest(`/push_subscriptions?id=eq.${dSecondAfter.json?.[0]?.id}&select=id`, { method: 'DELETE', token: uM.token, headers: { Prefer: 'return=representation' } })
rec('LR-141', 'push devices through the Data API: a member registers a device and sees only its label and a digest (never the address or keys, by any column), writes the table only through the function, a browser shared with another account moves to the signed-in member, a non-https address and a signed-out caller are refused, and a member removes their own device',
  dRegistered.status < 300 && typeof dRegistered.json === 'string' && dList.status < 300 && dList.json?.length === 1 && dList.json[0].endpoint_digest?.length === 64 &&
  dEndpoint.status >= 400 && dKeys.status >= 400 && dDirect.status >= 400 && dMoved.status < 300 && dFirstAfter.json?.length === 0 && dSecondAfter.json?.length === 1 &&
  dAnon.status >= 400 && dBadHost.status >= 400 && dRemove.status < 300 && dRemove.json?.length === 1,
  `register ${dRegistered.status}, list ${dList.status}/${dList.json?.length}, endpoint ${dEndpoint.status}, keys ${dKeys.status}, direct ${dDirect.status}, moved ${dMoved.status} (${dFirstAfter.json?.length}/${dSecondAfter.json?.length}), anon ${dAnon.status}, http ${dBadHost.status}, remove ${dRemove.status}/${dRemove.json?.length}`)

const sSave = await rpc('save_my_notification_settings', { p_categories: [{ category: 'show_changes', in_app: true, push: false }], p_settings: { quiet_enabled: false, quiet_start: '23:00', quiet_end: '07:00', timezone: 'America/Chicago', reminder_lead: 'morning_of', lock_screen_details: false } }, siA.token)
const sRead = await rest('/notification_settings?select=timezone,reminder_lead,lock_screen_details', { token: siA.token })
const sPrefs = await rest('/notification_preferences?select=category,push', { token: siA.token })
const sOther = await rest('/notification_settings?select=timezone', { token: uM.token })
const sBad = await rpc('save_my_notification_settings', { p_categories: null, p_settings: { quiet_enabled: true, quiet_start: '22:00', quiet_end: '22:00', timezone: 'America/Chicago', reminder_lead: 'off', lock_screen_details: true } }, siA.token)
const sAnon = await rpc('save_my_notification_settings', { p_categories: [], p_settings: null }, undefined)
const sSummary = await rpc('admin_notification_summary', {}, siA.token)
const sAdmin = await rpc('admin_notification_summary', {}, T)
const sWorker = await Promise.all(['claim_notification_deliveries', 'run_notification_maintenance', 'read_due_notification_events', 'start_job_run'].map((fn) => rpc(fn, fn === 'start_job_run' ? { p_job: 'lr' } : {}, siA.token)))
const sWorkerAnon = await rpc('claim_notification_deliveries', {}, undefined)
rec('LR-142', 'notification choices through the Data API: a member saves and reads their own categories and settings, nobody else\'s, an invalid span and a signed-out caller are refused, only an administrator reads the delivery summary, and the delivery worker and job functions are closed to members and anon',
  sSave.status < 300 && sRead.json?.length === 1 && sRead.json[0].timezone === 'America/Chicago' && sRead.json[0].lock_screen_details === false && sPrefs.json?.length === 1 && sPrefs.json[0].push === false &&
  sOther.json?.length === 0 && sBad.status >= 400 && sAnon.status >= 400 && sSummary.status >= 400 && sAdmin.status < 300 && typeof sAdmin.json?.deliveries === 'object' &&
  sWorker.every((r) => r.status >= 400) && sWorkerAnon.status >= 400,
  `save ${sSave.status}, read ${sRead.json?.length}, prefs ${sPrefs.json?.length}, other ${sOther.json?.length}, bad ${sBad.status}, anon ${sAnon.status}, summary member ${sSummary.status} admin ${sAdmin.status}, worker ${sWorker.map((r) => r.status)}/${sWorkerAnon.status}`)

// The scheduled notification job through the application's own store, engine, consumers and job (tests/local-auth/notification-job.mjs).
const { notificationJob } = await import('./notification-job.mjs')
await notificationJob({ rec, psql, rows, API, SEC, rest, member: siA, other: uM, admin: T })
// The recycling bin, the artist merge and the audit actor filter (V2.1 Task 7), as real accounts through the Data API.
const RB = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Recycle Fixture', now() + interval '8 days', 'V', '20:00') returning id`).split('\n')[0]
await setRsvp(siA.token, RB, 'going')
const rbMember = await Promise.all([
  rpc('recycle_shows', { p_ids: [RB], p_note: null }, uM.token), rpc('restore_recycled_shows', { p_ids: [RB] }, uM.token),
  rpc('purge_recycled_shows', { p_ids: [RB] }, uM.token), rpc('admin_recycled_shows', { p: {} }, uM.token),
  rpc('admin_show_recycle_preview', { p_ids: [RB] }, uM.token), rpc('recycle_shows', { p_ids: [RB], p_note: null }, undefined)])
const rbPurgeLive = await rpc('purge_recycled_shows', { p_ids: [RB] }, T)
const rbRecycle = await rpc('recycle_shows', { p_ids: [RB], p_note: 'fixture' }, T)
const rbVisibleMember = await rest(`/shows?id=eq.${RB}&select=id`, { token: uM.token })
const rbVisibleAdmin = await rest(`/shows?id=eq.${RB}&select=id`, { token: T })
const rbRsvpHidden = await rest(`/rsvps?show_id=eq.${RB}&select=user_id`, { token: siA.token })
const rbRsvpWrite = await setRsvp(siA.token, RB, 'maybe')
const rbKept = Number(psql(`select count(*) from public.rsvps where show_id = '${RB}'`))
const rbList = await rpc('admin_recycled_shows', { p: { q: 'Recycle Fixture' } }, T)
const rbAgain = await rpc('recycle_shows', { p_ids: [RB], p_note: null }, T)
const rbRestore = await rpc('restore_recycled_shows', { p_ids: [RB] }, T)
const rbBack = await rest(`/shows?id=eq.${RB}&select=id`, { token: uM.token })
const rbRsvpBack = await rest(`/rsvps?show_id=eq.${RB}&select=user_id`, { token: siA.token })
await rpc('recycle_shows', { p_ids: [RB], p_note: null }, T)
const rbPurge = await rpc('purge_recycled_shows', { p_ids: [RB] }, T)
const rbGone = Number(psql(`select (select count(*) from public.shows where id = '${RB}') + (select count(*) from public.rsvps where show_id = '${RB}')`))
rec('LR-147', 'recycling bin through the Data API: closed to members and signed-out callers, a live show cannot be purged, a recycled show disappears for members and its member data stays but is hidden and read-only, restore returns it, purge removes it for good',
  rbMember.every((r) => r.status >= 400) && rbPurgeLive.json?.status === 'stale' && rbRecycle.json?.status === 'recycled' &&
  rbVisibleMember.json?.length === 0 && rbVisibleAdmin.json?.length === 0 && rbRsvpHidden.json?.length === 0 && rbRsvpWrite.status >= 400 && rbKept === 1 &&
  rbList.status === 200 && JSON.stringify(rbList.json).includes('Recycle Fixture') && rbAgain.json?.status === 'stale' &&
  rbRestore.json?.status === 'restored' && rbBack.json?.length === 1 && rbRsvpBack.json?.length === 1 && rbPurge.json?.status === 'purged' && rbGone === 0,
  `members ${rbMember.map((r) => r.status).join('/')}, purge live ${rbPurgeLive.json?.status}, recycle ${rbRecycle.json?.status}, member sees ${rbVisibleMember.json?.length}, rsvp write ${rbRsvpWrite.status}, restore ${rbRestore.json?.status}, purge ${rbPurge.json?.status}, left ${rbGone}`)

const AM1 = psql(`insert into public.artists (artist_name, is_active) values ('Fixture Merge Source', false) returning id`).split('\n')[0]
const AM2 = psql(`insert into public.artists (artist_name, is_active) values ('Fixture Merge Target', false) returning id`).split('\n')[0]
const AMS = psql(`insert into public.shows (title, date_time, venue, time_local) values ('Merge Fixture Show', now() + interval '9 days', 'V', '20:00') returning id`).split('\n')[0]
psql(`insert into public.show_lineup (show_id, artist_id, billed_name, billing, slot) values ('${AMS}', '${AM1}', 'Fixture Merge Source', 'Headliner', 1)`)
const amMember = await Promise.all([rpc('admin_artist_merge_preview', { p_source: AM1, p_target: AM2 }, uM.token),
  rpc('admin_merge_artists', { p_source: AM1, p_target: AM2, p_expected: 'x', p_resolution: {} }, uM.token),
  rpc('admin_merge_artists', { p_source: AM1, p_target: AM2, p_expected: 'x', p_resolution: {} }, undefined)])
const amPreview = await rpc('admin_artist_merge_preview', { p_source: AM1, p_target: AM2 }, T)
const amStale = await rpc('admin_merge_artists', { p_source: AM1, p_target: AM2, p_expected: '0'.repeat(32), p_resolution: {} }, T)
const amSelf = await rpc('admin_merge_artists', { p_source: AM1, p_target: AM1, p_expected: '0'.repeat(32), p_resolution: {} }, T)
const amMerge = await rpc('admin_merge_artists', { p_source: AM1, p_target: AM2, p_expected: amPreview.json?.digest, p_resolution: {} }, T)
const amAfter = one(`select (select count(*) from public.artists where id = '${AM1}') as src, (select count(*) from public.show_lineup where show_id = '${AMS}' and artist_id = '${AM2}') as moved`)
rec('LR-148', 'artist merge through the Data API: administrators only, a stale digest or the same artist twice is refused and changes nothing, a confirmed merge moves the lineup entry to the surviving artist and removes the source',
  amMember.every((r) => r.status >= 400) && amPreview.status === 200 && typeof amPreview.json?.digest === 'string' && amStale.json?.status === 'stale' && amSelf.json?.status === 'invalid' &&
  amMerge.json?.status === 'merged' && Number(amAfter.src) === 0 && Number(amAfter.moved) === 1,
  `non-admin ${amMember.map((r) => r.status).join('/')}, preview ${amPreview.status}, stale ${amStale.json?.status}, self ${amSelf.json?.status}, merge ${amMerge.json?.status}, source left ${amAfter.src}, moved ${amAfter.moved}`)

const exAdminId = userByEmail(emAdmin).id
const exAll = await rpc('admin_audit_log', {}, T)
const exHidden = await rpc('admin_audit_log', { p_filter: { exclude_actors: [exAdminId] } }, T)
const exBad = await rpc('admin_audit_log', { p_filter: { exclude_actors: ['not-an-id'] } }, T)
const exMember = await rpc('admin_audit_log', { p_filter: { exclude_actors: [exAdminId] } }, uM.token)
const exActors = (r) => (r.json?.events ?? []).map((e) => e.actor_id)
rec('LR-149', 'audit actor filter: excludes the named people only, still administrator-only, a malformed id is refused, and the log is not changed by filtering',
  exAll.status === 200 && exActors(exAll).includes(exAdminId) && exHidden.status === 200 && !exActors(exHidden).includes(exAdminId) && exBad.status >= 400 && exMember.status >= 400,
  `all ${exActors(exAll).length}, filtered ${exActors(exHidden).length}, bad ${exBad.status}, member ${exMember.status}`)

// Deleting a show you added (FT-0058, MIG-088), as real accounts through the Data API.
const sdAdd = (token, title) => rest('/shows', { method: 'POST', token, headers: { Prefer: 'return=representation' }, body: { title, date_time: new Date(Date.now() + 20 * 864e5).toISOString(), venue: 'V', time_local: '20:00' } })
const sdA = (await sdAdd(siA.token, 'Self Delete Fixture A')).json?.[0]?.id
const sdB = (await sdAdd(siA.token, 'Self Delete Fixture B')).json?.[0]?.id
const sdC = (await sdAdd(siA.token, 'Self Delete Fixture C')).json?.[0]?.id
const sdCreator = psql(`select created_by from private.show_creators where show_id = '${sdA}'`).split('\n')[0]
const sdExposed = await rest(`/shows?id=eq.${sdA}&select=*`, { token: siA.token })
const sdTableRead = await rest('/show_creators?select=*', { token: siA.token })
const sdAnon = await rpc('delete_my_show', { p_show_id: sdA }, undefined)
const sdOther = await rpc('delete_my_show', { p_show_id: sdA }, uM.token)
const sdWindows = await Promise.all([rpc('my_show_self_delete_windows', { p_show_ids: [sdA, sdB, sdC] }, siA.token), rpc('my_show_self_delete_windows', { p_show_ids: [sdA, sdB, sdC] }, uM.token), rpc('my_show_self_delete_windows', { p_show_ids: [sdA] }, undefined)])
await setRsvp(uM.token, sdB, 'going')
const sdBlocked = await rpc('delete_my_show', { p_show_id: sdB }, siA.token)
psql(`update private.show_creators set registered_at = now() - interval '61 minutes' where show_id = '${sdC}'`)
const sdOld = await rpc('delete_my_show', { p_show_id: sdC }, siA.token)
const sdDone = await rpc('delete_my_show', { p_show_id: sdA }, siA.token)
const sdAgain = await rpc('delete_my_show', { p_show_id: sdA }, siA.token)
const sdRow = one(`select recycled_by = '${sdCreator}' as by_creator, recycled_at is not null as recycled from public.shows where id = '${sdA}'`)
const sdSeen = await rest(`/shows?id=eq.${sdA}&select=id`, { token: uM.token })
const sdLate = await setRsvp(uM.token, sdA, 'going')
const sdPurge = await rpc('purge_recycled_shows', { p_ids: [sdA] }, siA.token)
const sdRestore = await rpc('restore_recycled_shows', { p_ids: [sdA] }, T)
const sdAdminOld = await rpc('recycle_shows', { p_ids: [sdC], p_note: null }, T)
const sdAdminBlocked = await rpc('recycle_shows', { p_ids: [sdB], p_note: null }, T)
const sdAudit = one(`select count(*)::int c from private.audit_changes c join private.audit_events e on e.id = c.event_id where c.entity_id = '${sdA}' and c.changes ? 'recycled' and e.actor_id = '${sdCreator}' and e.actor_kind = 'member'`)
rec('LR-150', 'deleting a show you added through the Data API: the creator comes from the session, is not readable by anyone, a signed-out caller and another member are refused, a record by another member or 61 minutes block it, it is only a move to the recycling bin that an administrator restores, and an administrator can still delete the shows it refused',
  sdA && sdB && sdC && sdCreator === siA.id && !JSON.stringify(sdExposed.json).includes(sdCreator) && sdTableRead.status >= 400 &&
  sdAnon.status >= 400 && sdOther.json?.reason === 'not_creator' &&
  sdWindows[0].json?.length === 3 && sdWindows[1].json?.length === 0 && sdWindows[2].status >= 400 &&
  sdBlocked.json?.reason === 'others_have_data' && sdOld.json?.reason === 'too_old' &&
  sdDone.json?.status === 'recycled' && sdAgain.json?.reason === 'not_found' && sdRow.by_creator === true && sdRow.recycled === true &&
  sdSeen.json?.length === 0 && sdLate.status >= 400 && sdPurge.status >= 400 && sdRestore.json?.status === 'restored' &&
  sdAdminOld.json?.status === 'recycled' && sdAdminBlocked.json?.status === 'recycled' && sdAudit.c === 1,
  `creator ${sdCreator === siA.id}, exposed ${JSON.stringify(sdExposed.json).includes(sdCreator ?? 'none')}, table ${sdTableRead.status}, anon ${sdAnon.status}, other ${sdOther.json?.reason}, windows ${sdWindows.map((r) => r.json?.length ?? r.status)}, blocked ${sdBlocked.json?.reason}, old ${sdOld.json?.reason}, done ${sdDone.json?.status}, again ${sdAgain.json?.reason}, row ${JSON.stringify(sdRow)}, member sees ${sdSeen.json?.length}, late rsvp ${sdLate.status}, purge ${sdPurge.status}, restore ${sdRestore.json?.status}, admin ${sdAdminOld.json?.status}/${sdAdminBlocked.json?.status}, audit ${sdAudit.c}`)

// The Journal's private photo store with the real Storage service (V2.3.0, MIG-135 to MIG-137).
const invited = async (email, pass = password()) => { const token = rand(16); addInvitation(email, token); const { signIn: s } = await provision(email, { token, pass }); return { token: s.token, id: s.id } }
const { journalStore } = await import('./journal-store.mjs')
await journalStore({ rec, psql, rows, auth, rest, rpc, API, PUB, SEC, admin: T,
  invited })
// Studio's ticket stubs and dream festivals (V2.3.5).
const { studioStore } = await import('./studio-store.mjs')
await studioStore({ rec, psql, rows, rest, rpc, API, PUB, admin: T, invited })

// Permissions for members and corrections (V2.3.6).
const { delegatedAdministration } = await import('./delegated-administration.mjs')
await delegatedAdministration({ rec, psql, psqlAsync, rows, rest, rpc, admin: T, invited, signIn, password })

// Suspended members, planned deletions, appeals and sign-in methods (V2.3.7).
const { heldAccounts } = await import('./held-accounts.mjs')
await heldAccounts({ rec, psql, one, auth, http, rest, rpc, API, PUB, SEC, PORT: PORT_BASE + 8, rand, sha, password, signIn, pause, addInvitation, admin: T, invited, mailLink, clearMail })

// Everything the Data API offers, asked for by someone who may not have it. Last, because it needs the rows the checks above leave behind.
const { authorizationSweep } = await import('./authorization-sweep.mjs')
await authorizationSweep({ rec, rows, rest, rpc, member: uM })

// (d) bookkeeping
rec('LR-43', 'the policy row and its audit never diverge after all of the above', mode().revision === rows('select max(revision)::int m from private.registration_policy_audit')[0].m, `revision ${mode().revision}`)

const fails = results.filter((r) => r.status === 'FAIL').length
console.log(`\n${results.length - fails} passed, ${fails} failed`)
process.exit(fails ? 1 : 0)
