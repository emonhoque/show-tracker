// What a file would change (V2.2.5, DEC-951). Three values decide each field: the one in the file, the one at export (from "check") and the one now.
//   an empty cell                      nothing
//   a value where there is none        fill, approved with the import
//   another value                      replace, needs an approval
//   changed in the app since export    kept, or a conflict when the file was edited too (the present value stays unless chosen otherwise)
//   [clear]                            clear, needs an approval of its own
// A record or a value the file leaves out is never touched. Pure: the page shows the plan, and the database compares again while saving.
import { CLEAR, fingerprint, lineupPrint, type FileEntry, type FileRow, type TransferFile } from '@/lib/data-transfer/file'
import { KINDS, asText, fieldOf, isEmpty, sameValue, type LineupRecordEntry, type TransferField, type TransferRecord, type Value, type VenueChoice } from '@/lib/data-transfer/kinds'
import { holderOf, matchRow, type RecordIndex, type RowChoice, type RowMatch } from '@/lib/data-transfer/match'
import { hasShowStarted } from '@/lib/attendance'
import { isSetOf } from '@/lib/companion/timetable-import'
import { nameKey, sameCity } from '@/lib/entity-names'
import { looseKey } from '@/lib/loose-key'
import { clockName, zoneOfShow } from '@/lib/show-calendar'
import { showLocalToUTC } from '@/lib/time'
import { MOVES_CLOCK, movesClock } from '@/lib/venue-dates/plan'
import { coordinateWarning, readCoordinates } from '@/lib/venue-guide'

export type ChangeKind = 'fill' | 'add' | 'replace' | 'clear' | 'conflict'
export type LineupStep =
  | { do: 'add'; artist: string; artist_id: string | null; billing: 'headliner' | 'support' | 'local'; set_label: string | null; set: FileSet | null }
  | { do: 'billing'; entry_id: string; billing: 'headliner' | 'support' | 'local' }
  | { do: 'label'; entry_id: string; set_label: string | null }
  | { do: 'set'; entry_id: string; item_id: string | null; was: { starts: string; ends: string | null } | null; set: FileSet }
export interface FileSet { starts: string; ends: string | null; stage: string | null }

export interface Change {
  key: string
  /** The row of the file it comes from. */
  line: number
  recordId: string
  name: string
  /** Shows only: the date the show has now, which tells two shows of one title apart. */
  day?: string
  field: string
  label: string
  kind: ChangeKind
  from: Value
  to: Value
  /** Never part of "approve all": a linked profile, a cleared field, an answer an administrator gave before. */
  alone: boolean
  note?: string
  /** Works only together with this change (a region needs its country). */
  needs?: string
  step?: LineupStep
  /** Saved in the same step and named in the note: the source of a point that changes. */
  also?: Record<string, { from: Value; to: Value }>
  /** The group of a show, by id. */
  group?: { from: string | null; to: string | null }
  /** The start of a show: its date and clock at the venue, changed as a whole. */
  start?: { date: string; time: string }
  /** Where a show was: its venue record and the text it carries. */
  place?: { venue_id: string | null; venue: string; city: string }
  /** The show is over, so this can change what members' statistics count. */
  past?: boolean
}
export interface NewRecord { key: string; line: number; name: string; values: Record<string, Value>; notes: string[] }
export interface Ask { line: number; name: string; match: Extract<RowMatch, { state: 'ask' }> }
/** What the file asks for and does not get, with the reason. The rest of the file goes on without it. */
export interface Left { line: number; name: string; /** Shows only: the date it has now. */ day?: string; label: string | null; reason: string; /** Where it can be done instead: the start times of this venue, read on the zone of the file. */ clock?: { venue: { id: string; name: string }; zone: string | null } }
export interface TransferPlan {
  changes: Change[]
  creates: NewRecord[]
  /** Rows whose record an administrator chooses; answered ones stay here, so an answer can be changed. */
  asks: Ask[]
  undecided: number
  left: Left[]
  /** Rows whose record already has every value. */
  unchanged: number
  /** Rows with a name Show Tracker does not have, whether or not they are to be added. */
  unknown: number
  /** Values changed in Show Tracker after the export and not edited in the file: the newer ones stay. */
  newer: number
}

type Outcome = { state: 'same' } | { state: 'newer' } | { state: 'left'; reason: string; clock?: string | null } | { state: 'change'; kind: ChangeKind; to: Value; alone: boolean; note?: string }

/** What Spotify says about a profile a file links. Unchecked: Spotify could not be asked. */
export type LinkCheck = { state: 'found'; name: string; image: string | null } | { state: 'missing' } | { state: 'unchecked' }

const hasShows = (record: TransferRecord) => asText(record.values.shows ?? null) !== '0'

