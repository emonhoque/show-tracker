// Generates the SQL body that loads the plan: explicit column lists, JSON per table, inside the caller's transaction.
// The script text is deterministic, so its digest is evidence that two runs loaded the same thing. Verification is NOT in
// the script: runLoad runs verifyImport (the single implementation) in the same session before it commits.
import { createHash } from 'node:crypto'
import { TARGET_LOAD_ORDER } from './transform.mjs'

// Columns written per table. A target NOT NULL column without a default that is missing from this list (and is not set
// by a trigger) is a schema drift the preflight stops on.
export const LOAD_COLUMNS = {
  venues: ['id', 'name', 'city', 'address', 'image_url'],
  artists: ['id', 'artist_name', 'spotify_id', 'spotify_url', 'image_url', 'genres', 'popularity', 'followers_count', 'last_checked', 'created_at', 'created_by', 'is_active', 'disambiguation'],
  shows: ['id', 'title', 'date_time', 'venue', 'ticket_url', 'notes', 'created_at', 'time_local', 'city', 'spotify_url', 'apple_music_url', 'google_photos_url', 'poster_url', 'show_artists', 'ticket_provider', 'series_id', 'venue_id'],
  show_lineup: ['id', 'show_id', 'slot', 'billed_name', 'billing', 'artist_id', 'added_revision'],
  releases: ['id', 'artist_id', 'spotify_id', 'name', 'release_type', 'release_date', 'spotify_url', 'image_url', 'total_tracks', 'external_urls', 'created_at', 'artists'],
  secret_badge_definitions: ['id', 'key', 'spotify_id', 'name', 'description', 'image_url', 'created_at', 'scope'],
  rsvps: ['id', 'show_id', 'name', 'status', 'updated_at', 'user_id'],
  show_costs: ['id', 'show_id', 'legacy_user_name', 'user_id', 'category', 'amount_minor', 'currency', 'note', 'created_at', 'updated_at'],
  merch_items: ['id', 'legacy_user_name', 'user_id', 'artist_name', 'artist_id', 'show_id', 'name', 'category', 'variant', 'quantity', 'condition', 'purchase_date', 'purchase_price_minor', 'currency', 'purchase_source', 'is_signed', 'is_limited_edition', 'is_custom', 'notes', 'created_at', 'updated_at'],
  merch_item_images: ['id', 'merch_item_id', 'image_url', 'display_order', 'created_at'],
  user_artists: ['id', 'legacy_user_name', 'user_id', 'artist_id', 'added_at'],
  discord_user_mapping: ['discord_user_id', 'user_name', 'discord_username', 'discord_guild_id', 'created_at', 'updated_at'],
  discord_rsvps: ['show_id', 'discord_user_id', 'discord_guild_id', 'discord_channel_id', 'discord_message_id', 'status', 'updated_at', 'created_at'],
  discord_artist_follows: ['id', 'guild_id', 'channel_id', 'artist_id', 'latest_posted_release_spotify_id', 'latest_posted_release_date', 'is_paused', 'notify_types', 'inserted_at'],
  discord_release_posts: ['id', 'guild_id', 'channel_id', 'release_spotify_id', 'release_id', 'posted_at'],
  discord_annual_posts: ['id', 'event_key', 'event_year', 'guild_id', 'channel_id', 'posted_at'],
  presale_guild_settings: ['guild_id', 'role_id', 'timezone', 'configured_by', 'created_at', 'updated_at'],
  presale_reminders: ['id', 'code', 'guild_id', 'channel_id', 'created_by', 'description', 'remind_at', 'timezone', 'role_id', 'status', 'attempts', 'next_attempt_at', 'claimed_at', 'sent_at', 'last_error', 'created_at', 'announcement_message_id', 'event_at', 'presale_code', 'display_id'],
  presale_reminder_subscribers: ['reminder_id', 'user_id', 'subscribed_at'],
}

// Columns a trigger fills in (never loaded by this importer).
export const TRIGGER_ASSIGNED = { artists: ['slug'], shows: ['slug'], venues: ['slug', 'stamp_design'] }

