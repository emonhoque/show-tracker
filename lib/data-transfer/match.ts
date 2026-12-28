// Finding the record a row of a file means (V2.2.5). In this order: the id of an export, the address (also an old one, which follows a merged
// record), a linked profile, then the name. A name never decides by itself: it is offered, and an administrator confirms it. Only a show is found
// by its exact title together with its date. Pure.
import { isRecordId, type FileRow } from '@/lib/data-transfer/file'
import { KINDS, asText, fieldOf, type TransferKind, type TransferRecord } from '@/lib/data-transfer/kinds'
import { nameKey, sameCity, similarNames } from '@/lib/entity-names'

export type RowMatch =
  /** `how`: found by an identifier (sure), or chosen by the administrator. */
  | { state: 'found'; id: string }
  | { state: 'ask'; reason: string; candidates: TransferRecord[]; canCreate: boolean }
  | { state: 'new' }
  | { state: 'left'; reason: string }
export type RowChoice = { id: string } | 'new' | 'skip'

const PROFILES = ['spotify', 'apple_music', 'soundcloud']
/** The part of a profile link that identifies the profile. */
const profileKey = (field: string, value: string) => (field === 'apple_music' ? /(?:i=)?([0-9]+)$/.exec(value)?.[1] ?? value : value)

export interface RecordIndex {
  kind: TransferKind
  byId: ReadonlyMap<string, TransferRecord>
  bySlug: ReadonlyMap<string, TransferRecord>
  /** `spotify:<link>` and so on. */
  byProfile: ReadonlyMap<string, TransferRecord>
  byName: ReadonlyMap<string, TransferRecord[]>
  all: readonly TransferRecord[]
}

/** `oldSlugs`: addresses of the file that are not current ones, with the record they lead to now. */
export function indexRecords(kind: TransferKind, records: readonly TransferRecord[], oldSlugs: ReadonlyMap<string, string> = new Map()): RecordIndex {
  const byId = new Map(records.map((record) => [record.id, record]))
  const bySlug = new Map(records.flatMap((record) => (record.slug ? [[record.slug, record] as const] : [])))
  for (const [slug, id] of oldSlugs) if (!bySlug.has(slug) && byId.has(id)) bySlug.set(slug, byId.get(id)!)
  const byProfile = new Map<string, TransferRecord>()
  const byName = new Map<string, TransferRecord[]>()
  const named = (name: string, record: TransferRecord) => {
    const key = nameKey(name)
    if (!byName.get(key)?.includes(record)) byName.set(key, [...(byName.get(key) ?? []), record])
  }
  for (const record of records) {
    if (kind === 'artists') for (const field of PROFILES) if (record.values[field]) byProfile.set(`${field}:${profileKey(field, asText(record.values[field]))}`, record)
    named(record.name, record)
    if (Array.isArray(record.values.other_names)) for (const other of record.values.other_names) named(other, record)
  }
  return { kind, byId, bySlug, byProfile, byName, all: records }
}

/** The record that already holds a link, if any. Releases are not looked at: an Apple Music album may stand on several. */
export const holderOf = (index: RecordIndex, field: string, value: string): TransferRecord | undefined => index.byProfile.get(`${field}:${profileKey(field, value)}`)

/** A show without its id is the one of this title on this date. With another title, a show of that date at that venue is only asked about. */
function matchShow(index: RecordIndex, row: FileRow): RowMatch {
  const { title = '', date = '', venue = '' } = row.values
  if (!title || !date) return { state: 'left', reason: 'The row has no show_id. Without it a show is found by its title and date, and both are needed.' }
  const there = index.all.filter((record) => asText(record.values.date) === date)
  const atVenue = (record: TransferRecord) => Boolean(venue) && nameKey(asText(record.values.venue)) === nameKey(venue)
  const same = there.filter((record) => nameKey(record.name) === nameKey(title))
  const only = same.length > 1 ? same.filter(atVenue) : same
  if (only.length === 1) return { state: 'found', id: only[0].id }
  if (same.length) return { state: 'ask', candidates: same.slice(0, 8), canCreate: false, reason: `${same.length} shows have this title on this date. Which one is it?` }
  const near = there.filter((record) => atVenue(record) || similarNames(record.name, title))
  if (near.length) return { state: 'ask', candidates: near.slice(0, 8), canCreate: false, reason: 'No show has this title on this date, but there is a similar one. Is it this one?' }
  return { state: 'left', reason: `No show has this title on ${date}. New shows come through the AI Importer.` }
}

export function matchRow(index: RecordIndex, row: FileRow): RowMatch {
  const { kind } = index
  const definition = KINDS[kind]
  if (row.id && !isRecordId(row.id)) return { state: 'left', reason: `The ${definition.id} of this row is damaged.` }
  const own = row.id ? index.byId.get(row.id.toLowerCase()) : undefined
  const slugged = row.slug ? index.bySlug.get(row.slug) : undefined
  if (own) {
    return slugged && slugged.id !== own.id ? { state: 'left', reason: `The id belongs to ${own.name}, the slug to ${slugged.name}.` } : { state: 'found', id: own.id }
  }
  if (slugged) return { state: 'found', id: slugged.id }
  if (row.id) return { state: 'left', reason: `This ${definition.one} is no longer in Show Tracker.` }

  const holders = new Set(PROFILES.flatMap((field) => {
    const read = kind === 'artists' && row.values[field] ? fieldOf(kind, field)?.check?.(row.values[field]) : undefined
    const holder = read?.ok ? holderOf(index, field, asText(read.value)) : undefined
    return holder ? [holder] : []
  }))
  if (holders.size > 1) return { state: 'left', reason: `Its links belong to different artists: ${[...holders].map((record) => record.name).join(', ')}.` }
  if (holders.size === 1) return { state: 'found', id: [...holders][0].id }

  if (kind === 'shows') return matchShow(index, row)
  const name = row.values.name ?? ''
  if (!name) return { state: 'left', reason: 'The row has neither an id nor a name.' }
  const inCity = (record: TransferRecord) => kind !== 'venues' || !row.values.city || sameCity(asText(record.values.city), row.values.city)
  const same = (index.byName.get(nameKey(name)) ?? []).filter(inCity)
  if (same.length) {
    return { state: 'ask', candidates: same.slice(0, 8), canCreate: definition.creates, reason: same.length === 1 ? 'Same name, no id. Is it this one?' : `No id, and ${same.length} have this name.` }
  }
  const similar = index.all.filter((record) => inCity(record) && similarNames(record.name, name))
  if (similar.length) return { state: 'ask', candidates: similar.slice(0, 8), canCreate: definition.creates, reason: 'Not in Show Tracker, but there is a similar name.' }
  return definition.creates ? { state: 'new' } : { state: 'left', reason: `This ${definition.one} is not in Show Tracker.` }
}