function compareField(index: RecordIndex, field: TransferField, record: TransferRecord, written: string, print: string | undefined, groups: ReadonlyMap<string, string[]>): Outcome {
  const now = record.values[field.key] ?? null
  const changedSince = print !== undefined && print !== fingerprint(asText(now))
  if (written === CLEAR) {
    if (field.required) return { state: 'left', reason: 'This cannot be empty.' }
    if (isEmpty(now)) return { state: 'same' }
    if (field.key === 'time_zone' && movesClock(asText(now), null, hasShows(record))) return { state: 'left', reason: MOVES_CLOCK, clock: null }
    return { state: 'change', kind: 'clear', to: null, alone: true, ...(changedSince ? { note: 'Changed in Show Tracker after the export' } : {}) }
  }
  if (written === asText(now)) return { state: 'same' }
  const read = field.check!(written)
  // An unedited value is never judged: it is either still there or an older one.
  const unedited = print !== undefined && (print === fingerprint(written) || (read.ok && print === fingerprint(asText(read.value))))
  if (!read.ok) return unedited ? { state: 'newer' } : { state: 'left', reason: read.error }
  const to = read.value
  if (sameValue(to, now, field.ordered)) return { state: 'same' }
  if (unedited) return { state: 'newer' }
  if (field.verified) {
    const holder = holderOf(index, field.key, asText(to))
    if (index.kind === 'artists' && holder && holder.id !== record.id) return { state: 'left', reason: `This profile already belongs to ${holder.name}${holder.detail ? ` (${holder.detail})` : ''}.` }
  }
  if (field.key === 'time_zone' && movesClock(asText(now), asText(to), hasShows(record))) return { state: 'left', reason: MOVES_CLOCK, clock: asText(to) }
  if (field.key === 'group') {
    const found = groups.get(nameKey(asText(to)))
    if (!found) return { state: 'left', reason: `There is no group "${asText(to)}".` }
    if (found.length > 1) return { state: 'left', reason: `${found.length} groups are called "${asText(to)}". Choose it in Edit Show.` }
  }
  if (field.key === 'photo_link' && !record.past) return { state: 'left', reason: 'Only past shows have a photo link.' }
  // Naming the clock its shows are read on already moves nothing (the database checks it as well), but it is confirmed by itself (DEC-969).
  if (field.key === 'time_zone' && isEmpty(now) && hasShows(record)) return { state: 'change', kind: 'fill', to, alone: true, note: 'Its shows are read on this clock already: no date or time changes' }
  if (isEmpty(now)) {
    if (print !== undefined && print !== '-') return { state: 'change', kind: 'conflict', to, alone: true, note: 'Emptied in Show Tracker after the export' }
    if (record.absent?.includes(field.key)) return { state: 'change', kind: 'replace', to, alone: true, note: `Marked as not on ${field.label}` }
    return { state: 'change', kind: 'fill', to, alone: false }
  }
  if (print !== undefined && changedSince) return { state: 'change', kind: 'conflict', to, alone: true, note: 'Changed in Show Tracker after the export' }
  if (field.list && Array.isArray(now) && Array.isArray(to)) {
    const written = new Set(to.map((entry) => entry.toLowerCase())), before = new Set(now.map((entry) => entry.toLowerCase()))
    const kept = field.ordered ? sameValue(to.filter((entry) => before.has(entry.toLowerCase())), now, true) : now.every((entry) => written.has(entry.toLowerCase()))
    if (kept) return { state: 'change', kind: 'fill', to, alone: false }
  }
  return { state: 'change', kind: 'replace', to, alone: Boolean(field.verified) }
}

// ---- When and where a show was (V2.3.1) ----------------------------------------------------------------------------------------

type Add = (change: Omit<Change, 'recordId' | 'name' | 'day' | 'line'>) => void
type Leave = (label: string, reason: string) => void
const NO_GROUPS: ReadonlyMap<string, string[]> = new Map()

/** The parts of a start or a place, each compared like any field. Null: nothing to change, or one part cannot be read and the whole is left out. */
function compareParts(index: RecordIndex, record: TransferRecord, row: FileRow, keys: readonly [string, string], label: string, leave: Leave, newer: () => void) {
  const parts = keys.map((key) => {
    const field = fieldOf('shows', key)!, written = row.values[key]
    return { field, now: asText(record.values[key]), outcome: written ? compareField(index, field, record, written, row.check?.get(key), NO_GROUPS) : { state: 'same' } as Outcome }
  })
  for (const { outcome } of parts) if (outcome.state === 'newer') newer()
  const refused = parts.flatMap(({ field, outcome }) => (outcome.state === 'left' ? [`${field.label}: ${outcome.reason}`] : []))
  if (refused.length) { leave(label, refused.join(' ')); return null }
  const changed = parts.flatMap(({ outcome }) => (outcome.state === 'change' ? [outcome] : []))
  if (!changed.length) return null
  const conflict = changed.find(({ kind }) => kind === 'conflict')
  return { to: parts.map(({ now, outcome }) => (outcome.state === 'change' ? asText(outcome.to) : now)) as [string, string], changed: parts.map(({ outcome }) => outcome.state === 'change') as [boolean, boolean], conflict: conflict?.note }
}

