// A SYNTHETIC V1 snapshot, written in the same shape as the real one (schema.sql, data.sql in pg_dump COPY text format,
// MANIFEST.sha256). Names, ids and venues are invented. Nothing here is, or is derived from, real member data.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SOURCE_TABLES } from '../../../scripts/lib/v1-import/source-contract.mjs'

export const SP = {
  trackedOne: 'AAAAAAAAAAAAAAAAAAAAA1', trackedTwo: 'AAAAAAAAAAAAAAAAAAAAA2',
  untracked: 'BBBBBBBBBBBBBBBBBBBBB1', untrackedLater: 'BBBBBBBBBBBBBBBBBBBBB2', malformed: 'short',
}
const U = (n, k = 0) => `${String(n).padStart(8, '0')}-0000-4000-8000-${String(k).padStart(12, '0')}`
export const IDS = {
  artist1: U(1, 1), artist2: U(1, 2), show: (n) => U(2, n), merch: U(3, 1), image: (n) => U(4, n), release: (n) => U(5, n),
  cost: (n) => U(6, n), follow: (n) => U(7, n), post: (n) => U(8, n), reminder: (n) => U(9, n), def: (n) => U(10, n), annual: U(11, 1),
}
const TS = (d) => `${d}+00`

const PG_TYPE = { uuid: 'uuid', text: 'text', int: 'integer', bool: 'boolean', timestamptz: 'timestamp with time zone', date: 'date', jsonb: 'jsonb', 'text[]': 'text[]' }

