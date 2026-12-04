// Shared, deterministic parsing/escaping logic for the local, checksum-verified
// V1 backup. Used by both generate-v1-full-import.mjs (single-file, superseded
// by the Supabase SQL Editor's size limit) and generate-v1-staged-import.mjs
// (the current supabase/parts/ generator). No network/database calls here.

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

export function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export function verifyChecksums(backupDir) {
  const csv = readFileSync(join(backupDir, 'checksums.csv'), 'utf8').trim().split('\n').slice(1)
  const expected = {}
  for (const line of csv) {
    const m = line.match(/"SHA256","([0-9A-Fa-f]+)","([^"]+)"/)
    if (!m) continue
    const [, hash, path] = m
    expected[path.split('\\').pop().toLowerCase()] = hash.toLowerCase()
  }
  for (const file of ['data.sql', 'schema.sql']) {
    const actual = sha256(join(backupDir, file))
    const exp = expected[file]
    if (!exp) throw new Error(`No expected checksum found for ${file} in checksums.csv`)
    if (actual !== exp) {
      throw new Error(`CHECKSUM MISMATCH for ${file}: expected ${exp}, got ${actual}. Aborting.`)
    }
    console.log(`checksum OK: ${file} (${actual})`)
  }
}

export const TARGET_TABLES = new Set([
  'public.artists', 'public.releases', 'public.shows', 'public.rsvps',
  'public.secret_badge_definitions', 'public.show_costs', 'public.merch_items',
  'public.merch_item_images', 'public.user_artists', 'public.user_badges',
])

export const EXPECTED_COUNTS = {
  'public.artists': 48, 'public.releases': 1227, 'public.shows': 233,
  'public.rsvps': 515, 'public.secret_badge_definitions': 38,
  'public.show_costs': 103, 'public.merch_items': 1,
  'public.merch_item_images': 2, 'public.user_artists': 0, 'public.user_badges': 468,
}

function unescapeCopyValue(raw) {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (c === '\\' && i + 1 < raw.length) {
      const n = raw[i + 1]
      switch (n) {
        case 'n': out += '\n'; i++; break
        case 't': out += '\t'; i++; break
        case 'r': out += '\r'; i++; break
        case 'b': out += '\b'; i++; break
        case 'f': out += '\f'; i++; break
        case 'v': out += '\v'; i++; break
        case '\\': out += '\\'; i++; break
        default: out += c
      }
    } else {
      out += c
    }
  }
  return out
}

export function parseCopyBlocks(text) {
  const lines = text.split('\n')
  const result = {}
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const m = line.match(/^COPY "([^"]+)"\."([^"]+)" \(([^)]*)\) FROM stdin;$/)
    if (m) {
      const table = `${m[1]}.${m[2]}`
      const cols = m[3].split(',').map((c) => c.trim().replace(/^"|"$/g, ''))
      i++
      const rows = []
      while (i < lines.length && lines[i] !== '\\.') {
        if (lines[i].length > 0 || i < lines.length - 1) {
          const rawFields = lines[i].split('\t')
          const fields = rawFields.map((f) => (f === '\\N' ? null : unescapeCopyValue(f)))
          rows.push(fields)
        }
        i++
      }
      i++
      if (TARGET_TABLES.has(table)) result[table] = { columns: cols, rows }
    } else {
      i++
    }
  }
  return result
}

// Postgres applies an implicit assignment cast from an unknown-type string
// literal to the target column's declared type in INSERT statements, so every
// non-NULL value can be emitted as a single-quoted, escaped string literal
// regardless of the column's real type (uuid, integer, boolean, date,
// timestamptz, jsonb, text[], enum).
export function sqlLiteral(value) {
  if (value === null) return 'NULL'
  return `'${value.replace(/'/g, "''")}'`
}

export function renderRowTuple(targetColumns, sourceColumns, columnMap, row) {
  const sourceIndex = Object.fromEntries(sourceColumns.map((c, idx) => [c, idx]))
  const vals = targetColumns.map((targetCol) => {
    const sourceCol = columnMap[targetCol] ?? targetCol
    const idx = sourceIndex[sourceCol]
    return sqlLiteral(row[idx])
  })
  return `(${vals.join(', ')})`
}

// Per-table column mapping (target column -> source column, only where renamed)
// and the target column order, matching the live V2 schema (MIG-000 baseline +
// MIG-001..005 identity-column renames).
export const TABLE_DEFS = [
  {
    source: 'public.artists', target: 'public.artists',
    columns: ['id', 'artist_name', 'spotify_id', 'spotify_url', 'image_url', 'genres', 'popularity', 'followers_count', 'last_checked', 'created_at', 'created_by', 'is_active'],
    map: {},
  },
  {
    source: 'public.secret_badge_definitions', target: 'public.secret_badge_definitions',
    columns: ['id', 'key', 'spotify_id', 'name', 'description', 'image_url', 'created_at', 'scope'],
    map: {},
  },
  {
    source: 'public.shows', target: 'public.shows',
    columns: ['id', 'title', 'date_time', 'venue', 'ticket_url', 'notes', 'created_at', 'time_local', 'city', 'spotify_url', 'apple_music_url', 'google_photos_url', 'poster_url', 'show_artists'],
    map: {},
  },
  {
    source: 'public.releases', target: 'public.releases',
    columns: ['id', 'artist_id', 'spotify_id', 'name', 'release_type', 'release_date', 'spotify_url', 'image_url', 'total_tracks', 'external_urls', 'created_at', 'artists'],
    map: {},
  },
  {
    source: 'public.rsvps', target: 'public.rsvps',
    columns: ['show_id', 'name', 'status', 'updated_at'],
    map: {},
  },
  {
    source: 'public.show_costs', target: 'public.show_costs',
    columns: ['id', 'show_id', 'legacy_user_name', 'category', 'amount_minor', 'currency', 'note', 'created_at', 'updated_at'],
    map: { legacy_user_name: 'user_id' },
  },
  {
    source: 'public.merch_items', target: 'public.merch_items',
    columns: ['id', 'legacy_user_name', 'artist_name', 'artist_id', 'show_id', 'name', 'category', 'variant', 'quantity', 'condition', 'purchase_date', 'purchase_price_minor', 'currency', 'purchase_source', 'is_signed', 'is_limited_edition', 'is_custom', 'notes', 'created_at', 'updated_at'],
    map: { legacy_user_name: 'user_id' },
  },
  {
    source: 'public.merch_item_images', target: 'public.merch_item_images',
    columns: ['id', 'merch_item_id', 'image_url', 'display_order', 'created_at'],
    map: {},
  },
  {
    source: 'public.user_artists', target: 'public.user_artists',
    columns: ['legacy_user_name', 'artist_id', 'added_at'],
    map: { legacy_user_name: 'user_id' },
  },
  {
    source: 'public.user_badges', target: 'public.user_badges',
    columns: ['legacy_user_name', 'badge_key', 'unlocked_at', 'metadata', 'scope_year'],
    map: { legacy_user_name: 'user_id' },
  },
]
