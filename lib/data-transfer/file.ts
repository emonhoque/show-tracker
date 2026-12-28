// Reading and writing directory files (V2.2.5, DEC-951). A file Show Tracker wrote carries for every record its id, its address (slug) and "check",
// a short fingerprint of each exported value. With it an import can tell a value somebody edited in the file from one that is only old. Pure.
import { readCsv, writeCsv } from '@/lib/data-transfer/csv'
import { KINDS, TRANSFER_KINDS, asText, isTransferKind, type LineupRecordEntry, type TransferField, type TransferKind, type TransferRecord } from '@/lib/data-transfer/kinds'

export const TRANSFER_VERSION = 1
export const TRANSFER_LIMITS = { bytes: 4 * 1024 * 1024, rows: 5000, changes: 1000 } as const
/** Written in a cell to empty a field. Each one is approved by itself. */
export const CLEAR = '[clear]'

/** A short fingerprint, only to notice a difference; "-" stands for an empty value. */
export function fingerprint(value: string): string {
  if (!value) return '-'
  let hash = 0x811c9dc5
  for (const char of value) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193) >>> 0
  return hash.toString(36)
}
export const lineupPrint = (entries: readonly LineupRecordEntry[]) => fingerprint(entries.length ? JSON.stringify(entries.map(({ entry_id, artist, artist_id, billing, set_label, b2b, sets }) =>
  [entry_id, artist, artist_id, billing, set_label, b2b, sets.map((set) => [set.item_id, set.starts, set.ends, set.stage])])) : '')

const checkText = (record: TransferRecord, fields: readonly TransferField[], lineup: boolean) => [
  ...fields.filter((field) => field.column || field.fixed).map((field) => `${field.key}:${fingerprint(asText(record.values[field.key]))}`),
  ...(lineup && record.lineup ? [`lineup:${lineupPrint(record.lineup.entries)}`] : []),
].join(' ')

const fieldsFor = (kind: TransferKind, keys: ReadonlySet<string>) => KINDS[kind].fields.filter((field) => keys.has(field.key))

export function writeTransferCsv(kind: TransferKind, records: readonly TransferRecord[], keys: ReadonlySet<string>): string {
  const fields = fieldsFor(kind, keys)
  return writeCsv([
    [KINDS[kind].id, 'slug', ...fields.map((field) => field.key), 'check'],
    ...records.map((record) => [record.id, record.slug ?? '', ...fields.map((field) => asText(record.values[field.key])), checkText(record, fields, false)]),
  ])
}

export function writeTransferJson(kind: TransferKind, records: readonly TransferRecord[], keys: ReadonlySet<string>, at: Date): string {
  const fields = fieldsFor(kind, keys)
  const lineup = kind === 'shows' && keys.has('lineup')
  return `${JSON.stringify({
    show_tracker_export: { kind, version: TRANSFER_VERSION, exported_at: at.toISOString(), fields: [...fields.map((field) => field.key), ...(lineup ? ['lineup'] : [])] },
    [kind]: records.map((record) => ({
      [KINDS[kind].id]: record.id, slug: record.slug,
      ...Object.fromEntries(fields.map((field) => [field.key, record.values[field.key] ?? null])),
      ...(lineup ? { lineup: (record.lineup?.entries ?? []).map(({ sets, ...entry }) => ({ ...entry, sets: sets.map(({ item_id, ...set }) => ({ set_id: item_id, ...set })) })) } : {}),
      check: checkText(record, fields, lineup),
    })),
  }, null, 2)}\n`
}

// ---- Reading -------------------------------------------------------------------------------------------------------------

/** One lineup entry as written in a file; everything in it is still unchecked text. */
export interface FileEntry { entry_id: string | null; artist: string; artist_id: string | null; billing: string | null; set_label: string | null; sets: Array<{ set_id: string | null; starts: string; ends: string | null; stage: string | null }> }

export interface FileRow {
  /** The line of a CSV file, or the place in a JSON list, counted from 1. */
  line: number
  id: string | null
  slug: string | null
  check: ReadonlyMap<string, string> | null
  /** Only what the file says: an empty cell is left out. */
  values: Record<string, string | typeof CLEAR>
  /** What the file says in fields that no file changes (TransferField.fixed). */
  fixed: Record<string, string>
  lineup?: FileEntry[]
}
export interface TransferFile { kind: TransferKind; format: 'csv' | 'json'; rows: FileRow[]; ignored: string[] }
export type ReadProblem = 'package' | 'personal' | 'kind' | 'other'
export type ReadResult = { ok: true; file: TransferFile } | { ok: false; problem: ReadProblem; error: string }