export function defaultRows() {
  const showArtists = (list) => list
  return {
    artists: [
      { id: IDS.artist1, artist_name: 'Tracked One', spotify_id: SP.trackedOne, spotify_url: `https://open.spotify.com/artist/${SP.trackedOne}`, image_url: 'https://i.scdn.co/image/synthetic1', genres: ['indie', 'synth pop'], popularity: 40, followers_count: 1000, last_checked: TS('2026-11-01 10:00:00'), created_at: TS('2025-01-01 10:00:00'), created_by: 'Alex', is_active: true },
      { id: IDS.artist2, artist_name: 'Tracked Two', spotify_id: SP.trackedTwo, spotify_url: null, image_url: null, genres: [], popularity: null, followers_count: null, last_checked: null, created_at: TS('2025-02-01 10:00:00'), created_by: null, is_active: false },
    ],
    shows: [
      { id: IDS.show(1), title: 'Synthetic Night One', date_time: TS('2025-03-01 01:00:00.123456'), venue: 'The  Hall', ticket_url: 'https://tickets.example.test/1', notes: 'line one\nline two\ttabbed \\ backslash', created_at: TS('2025-01-10 12:00:00'), time_local: '20:00', city: 'Testville', spotify_url: null, apple_music_url: null, google_photos_url: null, poster_url: 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/posters/one.jpg',
        show_artists: showArtists([{ artist: 'Tracked One', position: 'Headliner', spotify_id: SP.trackedOne, spotify_url: '', image_url: 'https://i.scdn.co/image/synthetic1' }, { artist: 'Untracked Act', position: 'Support', spotify_id: SP.untracked, spotify_url: '', image_url: 'https://i.scdn.co/image/synthetic2' }, { artist: 'Local Band', position: 'Local', spotify_id: '', spotify_url: '' }]) },
      { id: IDS.show(2), title: 'Synthetic Night Two', date_time: TS('2025-06-01 01:00:00'), venue: 'the hall', ticket_url: null, notes: null, created_at: TS('2025-04-10 12:00:00'), time_local: '20:00', city: 'testville', spotify_url: null, apple_music_url: null, google_photos_url: null, poster_url: null,
        show_artists: [{ artist: 'Untracked Act Renamed', position: 'Headliner', spotify_id: SP.untracked }, { artist: 'Tracked Two', position: 'Support', spotify_id: SP.trackedTwo }, { artist: 'Tracked One', position: 'Support' /* no Spotify id: a B-91 candidate */ }] },
      { id: IDS.show(3), title: 'Same Hall, Other City', date_time: TS('2026-01-01 01:00:00'), venue: 'The Hall', ticket_url: null, notes: null, created_at: TS('2025-11-10 12:00:00'), time_local: '19:30', city: 'Otherburg', spotify_url: null, apple_music_url: null, google_photos_url: null, poster_url: null,
        show_artists: [{ artist: 'Repeated', position: 'Headliner' }, { artist: 'Repeated', position: 'Support' }, 'not an object', { artist: '  ', position: 'Support' }, { artist: 'Odd Position', position: 'Opener', spotify_id: SP.malformed }] },
      { id: IDS.show(4), title: 'Secret Show', date_time: TS('2027-05-01 01:00:00'), venue: 'TBA', ticket_url: null, notes: null, created_at: TS('2026-11-10 12:00:00'), time_local: '20:00', city: 'Testville', spotify_url: null, apple_music_url: null, google_photos_url: null, poster_url: null, show_artists: [] },
    ],
    rsvps: [
      { show_id: IDS.show(1), name: 'Alex', status: 'going', updated_at: TS('2025-02-01 10:00:00') },
      { show_id: IDS.show(1), name: 'alex', status: 'maybe', updated_at: TS('2025-02-02 10:00:00') },
      { show_id: IDS.show(1), name: 'Sam', status: 'going', updated_at: TS('2025-02-03 10:00:00') },
      { show_id: IDS.show(2), name: 'Alex', status: 'going', updated_at: TS('2025-05-01 10:00:00') },
      { show_id: IDS.show(3), name: 'Sam', status: 'not_going', updated_at: TS('2025-12-01 10:00:00') },
      { show_id: IDS.show(1), name: 'Discord: Dana (123456789012345000)', status: 'going', updated_at: TS('2025-02-04 10:00:00') },
    ],
    show_costs: [
      { id: IDS.cost(1), show_id: IDS.show(1), user_id: 'Alex', category: 'ticket', amount_minor: 5000, currency: 'USD', note: null, created_at: TS('2025-02-05 10:00:00'), updated_at: TS('2025-02-05 10:00:00') },
      { id: IDS.cost(2), show_id: IDS.show(1), user_id: 'Alex', category: 'merch', amount_minor: 3500, currency: 'USD', note: 'shirt', created_at: TS('2025-03-02 10:00:00'), updated_at: TS('2025-03-02 10:00:00') },
    ],
    merch_items: [
      { id: IDS.merch, user_id: 'Alex', artist_name: 'Tracked One', artist_id: IDS.artist1, show_id: IDS.show(1), name: 'Tour shirt', category: 'shirt', variant: 'L', quantity: 1, condition: 'new', purchase_date: '2025-03-01', purchase_price_minor: 3500, currency: 'USD', purchase_source: 'concert', is_signed: false, is_limited_edition: false, is_custom: false, notes: null, created_at: TS('2025-03-02 10:00:00'), updated_at: TS('2025-03-02 10:00:00') },
    ],
    merch_item_images: [
      { id: IDS.image(1), merch_item_id: IDS.merch, image_url: 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/merch/shirt-front.jpg', display_order: 0, created_at: TS('2025-03-02 10:00:00') },
      { id: IDS.image(2), merch_item_id: IDS.merch, image_url: 'https://dorosdstv5ifoevu.public.blob.vercel-storage.com/merch/shirt-back.jpg', display_order: 1, created_at: TS('2025-03-02 10:00:00') },
    ],
    user_artists: [],
    releases: [
      { id: IDS.release(1), artist_id: IDS.artist1, spotify_id: 'REL1AAAAAAAAAAAAAAAAAA', name: 'First Album', release_type: 'album', release_date: '2025-01-15', spotify_url: 'https://open.spotify.com/album/REL1', image_url: null, total_tracks: 10, external_urls: { spotify: 'https://open.spotify.com/album/REL1' }, created_at: TS('2025-01-16 10:00:00'), artists: [{ id: SP.trackedOne, name: 'Tracked One' }] },
    ],
    secret_badge_definitions: [
      { id: IDS.def(1), key: 'secret_synthetic_fan', spotify_id: SP.trackedOne, name: 'Synthetic Fan', description: 'Seen at a synthetic show', image_url: null, created_at: TS('2025-01-20 10:00:00'), scope: 'lifetime' },
    ],
    user_badges: [
      { user_id: 'Alex', badge_key: 'first_show', unlocked_at: TS('2025-03-01 10:00:00'), metadata: null, scope_year: null },
      { user_id: 'Alex', badge_key: 'artist_seen:AAAAAAAAAAAAAAAAAAAAA1', unlocked_at: TS('2025-03-01 10:00:00'), metadata: { retired: true }, scope_year: null },
    ],
    discord_user_mapping: [
      { discord_user_id: '123456789012345000', user_name: 'Dana', discord_username: 'dana_synthetic', discord_guild_id: '900000000000000001', created_at: TS('2025-01-02 10:00:00'), updated_at: TS('2025-01-02 10:00:00') },
    ],
    discord_rsvps: [
      { show_id: IDS.show(1), discord_user_id: '123456789012345000', discord_guild_id: '900000000000000001', discord_channel_id: '900000000000000002', discord_message_id: '900000000000000003', status: 'going', updated_at: TS('2025-02-04 10:00:00'), created_at: TS('2025-02-04 10:00:00') },
    ],
    discord_artist_follows: [
      { id: IDS.follow(1), guild_id: '900000000000000001', channel_id: '900000000000000002', artist_id: IDS.artist1, latest_posted_release_spotify_id: 'REL1AAAAAAAAAAAAAAAAAA', latest_posted_release_date: '2025-01-15', is_paused: false, notify_types: ['album', 'single'], inserted_at: TS('2025-01-03 10:00:00') },
    ],
    discord_release_posts: [
      { id: IDS.post(1), guild_id: '900000000000000001', channel_id: '900000000000000002', release_spotify_id: 'REL1AAAAAAAAAAAAAAAAAA', release_id: IDS.release(1), posted_at: TS('2025-01-16 11:00:00') },
    ],
    discord_annual_posts: [
      { id: IDS.annual, event_key: 'year_in_review', event_year: 2025, guild_id: '900000000000000001', channel_id: '900000000000000002', posted_at: TS('2025-12-31 10:00:00') },
    ],
    presale_guild_settings: [
      { guild_id: '900000000000000001', role_id: '900000000000000009', timezone: 'America/New_York', configured_by: 'Dana', created_at: TS('2025-01-04 10:00:00'), updated_at: TS('2025-01-04 10:00:00') },
    ],
    presale_reminders: [
      { id: IDS.reminder(1), code: 'abcdef01', guild_id: '900000000000000001', channel_id: '900000000000000002', created_by: 'Dana', description: 'Synthetic presale one', remind_at: TS('2025-04-01 10:00:00'), timezone: 'America/New_York', role_id: null, status: 'sent', attempts: 1, next_attempt_at: null, claimed_at: TS('2025-04-01 10:00:05'), sent_at: TS('2025-04-01 10:00:09'), last_error: null, created_at: TS('2025-03-01 10:00:00'), announcement_message_id: '900000000000000004', event_at: TS('2025-04-01 14:00:00'), presale_code: 'CODE1', display_id: 1 },
      { id: IDS.reminder(2), code: 'abcdef02', guild_id: '900000000000000001', channel_id: '900000000000000002', created_by: 'Dana', description: 'Synthetic presale two', remind_at: TS('2027-04-01 10:00:00'), timezone: 'America/New_York', role_id: null, status: 'pending', attempts: 0, next_attempt_at: null, claimed_at: null, sent_at: null, last_error: null, created_at: TS('2026-03-01 10:00:00'), announcement_message_id: null, event_at: TS('2027-04-01 14:00:00'), presale_code: null, display_id: 2 },
      { id: IDS.reminder(3), code: 'abcdef03', guild_id: '900000000000000001', channel_id: '900000000000000002', created_by: 'Dana', description: 'Synthetic presale three', remind_at: TS('2026-04-01 10:00:00'), timezone: 'America/New_York', role_id: null, status: 'sending', attempts: 1, next_attempt_at: null, claimed_at: TS('2026-04-01 10:00:05'), sent_at: null, last_error: null, created_at: TS('2026-03-01 10:00:00'), announcement_message_id: null, event_at: TS('2026-04-01 14:00:00'), presale_code: null, display_id: 3 },
    ],
    presale_reminder_subscribers: [
      { reminder_id: IDS.reminder(2), user_id: '123456789012345000', subscribed_at: TS('2026-03-02 10:00:00') },
    ],
  }
}

const SCHEMA_ENUMS = {
  cost_category: ['ticket', 'travel', 'merch', 'food_drink', 'lodging', 'parking', 'other'],
  merch_category: ['shirt', 'hoodie', 'vinyl', 'poster', 'hat', 'pin', 'other'],
  merch_condition: ['new', 'good', 'worn', 'sealed'],
  purchase_source: ['concert', 'online', 'resale', 'gift', 'other'],
}

const copyEscape = (v) => String(v).replace(/\\/g, '\\\\').replace(/\t/g, '\\t').replace(/\n/g, '\\n').replace(/\r/g, '\\r')

function pgValue(value, type) {
  if (value === null || value === undefined) return '\\N'
  if (type === 'bool') return value ? 't' : 'f'
  if (type === 'jsonb') return copyEscape(JSON.stringify(value))
  if (type === 'text[]') return copyEscape(`{${value.map((x) => `"${String(x).replace(/(["\\])/g, '\\$1')}"`).join(',')}}`)
  return copyEscape(value)
}