const namesOf = (venue: VenueChoice) => [venue.name, ...venue.other_names].map(nameKey)
const sentence = (notes: ReadonlyArray<string | false | null | undefined>) => notes.filter(Boolean).join('. ') || undefined

/**
 * Venue and city of a show. A venue record is never guessed: its name (or an older one) and city have to lead to exactly one. The same record
 * under another of its names only corrects the text. Answers the zone the show is read on afterwards.
 */
function comparePlace(index: RecordIndex, record: TransferRecord, row: FileRow, venues: readonly VenueChoice[], add: Add, leave: Leave, newer: () => void): string | null | undefined {
  const label = 'Venue'
  const parts = compareParts(index, record, row, ['venue', 'city'], label, leave, newer)
  if (!parts) return
  const [venue, city] = parts.to
  const present = venues.find(({ id }) => id === record.venue_id)
  const change = (place: NonNullable<Change['place']>, alone: boolean, notes: ReadonlyArray<string | false | null | undefined>) => add({
    key: `${record.id}:place`, field: 'place', label, kind: parts.conflict ? 'conflict' : 'replace', from: `${asText(record.values.venue)}, ${asText(record.values.city)}`, to: `${place.venue}, ${place.city}`,
    alone: alone || Boolean(parts.conflict), note: sentence([parts.conflict, ...notes]), place, past: record.past,
  })
  const older = (found: VenueChoice) => nameKey(found.name) !== nameKey(venue) && `An older name of ${found.name}`
  if (present && namesOf(present).includes(nameKey(venue)) && (sameCity(city, present.city) || !parts.changed[1])) {
    change({ venue_id: present.id, venue, city }, false, [older(present)])
    return present.time_zone
  }
  const named = venues.filter((entry) => entry.id !== present?.id && namesOf(entry).includes(nameKey(venue)))
  const found = named.filter((entry) => sameCity(city, entry.city))
  if (found.length > 1) return void leave(label, `${found.length} venues are called “${venue}” in ${city}. Choose the right one in Edit Show, or merge them in Administration, Venues.`)
  if (!found.length) {
    if (!record.venue_id) { change({ venue_id: null, venue, city }, true, ['Show Tracker has no venue of this name there, so it stays text without a venue page']); return }
    return void leave(label, named.length ? `“${venue}” is in ${named.map((entry) => entry.city).join(' and ')}, not in ${city}. Correct the city in the file.`
      : present && namesOf(present).includes(nameKey(venue)) ? `${present.name} is in ${present.city}. Correct the city of the venue, not of the show.`
        : `There is no venue “${venue}” in ${city}. Add it first (Administration, Venues), or add it as an other name of the right venue.`)
  }
  const [next] = found
  const text = nameKey(next.name) === nameKey(venue) ? next.name : venue
  const zoned = zoneOfShow(next.time_zone) !== asText(record.values.time_zone)
  change({ venue_id: next.id, venue: text, city: next.city }, Boolean(record.venue_id) || zoned, [
    record.venue_id ? 'The show moves to another venue' : 'The show gets its venue page', older(next),
    zoned && `Its date and time stay as written and are then read on ${clockName(next.time_zone)}, not ${clockName(asText(record.values.time_zone))}`, !record.past && Boolean(record.venue_id) && TOLD])
  return next.time_zone
}

const TOLD = 'Members who are Going or Maybe are told'

/** Date and time of a show, one change: a start that is half old and half new is never saved. */
function compareStart(index: RecordIndex, record: TransferRecord, row: FileRow, zone: string | null, now: Date, add: Add, leave: Leave, newer: () => void) {
  const label = 'Date and start time'
  const parts = compareParts(index, record, row, ['date', 'time'], label, leave, newer)
  if (!parts) return
  if (record.status) return void leave(label, `This show was ${record.status}. Give it its new date with “Change status” in its menu.`)
  const [date, time] = parts.to
  const counted = asText(record.values.time), shown = record.written_time?.slice(0, 5) ?? counted
  const ahead = !hasShowStarted(showLocalToUTC(date, time, zone), now)
  const turns = record.past === ahead
  // Two times on record and none in the file: which one is meant has to be seen before it is saved (DR-519).
  const unsaid = shown !== counted && !parts.changed[1]
  add({
    key: `${record.id}:start`, field: 'start', label, kind: parts.conflict ? 'conflict' : 'replace', from: `${asText(record.values.date)} ${counted}`, to: `${date} ${time}`, alone: Boolean(parts.conflict) || turns || unsaid,
    note: sentence([parts.conflict,
      unsaid ? `The show page says ${shown}, but the stored start is ${counted}, and that is what is saved. Write the right time in the file if it is another one`
        : shown !== counted && (shown === time ? 'The show page says this time already; the stored start follows it' : `The show page says ${shown} today`),
      turns && (ahead ? 'It becomes an upcoming show again and stops counting for the members who were there' : 'It becomes a past show and counts for the members who are Going'),
      !record.past && ahead && TOLD,
      parts.changed[0] && record.lineup?.entries.some(({ sets }) => sets.length > 0) && 'Its set times stay as they are']),
    start: { date, time }, past: record.past && !ahead,
  })
}