const no = (error: string, problem: ReadProblem = 'other'): ReadResult => ({ ok: false, problem, error })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const UNKNOWN_KIND = `Show Tracker cannot tell what this file lists. Keep the id column of the export (for example artist_id), or say below what it is.`

const columnKey = (name: string) => name.trim().toLowerCase().replace(/[\s-]+/g, '_')

function readCheck(value: string): FileRow['check'] {
  const parts = value.trim().split(/\s+/).map((part) => part.split(':')).filter((part) => part.length === 2 && part[0] && part[1])
  return parts.length ? new Map(parts as Array<[string, string]>) : null
}

/** A file without its id column is recognized only when its columns leave no doubt. */
function guessKind(columns: readonly string[]): TransferKind | null {
  const byId = TRANSFER_KINDS.find((kind) => columns.includes(KINDS[kind].id))
  if (byId) return byId
  if (!columns.includes('name')) return null
  if (columns.includes('soundcloud') || columns.includes('spotify')) return 'artists'
  if (columns.includes('city')) return 'venues'
  return columns.includes('type') ? 'groups' : null
}

const plain = (value: unknown): string => (value === null || value === undefined ? '' : Array.isArray(value) ? value.map(plain).join(' | ')
  : typeof value === 'object' ? '' : String(value)).replace(/\r\n?/g, '\n').trim()
const nullable = (value: unknown) => plain(value) || null

/** A spreadsheet may have written a day or a clock in its own way: 6/12/2027 is 2027-06-12, 9:30:00 PM is 21:30. */
function clockWords(value: string): string {
  const day = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value)
  if (day) return `${day[3]}-${day[1].padStart(2, '0')}-${day[2].padStart(2, '0')}`
  const clock = /^(\d{1,2}):(\d\d)(?::\d\d)?(?:\s*([ap])m)?$/i.exec(value)
  if (!clock) return value
  const hour = clock[3] ? Number(clock[1]) % 12 + (clock[3].toLowerCase() === 'p' ? 12 : 0) : Number(clock[1])
  return `${String(hour).padStart(2, '0')}:${clock[2]}`
}

const POINT_KEYS = [['latitude', 'lat'], ['longitude', 'lng', 'lon', 'long']] as const
/** A point in one cell, as an object with named numbers, or in two columns. A bare list of two numbers does not say which is which, so it is not read. */
function writtenPoint(source: Record<string, unknown>): unknown {
  const inside = (value: unknown) => {
    const own = value as Record<string, unknown>
    const [latitude, longitude] = POINT_KEYS.map((names) => names.map((name) => plain(own[name])).find(Boolean))
    return latitude || longitude ? `${latitude ?? ''}, ${longitude ?? ''}` : ''
  }
  const { coordinates } = source
  if (Array.isArray(coordinates)) return coordinates.map(plain).join(' | ')
  if (coordinates && typeof coordinates === 'object') return inside(coordinates)
  return plain(coordinates) || inside(source)
}

function toRow(kind: TransferKind, line: number, source: Record<string, unknown>): FileRow {
  const id = plain(source[KINDS[kind].id])
  if (kind === 'venues') source = { ...source, coordinates: writtenPoint(source) }
  const values: FileRow['values'] = {}, fixed: FileRow['fixed'] = {}
  for (const field of KINDS[kind].fields) {
    const value = plain(source[field.key])
    if (field.column && value) values[field.key] = value.toLowerCase() === CLEAR ? CLEAR : value
    if (field.fixed && value) fixed[field.key] = field.key === 'date' || field.key === 'time' ? clockWords(value) : value
  }
  const lineup = kind === 'shows' && Array.isArray(source.lineup) ? source.lineup.flatMap((raw): FileEntry[] => {
    if (!raw || typeof raw !== 'object') return []
    const entry = raw as Record<string, unknown>
    return [{
      entry_id: nullable(entry.entry_id), artist: plain(entry.artist), artist_id: nullable(entry.artist_id), billing: nullable(entry.billing), set_label: nullable(entry.set_label),
      sets: (Array.isArray(entry.sets) ? entry.sets : []).flatMap((item) => (item && typeof item === 'object' && plain((item as Record<string, unknown>).starts)
        ? [{ set_id: nullable((item as Record<string, unknown>).set_id), starts: plain((item as Record<string, unknown>).starts), ends: nullable((item as Record<string, unknown>).ends), stage: nullable((item as Record<string, unknown>).stage) }] : [])),
    }]
  }) : undefined
  // A damaged id is kept as text, so that the row is reported instead of being taken for a new record.
  return { line, id: id || null, slug: nullable(source.slug), check: readCheck(plain(source.check)), values, fixed, ...(lineup ? { lineup } : {}) }
}