/**
 * @param {string} dir  directory to create (the snapshot root)
 * @param {{ rows?: object, extraColumn?: [string,string], extraTable?: boolean, enumValues?: object, authUser?: boolean, dropColumn?: [string,string], omitBlocks?: string[], truncate?: boolean }} options
 */
export function writeSyntheticSnapshot(dir, { rows = defaultRows(), extraColumn, extraTable, enumValues = {}, authUser, dropColumn, omitBlocks = [], truncate = false } = {}) {
  mkdirSync(join(dir, 'full-backup'), { recursive: true })
  mkdirSync(join(dir, 'profiling'), { recursive: true })
  const enums = { ...SCHEMA_ENUMS, ...enumValues }
  let schema = '-- synthetic schema\n'
  for (const [name, values] of Object.entries(enums)) schema += `CREATE TYPE "public"."${name}" AS ENUM (\n${values.map((v) => `    '${v}'`).join(',\n')}\n);\n\n`
  let data = '-- synthetic data\n'
  for (const [table, spec] of Object.entries(SOURCE_TABLES)) {
    let cols = Object.entries(spec.columns)
    if (dropColumn?.[0] === table) cols = cols.filter(([c]) => c !== dropColumn[1])
    const lines = cols.map(([c, t]) => `    "${c}" ${t.startsWith('enum:') ? `"public"."${t.slice(5)}"` : PG_TYPE[t]}`)
    if (extraColumn?.[0] === table) lines.push(`    "${extraColumn[1]}" "text"`)
    schema += `CREATE TABLE IF NOT EXISTS "public"."${table}" (\n${lines.join(',\n')}\n);\n\n`
    const list = rows[table] ?? []
    if (omitBlocks.includes(table)) continue
    data += `--\n-- Data for Name: ${table}; Type: TABLE DATA; Schema: public; Owner: postgres\n--\n\n`
    const names = [...cols.map(([c]) => c), ...(extraColumn?.[0] === table ? [extraColumn[1]] : [])]
    data += `COPY "public"."${table}" (${names.map((c) => `"${c}"`).join(', ')}) FROM stdin;\n`
    for (const row of list) data += names.map((c) => pgValue(row[c], spec.columns[c])).join('\t') + '\n'
    data += '\\.\n\n'
  }
  if (extraTable) schema += 'CREATE TABLE IF NOT EXISTS "public"."surprise" (\n    "id" "uuid"\n);\n\n'
  // The accepted export writes an (empty) block for every table, including the tables V1 is expected not to use.
  data += authUser ? 'COPY "auth"."users" ("id", "email") FROM stdin;\n00000000-0000-4000-8000-0000000000aa\tsynthetic@example.test\n\\.\n\n' : 'COPY "auth"."users" ("id", "email") FROM stdin;\n\\.\n\n'
  data += 'COPY "auth"."identities" ("provider_id") FROM stdin;\n\\.\n\nCOPY "storage"."objects" ("id") FROM stdin;\n\\.\n\n'
  if (!truncate) data += '--\n-- PostgreSQL database dump complete\n--\n'
  writeFileSync(join(dir, 'full-backup', 'schema.sql'), schema)
  writeFileSync(join(dir, 'full-backup', 'data.sql'), data)
  writeFileSync(join(dir, 'full-backup', 'roles.sql'), '-- synthetic\n')
  writeFileSync(join(dir, 'EXPORT-LOG.txt'), 'synthetic snapshot\n')
  signSnapshot(dir)
  return dir
}

export const SNAPSHOT_FILES = ['EXPORT-LOG.txt', 'full-backup/roles.sql', 'full-backup/schema.sql', 'full-backup/data.sql']

/** (Re)writes MANIFEST.sha256 for the given files in the layout the real export uses (hash, two spaces, backslash path). */
export function signSnapshot(dir, files = SNAPSHOT_FILES) {
  writeFileSync(join(dir, 'MANIFEST.sha256'), files.map((f) => `${createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')}  ${f.replace(/\//g, '\\')}`).join('\n') + '\n')
}