// Triggers disabled for the load, and why. Everything else on a written table must be in TRIGGER_KEEP or preflight stops.
export const TRIGGER_DISABLE = [
  { table: 'artists', name: 'trigger_auto_follow_artist', why: 'would create a Discord follow row for every tracked artist (the V1 follows are carried instead)' },
  { table: 'discord_rsvps', name: 'sync_discord_rsvp_insert_update', why: 'RSVP sync is retired (MIG-054); disabled as defence in depth' },
  { table: 'discord_rsvps', name: 'sync_discord_rsvp_delete', why: 'RSVP sync is retired (MIG-054); disabled as defence in depth' },
]
export const TRIGGER_KEEP = [
  ['artists', 'artists_clear_platform_absent'], ['artists', 'artists_guard_spotify_identity'], ['artists', 'audit_delete'], ['artists', 'audit_write'], ['artists', 'badge_input_changed'], ['artists', 'zz_entity_slug'],
  ['merch_items', 'badge_input_changed'], ['merch_items', 'update_merch_items_updated_at'],
  ['presale_reminders', 'presale_reminders_assign_display_id'],
  ['rsvps', 'badge_input_changed'], ['rsvps', 'rsvps_clear_guests'],
  ['secret_badge_definitions', 'audit_delete'], ['secret_badge_definitions', 'audit_write'], ['secret_badge_definitions', 'badge_input_changed'],
  ['secret_badge_definitions', 'secret_badge_lifecycle'], ['secret_badge_definitions', 'secret_badge_revocation'],
  ['show_costs', 'stamp_show_cost_created'], ['show_costs', 'update_show_costs_updated_at'], ['show_costs', 'badge_input_changed'],
  ['show_lineup', 'audit_lineup'], ['show_lineup', 'badge_input_changed'], ['show_lineup', 'show_lineup_carry_attendance'],
  ['shows', 'audit_delete'], ['shows', 'audit_write'], ['shows', 'badge_input_changed'], ['shows', 'zz_entity_slug'],
  ['shows', 'shows_release_presales'], ['shows', 'shows_sync_announcement_job'],
  // Show recycling bin (MIG-077). The importer only inserts live shows and writes children of shows in the same transaction, so the
  // refuse-recycled-show checks pass (recycled_at is null); the removal guard and the recycle/restore sync never fire on an insert.
  ['shows', 'shows_guard_removal'], ['shows', 'shows_sync_recycling'],
  // The id of a record a form creates (MIG-172): only for a member's own session with a key; the importer has neither, so its ids stay.
  ['shows', 'aa_created_once'], ['venues', 'aa_created_once'], ['merch_items', 'aa_created_once'],
  // The list of unused pictures (MIG-174): written when a picture is removed or replaced; an insert lists nothing.
  ['merch_item_images', 'merch_item_images_list_unused'],
  // Who added a show (MIG-088): records a creator only for a member's own session; the importer has none, so it records nothing.
  ['shows', 'shows_record_creator'],
  // Lengths and formats of what a signed-in person writes (MIG-160): the importer has no session, so older values pass as they are.
  ['shows', 'shows_field_rules'], ['merch_items', 'merch_items_field_rules'], ['merch_item_images', 'merch_item_images_field_rules'], ['show_costs', 'show_costs_field_rules'],
  // How much a member adds (MIG-163): counts only for a signed-in member who is no administrator; the importer has none, so it counts nothing.
  ['shows', 'shows_count_new'], ['artists', 'artists_count_new'], ['venues', 'venues_count_new'],
  // Venue time zone (MIG-090): validates a zone name when one is set; the importer never writes one.
  ['venues', 'venues_time_zone_valid'],
  ['venues', 'venues_time_zone_guarded'],
  ['rsvps', 'rsvps_refuse_recycled_show'], ['show_costs', 'show_costs_refuse_recycled_show'], ['show_lineup', 'show_lineup_refuse_recycled_show'], ['merch_items', 'merch_items_refuse_recycled_show'],
  // Records a start, venue or city change of an upcoming show into the notification outbox. After UPDATE only, so the importer's inserts never fire it.
  ['shows', 'shows_record_change'],
  // Who may change the group of an existing show (MIG-143): before UPDATE OF series_id only, so the importer's inserts never fire it.
  ['shows', 'shows_group_administrators'],
  // Postponed and cancelled shows (FT-0293): fires on a change of status only, and the import never writes one.
  ['shows', 'shows_sync_lifecycle'],
  ['venues', 'audit_delete'], ['venues', 'audit_write'], ['venues', 'badge_input_changed'], ['venues', 'venues_assign_stamp'], ['venues', 'zz_entity_slug'],
  ['user_artists', 'badge_input_changed'], ['user_badges', 'badge_input_changed'], ['user_badges', 'refuse_revoked_secret_award'], ['user_badges', 'stamp_secret_first_award'],
  ['legacy_identities', 'badge_input_changed'],
]