// ---- Lineups ---------------------------------------------------------------------------------------------------------------

const BILLING = ['headliner', 'support', 'local'] as const
const CLOCK = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d$/
const setText = (set: { starts: string; ends: string | null; stage: string | null }) => [set.ends ? `${set.starts.replace('T', ' ')} to ${set.ends.replace('T', ' ')}` : set.starts.replace('T', ' '), set.stage].filter(Boolean).join(', ')

/** Added artists, another billing or label, and set times. An artist the file leaves out stays on the lineup; removing one is done in Edit Show. */
function compareLineup(record: TransferRecord, written: readonly FileEntry[], print: string | undefined, artists: ReadonlyMap<string, readonly string[]>, add: (change: Omit<Change, 'recordId' | 'name' | 'day' | 'line' | 'alone'>) => void, leave: Leave) {
  const now = record.lineup?.entries ?? []
  const changedSince = print !== undefined && print !== lineupPrint(now)
  const note = changedSince ? 'The lineup changed in Show Tracker after the export' : undefined
  /** The timetable has the artist's set by name only: with a second one the act would play twice. */
  const heldByName = (artist: string) => (record.lineup?.by_name ?? []).some((label) => isSetOf(label, artist))
  const free = new Set(now)
  const paired = written.map((entry) => {
    const own = entry.entry_id ? now.find(({ entry_id }) => entry_id === entry.entry_id) : undefined
    if (own) free.delete(own)
    return own
  })
  written.forEach((entry, place) => {
    const label = `Lineup: ${entry.artist || 'an artist'}`
    let own = paired[place]
    if (!own && entry.entry_id) return leave(label, 'This artist is no longer on the lineup.')
    if (!own) {
      // An entry without its number is the artist of the same name, as long as no other row stands for it.
      own = [...free].find((other) => (entry.artist_id ? other.artist_id === entry.artist_id : nameKey(other.artist) === nameKey(entry.artist)))
      if (own) free.delete(own)
    }
    // A name without a profile gets the one artist of exactly this name; two of them are never chosen between.
    const known = !entry.artist_id && entry.artist ? artists.get(nameKey(entry.artist)) ?? [] : []
    const profile = entry.artist_id ?? (known.length === 1 ? known[0] : null)
    // Billed under another name here already.
    if (!own && !entry.artist_id && profile && now.some((other) => other.artist_id === profile)) return
    const billing = BILLING.find((option) => option === entry.billing?.toLowerCase()) ?? null
    if (entry.billing && !billing) return leave(label, `Use one of: ${BILLING.join(', ')}.`)
    if (entry.set_label && entry.set_label.length > 40) return leave(label, 'A set label has at most 40 characters.')
    const sets = entry.sets.map((set) => ({ ...set, stage: set.stage?.slice(0, 80) ?? null }))
    if (sets.some((set) => !CLOCK.test(set.starts) || (set.ends !== null && !CLOCK.test(set.ends)))) return leave(label, 'Write a set time with its date, for example 2027-06-12T21:30.')
    if (!own) {
      if (!entry.artist || entry.artist.length > 200) return leave(label, 'An artist needs a name of 1 to 200 characters.')
      const named = sets.length > 0 && heldByName(entry.artist)
      const set = sets[0] && !named ? { starts: sets[0].starts, ends: sets[0].ends, stage: sets[0].stage } : null
      return add({ key: `${record.id}:lineup:add:${place}`, field: 'lineup', label: 'Lineup', kind: note ? 'conflict' : 'add', from: null,
        to: [entry.artist, billing ?? 'support', entry.set_label, set && setText(set)].filter(Boolean).join(', '), note: sentence([note, entry.artist_id ? null : profile ? 'Linked to the artist of this name' : known.length ? `${known.length} artists have this name, so it is added without a profile` : 'Without an artist profile', named && 'The timetable has this set by its name already, so its time is not added again']),
        step: { do: 'add', artist: entry.artist, artist_id: profile, billing: billing ?? 'support', set_label: entry.set_label, set } })
    }
    const at: LineupRecordEntry = own
    // Reviews, photos and what members saw hang on an entry, so another artist never slips into it unseen.
    if (entry.artist && nameKey(entry.artist) !== nameKey(at.artist) && !changedSince) {
      leave(label, entry.artist_id && entry.artist_id === at.artist_id ? `The name comes from the artist, ${at.artist}. Change it there.` : `The file names it in the place of ${at.artist}. Replace an artist in Edit Show, or leave out its entry_id to add one.`)
      if (entry.artist_id !== at.artist_id) return
    }
    const kind = note ? 'conflict' : 'replace'
    if (billing && billing !== at.billing) {
      add({ key: `${record.id}:lineup:billing:${at.entry_id}`, field: 'lineup', label: `Billing of ${at.artist}`, kind, from: at.billing, to: billing, note, step: { do: 'billing', entry_id: at.entry_id, billing } })
    }
    if (entry.set_label && entry.set_label !== at.set_label) {
      add({ key: `${record.id}:lineup:label:${at.entry_id}`, field: 'lineup', label: `Set label of ${at.artist}`, kind: at.set_label || note ? kind : 'fill', from: at.set_label, to: entry.set_label, note, step: { do: 'label', entry_id: at.entry_id, set_label: entry.set_label } })
    }
    // A back-to-back set has one time, which stands on whichever of its artists has it.
    const holder = at.sets.length || !at.b2b ? at : now.find((other) => other.b2b === at.b2b && other.sets.length > 0) ?? at
    for (const set of sets) {
      if (!holder.sets.length && heldByName(at.artist)) { leave(label, 'The timetable has this set by its name already, so its time is not added again.'); continue }
      const old = set.set_id ? at.sets.find(({ item_id }) => item_id === set.set_id) : holder.sets.length === 1 && sets.length === 1 ? holder.sets[0] : undefined
      if (set.set_id && !old) { leave(label, 'This set is no longer in the timetable.'); continue }
      if (old && old.starts === set.starts && (set.ends === null || old.ends === set.ends) && (set.stage === null || old.stage === set.stage)) continue
      if (holder.sets.length > 1 || sets.length > 1) { leave(label, 'This artist has several sets under one entry. Change them in the timetable of the show.'); continue }
      const next = { starts: set.starts, ends: set.ends ?? old?.ends ?? null, stage: set.stage ?? old?.stage ?? null }
      add({ key: `${record.id}:lineup:set:${holder.entry_id}`, field: 'lineup', label: `Set time of ${at.artist}`, kind: note ? 'conflict' : old ? 'replace' : 'fill', from: old ? setText(old) : null, to: setText(next), note,
        step: { do: 'set', entry_id: holder.entry_id, item_id: old?.item_id ?? null, was: old ? { starts: old.starts, ends: old.ends } : null, set: next } })
    }
  })
}

