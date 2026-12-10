// Generates the ONE SQL script that loads the plan: a single transaction, explicit column lists, JSON per table.
// The script text is deterministic, so its digest is evidence that two runs loaded the same thing. The script verifies
// itself before it commits and raises on any mismatch, so a partial import can never become visible.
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
export const TRIGGER_ASSIGNED = { artists: ['slug'], shows: ['slug'], venues: ['slug'] }

// Triggers disabled for the load, and why. Everything else on a written table must be in TRIGGER_KEEP or preflight stops.
export const TRIGGER_DISABLE = [
  { table: 'artists', name: 'trigger_auto_follow_artist', why: 'would create a Discord follow row for every tracked artist (the V1 follows are carried instead)' },
  { table: 'discord_rsvps', name: 'sync_discord_rsvp_insert_update', why: 'RSVP sync is retired (MIG-054); disabled as defence in depth' },
  { table: 'discord_rsvps', name: 'sync_discord_rsvp_delete', why: 'RSVP sync is retired (MIG-054); disabled as defence in depth' },
]
export const TRIGGER_KEEP = [
  ['artists', 'artists_guard_spotify_identity'], ['artists', 'audit_delete'], ['artists', 'audit_write'], ['artists', 'badge_input_changed'], ['artists', 'zz_entity_slug'],
  ['merch_items', 'badge_input_changed'], ['merch_items', 'update_merch_items_updated_at'],
  ['presale_reminders', 'presale_reminders_assign_display_id'],
  ['rsvps', 'badge_input_changed'],
  ['secret_badge_definitions', 'audit_delete'], ['secret_badge_definitions', 'audit_write'], ['secret_badge_definitions', 'badge_input_changed'],
  ['secret_badge_definitions', 'secret_badge_lifecycle'], ['secret_badge_definitions', 'secret_badge_revocation'],
  ['show_costs', 'stamp_show_cost_created'], ['show_costs', 'update_show_costs_updated_at'], ['show_costs', 'badge_input_changed'],
  ['show_lineup', 'audit_lineup'], ['show_lineup', 'badge_input_changed'], ['show_lineup', 'show_lineup_carry_attendance'],
  ['shows', 'audit_delete'], ['shows', 'audit_write'], ['shows', 'badge_input_changed'], ['shows', 'zz_entity_slug'],
  ['venues', 'audit_delete'], ['venues', 'audit_write'], ['venues', 'badge_input_changed'], ['venues', 'zz_entity_slug'],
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

/**
 * @param {{ target: object, report: object }} plan
 * @param {{ label: string, mode: 'commit'|'rollback', failAfterTable?: string }} options
 * @returns {{ sql: string, digest: string }}
 */
export function buildLoadScript(plan, { label, mode = 'rollback', failAfterTable = null }) {
  if (!['commit', 'rollback'].includes(mode)) throw new Error('mode must be commit or rollback')
  const out = []
  const add = (s) => out.push(s)
  add('-- Show Tracker V1 import: generated, deterministic. One transaction; verifies itself; raises on any mismatch.')
  add('begin;')
  add("set local lock_timeout = '15s';")
  add("set local statement_timeout = '10min';")
  add("set local timezone = 'UTC';")
  add(`select private.audit_begin_import(${q(label)});`)
  for (const t of TRIGGER_DISABLE) add(`alter table public.${t.table} disable trigger ${t.name};`)
  for (const table of TARGET_LOAD_ORDER) {
    const rows = plan.target[table]
    if (!rows.length) continue
    const cols = LOAD_COLUMNS[table]
    add(`-- ${table}: ${rows.length} rows`)
    add(`insert into public.${table} (${cols.join(', ')}) select ${cols.join(', ')} from jsonb_populate_recordset(null::public.${table}, ${jsonLiteral(rows, cols)}::jsonb);`)
    if (failAfterTable === table) add(`do $$ begin raise exception 'injected failure after ${table}' using errcode = 'P0001'; end $$;`)
  }
  for (const t of TRIGGER_DISABLE) add(`alter table public.${t.table} enable trigger ${t.name};`)
  add('select private.sync_billing_entry_ids();')
  add('select private.seed_legacy_identities();')

  // Self-verification inside the transaction: any difference raises and the whole load rolls back.
  const expected = Object.fromEntries(TARGET_LOAD_ORDER.map((t) => [t, plan.target[t].length]))
  add(`do $verify$
declare
  v_expected jsonb := ${q(JSON.stringify(expected))}::jsonb;
  v_table text; v_want int; v_got int;
begin
  for v_table, v_want in select key, value::int from jsonb_each_text(v_expected) loop
    execute format('select count(*)::int from public.%I', v_table) into v_got;
    if v_got <> v_want then raise exception 'row count mismatch in %: expected %, found %', v_table, v_want, v_got using errcode = 'P0001'; end if;
  end loop;
  if (select count(*) from public.user_badges) <> 0 then raise exception 'user_badges must stay empty (V1 awards are not imported)' using errcode = 'P0001'; end if;
  if exists (select 1 from public.discord_artist_follows where guild_id is null or channel_id is null) then
    raise exception 'a placeholder Discord follow exists (auto-follow trigger fired)' using errcode = 'P0001'; end if;
  if exists (select 1 from public.shows s where s.venue_id is null and ${q(plan.report.summary.venues.showsWithoutVenueIdentity)}::int = 0) then
    raise exception 'a show has no venue identity but the plan linked every show' using errcode = 'P0001'; end if;
end
$verify$;`)
  add(`select '@@IMPORT-EVIDENCE@@' || json_build_object('label', ${q(label)}, 'mode', ${q(mode)}, 'counts', ${q(JSON.stringify(expected))}::json,
  'legacy_identities', (select count(*) from public.legacy_identities), 'show_lineup', (select count(*) from public.show_lineup),
  'audit_import_events', (select count(*) from private.audit_events where actor_kind = 'migration' and summary ->> 'label' = ${q(label)}))::text;`)
  add(mode === 'commit' ? 'commit;' : 'rollback;')
  const sql = out.join('\n') + '\n'
  return { sql, digest: createHash('sha256').update(sql).digest('hex') }
}