const q = (s) => `'${String(s).replace(/'/g, "''")}'`

function jsonLiteral(rows, columns) {
  const slim = rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c] === undefined ? null : r[c]])))
  const body = JSON.stringify(slim)
  let tag = `imp${createHash('sha256').update(body).digest('hex').slice(0, 10)}`
  while (body.includes(`$${tag}$`)) tag += 'x'
  return `$${tag}$${body}$${tag}$`
}

// Every table the import writes or that must stay empty. Locked for the duration of the load transaction.
export const GUARDED_TABLES = [...TARGET_LOAD_ORDER, 'user_badges', 'legacy_identities']

/**
 * The statements that open the load transaction's guard: settings, then a lock on every guarded table. SHARE ROW EXCLUSIVE
 * conflicts with itself and with every writer, so a second importer (or any writer) waits and then re-reads a state that
 * includes the first one's commit. The order is fixed, so two importers cannot deadlock each other.
 */
export function transactionGuard() {
  return [
    "set local lock_timeout = '15s';",
    "set local statement_timeout = '10min';",
    "set local timezone = 'UTC';",
    `lock table ${GUARDED_TABLES.map((t) => `public.${t}`).join(', ')} in share row exclusive mode;`,
  ].join('\n')
}

/**
 * The load BODY: statements only, no transaction control. The caller (runLoad) opens the transaction, takes the guard,
 * re-checks the target, runs this body, runs the mandatory verification in the same session and then commits or rolls back.
 *
 * The digest identifies the deterministic LOAD CONTENT only: it is computed over the script carrying the content label (pipeline,
 * snapshot, plan). The script that runs may carry an attempt-specific label (`attemptLabel`: the content label plus an attempt id).
 * That is execution metadata: it never changes the digest, and it is what lets a run recognise its own audit event and no other.
 * @param {{ target: object, report: object }} plan
 * @param {{ label: string, attemptLabel?: string, failAfterTable?: string }} options
 * @returns {{ sql: string, digest: string }}
 */
export function buildLoadScript(plan, { label, attemptLabel = label, failAfterTable = null }) {
  const out = []
  const add = (s) => out.push(s)
  const auditStatement = (auditLabel) => `select private.audit_begin_import(${q(auditLabel)});`
  add('-- Show Tracker V1 import body: generated, deterministic. Runs inside the caller\'s transaction; verified before commit.')
  add(auditStatement(label)) // the only execution-specific line; index 1
  // A listed trigger may be gone (the auto-follow trigger is dropped by 20261217140200), so each switch is conditional.
  const toggle = (t, state) => `do $$ begin if exists (select 1 from pg_trigger where tgrelid = 'public.${t.table}'::regclass and tgname = '${t.name}') then alter table public.${t.table} ${state} trigger ${t.name}; end if; end $$;`
  for (const t of TRIGGER_DISABLE) add(toggle(t, 'disable'))
  for (const table of TARGET_LOAD_ORDER) {
    const rows = plan.target[table]
    if (!rows.length) continue
    const cols = LOAD_COLUMNS[table]
    add(`-- ${table}: ${rows.length} rows`)
    add(`insert into public.${table} (${cols.join(', ')}) select ${cols.join(', ')} from jsonb_populate_recordset(null::public.${table}, ${jsonLiteral(rows, cols)}::jsonb);`)
    if (failAfterTable === table) add(`do $$ begin raise exception 'injected failure after ${table}' using errcode = 'P0001'; end $$;`)
  }
  for (const t of TRIGGER_DISABLE) add(toggle(t, 'enable'))
  add('select private.sync_billing_entry_ids();')
  add('select private.seed_legacy_identities();')
  const contentSql = out.join('\n') + '\n'
  const sql = attemptLabel === label ? contentSql : [out[0], auditStatement(attemptLabel), ...out.slice(2)].join('\n') + '\n'
  return { sql, digest: createHash('sha256').update(contentSql).digest('hex') }
}