// ---- The plan --------------------------------------------------------------------------------------------------------------

function newRecord(index: RecordIndex, row: FileRow, left: (label: string | null, reason: string) => void): NewRecord | null {
  const values: Record<string, Value> = {}
  const notes: string[] = []
  for (const field of KINDS[index.kind].fields) {
    const written = row.values[field.key]
    if (!field.column || !written || written === CLEAR) continue
    const read = field.check!(written)
    if (!read.ok) { left(field.label, read.error); if (field.required) return null; continue }
    const holder = field.verified ? holderOf(index, field.key, asText(read.value)) : undefined
    if (holder) { left(field.label, `This profile already belongs to ${holder.name}.`); continue }
    values[field.key] = read.value
  }
  const missing = KINDS[index.kind].fields.find((field) => field.required && isEmpty(values[field.key]))
  if (missing) { left(missing.label, `A new ${KINDS[index.kind].one} needs this.`); return null }
  if (values.region && !values.country) { delete values.region; left('Region', 'A region needs its country.') }
  for (const { key, label, alone } of POINT_FIELDS) if (values[key] && !values.coordinates) { delete values[key]; left(label, alone) }
  const doubt = values.coordinates ? coordinateWarning(row.values.coordinates) : null
  if (doubt) notes.push(doubt)
  if (index.kind === 'artists' && !values.spotify) notes.push('without Spotify')
  return { key: `new:${row.line}`, line: row.line, name: asText(values.name), values, notes }
}