function finish(kind: TransferKind, format: 'csv' | 'json', rows: FileRow[], columns: readonly string[]): ReadResult {
  if (!rows.length) return no('The file has no rows.')
  if (rows.length > TRANSFER_LIMITS.rows) return no(`The file has ${rows.length} rows; ${TRANSFER_LIMITS.rows} at most.`)
  const known = new Set([KINDS[kind].id, 'slug', 'check', ...(kind === 'shows' ? ['lineup'] : []), ...KINDS[kind].fields.map((field) => field.key)])
  if (kind === 'venues') for (const name of POINT_KEYS.flat()) known.add(name)
  const ignored = columns.filter((column) => column && !known.has(column))
  if (!(kind === 'venues' && POINT_KEYS.every((names) => names.some((name) => columns.includes(name)))) && !columns.some((column) => KINDS[kind].fields.some((field) => field.column && field.key === column)) && !columns.includes('lineup')) {
    return no(`No column of this file can be imported. ${KINDS[kind].label} have: ${KINDS[kind].fields.filter((field) => field.column).map((field) => field.key).join(', ')}.`)
  }
  return { ok: true, file: { kind, format, rows, ignored } }
}

function readJson(text: string, hint: TransferKind | null): ReadResult {
  let raw: unknown
  try { raw = JSON.parse(text) } catch { return no('The file is not valid JSON.') }
  const root = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if ('schema_version' in root) return no('This is a show package. Open it in the AI Importer.', 'package')
  if ('show_tracker_personal_export' in root) return no('This is the export of a member’s own data. It is for reading and cannot be imported.', 'personal')
  const head = root.show_tracker_export as { kind?: unknown; version?: unknown } | undefined
  if (head && typeof head.version === 'number' && head.version > TRANSFER_VERSION) return no('This file was written by a newer version of Show Tracker.')
  const named = TRANSFER_KINDS.find((kind) => Array.isArray(root[kind]))
  const list = Array.isArray(raw) ? raw : named ? root[named] as unknown[] : null
  if (!list) return no('The file has no list of artists, venues, groups, shows or releases.')
  const items = list.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
    .map((item) => Object.fromEntries(Object.entries(item).map(([key, value]) => [columnKey(key), value])))
  if (!items.length) return no('The file has no rows.')
  const columns = [...new Set(items.flatMap((item) => Object.keys(item)))]
  const kind = hint ?? (isTransferKind(head?.kind) ? head!.kind as TransferKind : null) ?? named ?? guessKind(columns)
  return kind ? finish(kind, 'json', items.map((item, index) => toRow(kind, index + 1, item)), columns) : no(UNKNOWN_KIND, 'kind')
}

/** Reads a CSV or JSON file. `hint` is what the administrator said it lists, when the file does not say so itself. */
export function readTransferFile(input: string, hint: TransferKind | null = null): ReadResult {
  const text = input.replace(/^\uFEFF/, '')
  if (!text.trim()) return no('The file is empty.')
  if (/^\s*[[{]/.test(text)) return readJson(text, hint)
  const rows = readCsv(text)
  if (!rows) return no('A quotation mark in this file is never closed.')
  const [header, ...body] = rows
  const columns = (header?.cells ?? []).map(columnKey)
  const twice = columns.find((column, index) => column && columns.indexOf(column) !== index)
  if (twice) return no(`The column "${twice}" is in the file twice.`)
  const kind = hint ?? guessKind(columns)
  if (!kind) return no(UNKNOWN_KIND, 'kind')
  const wide = body.find((row) => row.cells.length > columns.length && row.cells.slice(columns.length).some((cell) => cell.trim()))
  if (wide) return no(`Line ${wide.line} has more cells than the first line has columns. A text with a comma needs quotation marks.`)
  return finish(kind, 'csv', body.map((row) => toRow(kind, row.line, Object.fromEntries(columns.map((column, index) => [column, row.cells[index] ?? ''])))), columns.filter(Boolean))
}

export const isRecordId = (value: string | null): value is string => value !== null && UUID.test(value)

/** The name an exported file gets: show-tracker-artists-missing-soundcloud-2026-12-26.csv */
export const transferFileName = (kind: TransferKind, filter: string, format: 'csv' | 'json', day: string) =>
  `show-tracker-${kind}${filter === 'all' ? '' : `-${filter}`}-${day}.${format}`