export function planTransfer(index: RecordIndex, file: TransferFile, { choices = new Map(), create = false, groups = [], venues = [], artists = [], links = new Map(), now = new Date() }: {
  choices?: ReadonlyMap<number, RowChoice>
  /** New records only when the administrator asked for them. */
  create?: boolean
  groups?: ReadonlyArray<{ id: string; name: string }>
  venues?: readonly VenueChoice[]
  artists?: ReadonlyArray<{ id: string; name: string }>
  now?: Date
  /** By Spotify link, as far as they are known. */
  links?: ReadonlyMap<string, LinkCheck>
} = {}): TransferPlan {
  const plan: TransferPlan = { changes: [], creates: [], asks: [], undecided: 0, left: [], unchanged: 0, unknown: 0, newer: 0 }
  const groupNames = new Map<string, string[]>()
  for (const group of groups) groupNames.set(nameKey(group.name), [...(groupNames.get(nameKey(group.name)) ?? []), group.id])
  const artistNames = new Map<string, string[]>()
  for (const artist of artists) artistNames.set(nameKey(artist.name), [...(artistNames.get(nameKey(artist.name)) ?? []), artist.id])
  const fields = KINDS[index.kind].fields.filter((field) => field.column)
  const nameOf = (row: FileRow) => [row.values.name, row.values.title].find((name) => name && name !== CLEAR) ?? row.slug ?? `Row ${row.line}`

  const rows = file.rows.map((row) => {
    const match = matchRow(index, row)
    const choice = match.state === 'ask' ? choices.get(row.line) : undefined
    const id = match.state === 'found' ? match.id : choice && typeof choice === 'object' ? choice.id : null
    return { row, match, choice, record: id ? index.byId.get(id) ?? null : null }
  })
  const lines = new Map<string, number[]>()
  for (const { row, record } of rows) if (record) lines.set(record.id, [...(lines.get(record.id) ?? []), row.line])

  for (const { row, match, choice, record } of rows) {
    const dated = index.kind === 'shows' && record?.values.date ? { day: asText(record.values.date) } : {}
    const leave = (label: string | null, reason: string, clock?: Left['clock']) => plan.left.push({ line: row.line, name: record?.name ?? nameOf(row), ...dated, label, reason, ...(clock ? { clock } : {}) })
    if (match.state === 'ask') { plan.asks.push({ line: row.line, name: nameOf(row), match }); if (!choice) plan.undecided++ }
    if (!record) {
      if (match.state === 'left') { leave(null, match.reason); continue }
      if (match.state === 'ask' && (!choice || choice === 'skip')) continue
      if (match.state === 'new') plan.unknown++
      if (match.state === 'new' && !create) { leave(null, 'Not in Show Tracker.'); continue }
      const made = newRecord(index, row, leave)
      if (made) plan.creates.push(made)
      continue
    }
    const same = lines.get(record.id)!
    if (same.length > 1) { leave(null, `Rows ${same.join(' and ')} are the same ${KINDS[index.kind].one}.`); continue }
    let touched = false
    const add: Add = (change) => { touched = true; plan.changes.push({ recordId: record.id, name: record.name, ...dated, line: row.line, ...change }) }
    const refuse: Leave = (label, reason) => { touched = true; leave(label, reason) }
    for (const field of fields) {
      const written = row.values[field.key]
      if (!written) continue
      const outcome = compareField(index, field, record, written, row.check?.get(field.key), groupNames)
      if (outcome.state === 'newer') plan.newer++
      else if (outcome.state === 'left') { touched = true; leave(field.label, outcome.reason, outcome.clock === undefined ? undefined : { venue: { id: record.id, name: record.name }, zone: outcome.clock }) }
      else if (outcome.state === 'change') {
        add({ key: `${record.id}:${field.key}`, field: field.key, label: field.label, kind: outcome.kind, from: record.values[field.key] ?? null, to: outcome.to, alone: outcome.alone, note: outcome.note,
          ...(field.key === 'group' ? { group: { from: record.group_id ?? null, to: outcome.to === null ? null : groupNames.get(nameKey(asText(outcome.to)))![0] } } : {}) })
      }
    }
    if (index.kind === 'shows') {
      const newer = () => { plan.newer++ }
      const zone = comparePlace(index, record, row, venues, add, refuse, newer)
      compareStart(index, record, row, zone === undefined ? asText(record.values.time_zone) : zone, now, add, refuse, newer)
      const place = plan.changes.find((change) => change.key === `${record.id}:place`)
      // On another clock the stored start is written anew, and then its two times cannot disagree any more.
      if (place && zone !== undefined && zoneOfShow(zone) !== asText(record.values.time_zone) && record.written_time && record.written_time.slice(0, 5) !== asText(record.values.time) && !plan.changes.some((change) => change.key === `${record.id}:start`)) {
        plan.changes.splice(plan.changes.indexOf(place), 1)
        refuse('Venue', `The show has two start times, ${record.written_time.slice(0, 5)} on its page and ${asText(record.values.time)} stored, and the new venue has another clock. Correct the start time first.`)
      }
    }
    if (row.lineup && record.lineup) compareLineup(record, row.lineup, row.check?.get('lineup'), artistNames, (change) => add({ ...change, alone: change.kind === 'conflict', past: record.past }), refuse)
    if (index.kind === 'venues') {
      const region = plan.changes.find((change) => change.key === `${record.id}:region`), country = plan.changes.find((change) => change.key === `${record.id}:country`)
      if (region?.to && !record.values.country) {
        if (country?.to) region.needs = country.key
        else { plan.changes.splice(plan.changes.indexOf(region), 1); leave('Region', 'A region needs its country.') }
      }
      if (country && !country.to && !isEmpty(record.values.region)) {
        if (region && !region.to) country.needs = region.key
        else { plan.changes.splice(plan.changes.indexOf(country), 1); leave('Country', 'Clear the region as well.') }
      }
      joinPoint(plan, record, row, leave)
    }
    if (!touched) plan.unchanged++
  }
  dropSharedLinks(plan, fields)
  if (index.kind === 'artists') checkSpotifyLinks(plan, links)
  return plan
}

/** What belongs to a point: where it was read, and what it marks. */
const POINT_FIELDS = [
  { key: 'coordinates_source', label: 'Source of the coordinates', alone: 'A source needs its coordinates.', gone: (was: string) => `The source “${was}” is removed`, said: (to: string, was: string | null) => `Source: ${to}${was ? `, not ${was}` : ''}` },
  { key: 'coordinates_point', label: 'What the point marks', alone: 'This needs its coordinates.', gone: (was: string) => `That it marks the ${was} is removed`, said: (to: string, was: string | null) => `Marks the ${to}${was ? `, not the ${was}` : ''}` },
] as const

/** A point and what belongs to it are one decision: a new point never keeps, or loses, the old source without the review saying so. */
function joinPoint(plan: TransferPlan, record: TransferRecord, row: FileRow, leave: Leave) {
  const own = (key: string) => plan.changes.find((change) => change.key === `${record.id}:${key}`)
  const drop = (change: Change) => plan.changes.splice(plan.changes.indexOf(change), 1)
  const point = own('coordinates')
  for (const { key, label, alone, gone, said } of POINT_FIELDS) {
    const now = record.values[key] ?? null, change = own(key), written = row.values[key]
    if (!point) {
      if (change?.to && isEmpty(record.values.coordinates)) { drop(change); leave(label, alone) }
      continue
    }
    if (change) drop(change)
    // What the file says stands for the new point, also when it is the present value.
    const read = written && written !== CLEAR ? fieldOf('venues', key)!.check!(written) : null
    const to = !isEmpty(point.to) && read?.ok ? read.value : null
    if (isEmpty(to) && isEmpty(now)) continue
    point.also = { ...point.also, [key]: { from: now, to } }
    const same = sameValue(to, now)
    if (!isEmpty(now) && !same) point.alone = true
    point.note = sentence([point.note, to ? said(asText(to), isEmpty(now) || same ? null : asText(now)) : `${gone(asText(now))} with ${point.to ? 'the old point; the file gives none for the new one' : 'it'}`])
  }
  const doubt = point?.to ? coordinateWarning(row.values.coordinates) : null
  if (!point || !doubt) return
  point.note = sentence([point.note, doubt])
  const read = readCoordinates(row.values.coordinates)
  if (read.ok && read.decimals <= 2) point.alone = true
}

/** A profile Spotify does not have is left out. One with another name, or that could not be checked, is never approved from the start. */
function checkSpotifyLinks(plan: TransferPlan, links: ReadonlyMap<string, LinkCheck>) {
  const doubt = (link: Value | undefined, name: string) => {
    const check = isEmpty(link) ? undefined : links.get(asText(link))
    if (check?.state === 'unchecked') return 'Spotify could not be reached to check this profile'
    return check?.state === 'found' && looseKey(check.name) !== looseKey(name) ? `Spotify calls this artist “${check.name}”` : null
  }
  const missing = (link: Value | undefined) => !isEmpty(link) && links.get(asText(link))?.state === 'missing'
  plan.changes = plan.changes.filter((change) => {
    if (change.field !== 'spotify' || !missing(change.to)) return true
    plan.left.push({ line: change.line, name: change.name, label: change.label, reason: 'Spotify has no artist with this link.' })
    return false
  })
  for (const change of plan.changes) {
    const note = change.field === 'spotify' ? doubt(change.to, change.name) : null
    if (note) { change.alone = true; change.note = [change.note, note].filter(Boolean).join('. ') }
  }
  for (const made of plan.creates) {
    if (missing(made.values.spotify)) {
      delete made.values.spotify
      made.notes = ['without Spotify']
      plan.left.push({ line: made.line, name: made.name, label: 'Spotify', reason: 'Spotify has no artist with this link.' })
    }
    const note = doubt(made.values.spotify, made.name)
    if (note) made.notes.push(note)
  }
}

/** The Spotify links an import would save and Spotify has not been asked about. */
export const linksToCheck = (plan: TransferPlan, links: ReadonlyMap<string, LinkCheck>): string[] => [...new Set([
  ...plan.changes.flatMap((change) => (change.field === 'spotify' && !isEmpty(change.to) ? [asText(change.to)] : [])),
  ...plan.creates.flatMap((made) => (isEmpty(made.values.spotify) ? [] : [asText(made.values.spotify)])),
])].filter((link) => !links.has(link))

/** One profile is one artist: a link that two rows of the file claim is given to neither. An album may stand on several releases. */
function dropSharedLinks(plan: TransferPlan, fields: readonly TransferField[]) {
  if (!fields.some(({ key }) => key === 'soundcloud')) return
  for (const field of fields.filter((entry) => entry.verified)) {
    const claims = new Map<string, Array<{ name: string; line: number; drop: () => void }>>()
    const claim = (value: Value, name: string, line: number, drop: () => void) => { if (!isEmpty(value)) claims.set(asText(value), [...(claims.get(asText(value)) ?? []), { name, line, drop }]) }
    for (const change of plan.changes) if (change.field === field.key) claim(change.to, change.name, change.line, () => { plan.changes = plan.changes.filter((other) => other !== change) })
    for (const made of plan.creates) claim(made.values[field.key] ?? null, made.name, made.line, () => { delete made.values[field.key] })
    for (const [, list] of claims) {
      if (list.length < 2) continue
      for (const { name, line, drop } of list) { drop(); plan.left.push({ line, name, label: field.label, reason: `The file gives this link to ${list.map((entry) => entry.name).join(' and ')}.` }) }
    }
  }
}

/** What is approved at the start: only what fills an empty field. */
export const startApprovals = (plan: TransferPlan): Set<string> => new Set([...plan.changes.filter((change) => change.kind === 'fill' && !change.alone).map((change) => change.key), ...plan.creates.filter((made) => made.notes.every((note) => note === 'without Spotify')).map((made) => made.key)])

export const isApproved = (change: Change, approved: ReadonlySet<string>) => approved.has(change.key) && (!change.needs || approved.has(change.needs))

// ---- The request -----------------------------------------------------------------------------------------------------------

export interface RequestChange {
  id: string | null
  /** Only for a message about this record. */
  row: number
  name: string
  /** A show's start and place, each with what the review saw. */
  start?: { from: { start: string; written: string }; to: { date: string; time: string } }
  place?: { from: { venue_id: string | null; venue: string; city: string }; to: { venue_id: string | null; venue: string; city: string } }
  values: Record<string, { from: Value; to: Value }>
  lineup?: { revision: number; steps: LineupStep[] }
  /** Spotify's picture, with a new Spotify profile. */
  picture?: string
}

export function requestChanges(plan: TransferPlan, approved: ReadonlySet<string>, index: RecordIndex, links: ReadonlyMap<string, LinkCheck> = new Map()): RequestChange[] {
  const picture = (link: Value | undefined) => {
    const check = isEmpty(link) ? undefined : links.get(asText(link))
    return check?.state === 'found' && check.image ? { picture: check.image } : {}
  }
  const byRecord = new Map<string, RequestChange>()
  for (const change of plan.changes) {
    if (!isApproved(change, approved)) continue
    const request: RequestChange = byRecord.get(change.recordId) ?? { id: change.recordId, row: change.line, name: change.name.slice(0, 200), values: {} }
    const record = index.byId.get(change.recordId)!
    byRecord.set(change.recordId, request)
    if (change.step) {
      request.lineup ??= { revision: record.lineup!.revision, steps: [] }
      request.lineup.steps.push(change.step)
    } else if (change.start) {
      request.start = { from: { start: record.start!, written: record.written_time! }, to: change.start }
    } else if (change.place) {
      request.place = { from: { venue_id: record.venue_id ?? null, venue: asText(record.values.venue), city: asText(record.values.city) }, to: change.place }
    } else {
      request.values[change.field] = change.group ?? { from: change.from, to: change.to }
      Object.assign(request.values, change.also)
      if (change.field === 'spotify') Object.assign(request, picture(change.to))
    }
  }
  return [
    ...byRecord.values(),
    ...plan.creates.filter((made) => approved.has(made.key)).map((made) => ({ id: null, row: made.line, name: made.name.slice(0, 200), values: Object.fromEntries(Object.entries(made.values).map(([key, to]) => [key, { from: null, to }])), ...picture(made.values.spotify) })),
  ]
}
