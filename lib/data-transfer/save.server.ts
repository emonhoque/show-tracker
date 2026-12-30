import 'server-only'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { TRANSFER_LIMITS } from '@/lib/data-transfer/file'
import { KINDS, TRANSFER_KINDS, asText, fieldOf, isEmpty, type TransferKind, type Value } from '@/lib/data-transfer/kinds'
import { isSpotifyImageUrl } from '@/lib/entities'
import { hasShowStarted } from '@/lib/attendance'
import { nameKey } from '@/lib/entity-names'
import { zoneOfShow } from '@/lib/show-calendar'
import { readChunks } from '@/lib/statistics-read'
import { showClockOf, showLocalToUTC } from '@/lib/time'

// Turns the approved changes of a file into what public.run_data_import takes (V2.2.5). The page is not trusted: every new value is read again with
// the rules of its field, a field a file may not change is refused, and the database compares each old value once more while it saves.

const uuid = z.string().uuid()
const value = z.union([z.string().max(5000), z.array(z.string().max(300)).max(50), z.null()])
const clock = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/)
const set = z.strictObject({ starts: clock, ends: clock.nullable(), stage: z.string().max(80).nullable() })
const billing = z.enum(['headliner', 'support', 'local'])
const label = z.string().trim().min(1).max(40)
const step = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('add'), artist: z.string().trim().min(1).max(200), artist_id: uuid.nullable(), billing, set_label: label.nullable(), set: set.nullable() }),
  z.strictObject({ do: z.literal('billing'), entry_id: uuid, billing }),
  z.strictObject({ do: z.literal('label'), entry_id: uuid, set_label: label.nullable() }),
  z.strictObject({ do: z.literal('set'), entry_id: uuid, item_id: uuid.nullable(), was: z.strictObject({ starts: clock, ends: clock.nullable() }).nullable(), set }),
])
const site = z.strictObject({ venue_id: uuid.nullable(), venue: z.string().max(200), city: z.string().max(200) })
export const importRequestSchema = z.strictObject({
  operation: uuid,
  kind: z.enum(TRANSFER_KINDS),
  format: z.enum(['csv', 'json']),
  file_name: z.string().max(200),
  rows: z.number().int().min(1).max(TRANSFER_LIMITS.rows),
  /** The effect on members that was shown and is saved now (effects.server.ts). */
  print: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  changes: z.array(z.strictObject({
    id: uuid.nullable(),
    // Where it stands in the file, only for a message about it.
    row: z.number().int().min(0).max(1_000_000).optional(),
    name: z.string().max(200).optional(),
    values: z.record(z.string().max(40), z.strictObject({ from: value, to: value })),
    lineup: z.strictObject({ revision: z.number().int().min(0), steps: z.array(step).min(1).max(400) }).optional(),
    picture: z.string().max(2048).optional(),
    start: z.strictObject({ from: z.strictObject({ start: z.string().max(40).refine((text) => !Number.isNaN(Date.parse(text))), written: z.string().max(20) }), to: z.strictObject({ date: z.string().max(20), time: z.string().max(10) }) }).optional(),
    place: z.strictObject({ from: site, to: site }).optional(),
  })).min(1).max(TRANSFER_LIMITS.changes),
})
export type ImportRequest = z.infer<typeof importRequestSchema>

export interface LineupInput { entry_id: string | undefined; name: string; position: string; artist_id: string | null; set_tag: string | null; b2b_group: number | null }
export interface DatabaseChange { id: string | null; expected: Record<string, Value>; set: Record<string, Value>; lineup?: LineupInput[]; lineup_revision?: number; set_times?: unknown }
/** The present records the changes were worked out from: shows by id, and the venues and artists the file brings to them. */
export interface PresentRecords { shows: Map<string, StoredShow>; venues: Map<string, StoredVenue>; artists: Map<string, { spotify_id: string | null }> }
type Prepared = { ok: true; changes: DatabaseChange[]; present: PresentRecords } | { ok: false; status: number; error: string }

const no = (error: string, status = 400): Prepared => ({ ok: false, status, error })
const spotifyId = (link: Value) => (isEmpty(link) ? null : asText(link).slice(-22))
/** What a column holds for a value of the file: nothing is null, and other names are always a list. */
const stored = (kind: TransferKind, column: string, from: Value): Value =>
  column === 'spotify_id' ? spotifyId(from) : column === 'aliases' ? (Array.isArray(from) ? from : []) : isEmpty(from) ? null : from

/** The approved values of one record as columns: read again with the rules of their fields. A record that exists also gets the values that were seen. */
export function readChanges(kind: TransferKind, values: Readonly<Record<string, { from: Value; to: Value }>>, exists: boolean): { ok: true; expected: Record<string, Value>; set: Record<string, Value> } | { ok: false; error: string } {
  const result = { ok: true as const, expected: {} as Record<string, Value>, set: {} as Record<string, Value> }
  for (const [key, { from, to }] of Object.entries(values)) {
    const field = fieldOf(kind, key)
    if (!field?.column) return { ok: false, error: `A file cannot change "${key}".` }
    let next: Value = null
    if (field.key === 'group' && !isEmpty(to)) {
      if (!uuid.safeParse(to).success) return { ok: false, error: 'The group of a show is not valid.' }
      next = to
    } else if (!isEmpty(to)) {
      const read = field.check!(asText(to))
      if (!read.ok) return { ok: false, error: `${field.label}: ${read.error}` }
      next = read.value
    }
    if (field.required && isEmpty(next)) return { ok: false, error: `${field.label} cannot be empty.` }
    result.set[field.column] = stored(kind, field.column, next)
    if (exists) result.expected[field.column] = stored(kind, field.column, from)
  }
  return result
}

export const readPresent = async (db: SupabaseClient, ids: { shows: string[]; venues: string[]; artists: string[] }): Promise<PresentRecords> => ({
  shows: await readShows(db, ids.shows), venues: await readVenues(db, ids.venues), artists: await readArtists(db, ids.artists),
})

export async function prepareImport(db: SupabaseClient, request: ImportRequest): Promise<Prepared> {
  const { kind } = request
  const known = request.changes.flatMap(({ id }) => (id ? [id] : []))
  if (new Set(known).size !== known.length) return no('The import lists a record twice.')
  const present = await readPresent(db, {
    shows: kind === 'shows' ? request.changes.flatMap((change) => (change.id && needsShow(change) ? [change.id] : [])) : [],
    venues: request.changes.flatMap(({ place }) => place?.to.venue_id ?? []),
    artists: request.changes.flatMap(({ lineup }) => lineup?.steps.flatMap((step) => (step.do === 'add' && step.artist_id ? [step.artist_id] : [])) ?? []),
  })

  const changes: DatabaseChange[] = []
  for (const change of request.changes) {
    // Every refusal names the row and the record, so it can be found in the file.
    const at = [change.row && `Row ${change.row}`, change.name].filter(Boolean).join(', ')
    const refuse = (error: string, status = 400) => no(at ? `${at}: ${error}` : error, status)
    if (!change.id && !KINDS[kind].creates) return refuse('New shows come only through the AI Importer.')
    if (kind !== 'shows' && (change.start || change.place || change.lineup)) return refuse('This belongs to a show.')
    const read = readChanges(kind, change.values, Boolean(change.id))
    if (!read.ok) return refuse(read.error)
    const result: DatabaseChange = { id: change.id, expected: read.expected, set: read.set }
    if (change.picture !== undefined && result.set.spotify_id) {
      if (!isSpotifyImageUrl(change.picture)) return refuse('A picture in this import is not allowed.')
      result.set.image_url = change.picture
    }
    if (kind === 'shows' && needsShow(change)) {
      const show = present.shows.get(change.id!)
      if (!show) return refuse('This show no longer exists. Check the file again.', 409)
      const moved = moveShow(show, change, present.venues)
      if (!moved.ok) return refuse(moved.error, moved.status)
      Object.assign(result.expected, moved.expected); Object.assign(result.set, moved.set)
      if (change.lineup) {
        const unknown = change.lineup.steps.find((step) => step.do === 'add' && step.artist_id && !present.artists.has(step.artist_id))
        if (unknown?.do === 'add') return refuse(`The artist_id of ${unknown.artist} leads to no artist. Correct it, or leave it out.`)
        const built = buildLineup(show, change.lineup, moved.zone)
        if (!built.ok) return refuse(built.error, built.status)
        Object.assign(result, built.change)
      }
    }
    if (!result.lineup && !result.set_times && Object.keys(result.set).length === 0) return refuse('A change in this import is empty.')
    changes.push(result)
  }
  return { ok: true, changes, present }
}

type RequestedChange = ImportRequest['changes'][number]
/** Whether the present show decides what is saved, or whom it concerns. */
const needsShow = ({ start, place, lineup, values }: RequestedChange) => Boolean(start || place || lineup || values.group)

// ---- When and where (V2.3.1) ----------------------------------------------------------------------------------------------

export interface StoredVenue { id: string; name: string; city: string; region: string | null; country: string | null; time_zone: string | null; names: string[] }

async function readVenues(db: SupabaseClient, ids: readonly string[]): Promise<PresentRecords['venues']> {
  const rows = (await readChunks([...new Set(ids)], async (chunk) => {
    const { data, error } = await db.from('venues').select('id, name, city, region, country, time_zone, names:venue_aliases(alias)').in('id', chunk)
    if (error) throw error
    return (data ?? []) as unknown as Array<Omit<StoredVenue, 'names'> & { names: Array<{ alias: string }> }>
  })).flat()
  return new Map(rows.map((row) => [row.id, { ...row, names: [row.name, ...row.names.map(({ alias }) => alias)] }]))
}

async function readArtists(db: SupabaseClient, ids: readonly string[]): Promise<PresentRecords['artists']> {
  const rows = (await readChunks([...new Set(ids)], async (chunk) => {
    const { data, error } = await db.from('artists').select('id, spotify_id').in('id', chunk)
    if (error) throw error
    return (data ?? []) as Array<{ id: string; spotify_id: string | null }>
  })).flat()
  return new Map(rows.map((row) => [row.id, row]))
}

/** The columns of another start or place. The clock is read at the venue the show has afterwards; one without a start of its own keeps the date and clock it shows. */
function moveShow(show: StoredShow, { start, place }: RequestedChange, venues: PresentRecords['venues']): { ok: true; zone: string | null; expected: Record<string, Value>; set: Record<string, Value> } | { ok: false; status: number; error: string } {
  const bad = (error: string, status = 400) => ({ ok: false as const, status, error })
  const result = { ok: true as const, zone: show.zone, expected: {} as Record<string, Value>, set: {} as Record<string, Value> }
  if ((start && (Date.parse(start.from.start) !== Date.parse(show.date_time) || start.from.written !== show.time_local))
    || (place && (place.from.venue_id !== show.venue_id || place.from.venue !== show.venue || place.from.city !== show.city))) {
    return bad('It changed since the review. Check the file again. Nothing was saved.', 409)
  }
  // A new date brings a postponed or cancelled show back, which is not for a file to decide (FT-0293).
  if (start && show.lifecycle_status) return bad(`${show.title} was ${show.lifecycle_status}. Give it its new date with “Change status” in its menu. Nothing was saved.`, 409)
  if (place) {
    const [venue, city] = (['venue', 'city'] as const).map((key) => fieldOf('shows', key)!.check!(place.to[key]))
    if (!venue.ok || !city.ok) return bad(!venue.ok ? venue.error : (city as { error: string }).error)
    const record = place.to.venue_id ? venues.get(place.to.venue_id) : undefined
    if (place.to.venue_id && !record) return bad('The venue no longer exists. Check the file again.', 409)
    if (!record && show.venue_id) return bad('A show with a venue page keeps one.')
    if (record && !record.names.map(nameKey).includes(nameKey(asText(venue.value)))) return bad(`${record.name} has no such name. Check the file again.`, 409)
    result.zone = record?.time_zone ?? null
    Object.assign(result.expected, { venue: show.venue, city: show.city })
    Object.assign(result.set, { venue: venue.value, city: city.value })
    if (place.to.venue_id !== show.venue_id) { result.expected.venue_id = show.venue_id; result.set.venue_id = place.to.venue_id }
  }
  let next: { date: string; time: string } | null = null
  if (start) {
    const [date, time] = (['date', 'time'] as const).map((key) => fieldOf('shows', key)!.check!(start.to[key]))
    if (!date.ok || !time.ok) return bad(!date.ok ? date.error : (time as { error: string }).error)
    next = { date: asText(date.value), time: asText(time.value) }
  } else if (zoneOfShow(result.zone) !== zoneOfShow(show.zone)) {
    next = showClockOf(show.date_time, show.zone)
    if (next.time !== show.time_local.slice(0, 5)) return bad('It has two different start times, and the new venue has another clock. Correct its start time as well.')
  }
  if (next) {
    Object.assign(result.expected, { date_time: show.date_time, time_local: show.time_local })
    Object.assign(result.set, { date_time: showLocalToUTC(next.date, next.time, result.zone).toISOString(), time_local: next.time })
  }
  return result
}

// ---- Lineups ---------------------------------------------------------------------------------------------------------------

export interface StoredEntry { id: string; billed_name: string; billing: string | null; artist_id: string | null; set_tag: string | null; b2b_group: number | null }
export interface StoredShow {
  title: string; revision: number; zone: string | null
  date_time: string; lifecycle_status: LifecycleStatus | null; time_local: string; venue_id: string | null; venue: string; city: string; series_id: string | null
  entries: StoredEntry[]
  /** The billing record keeps the picture and link of an artist without a profile. */
  billed: Array<{ spotify_id?: string; spotify_url?: string; image_url?: string }>
  sets: Map<string, { entry_id: string | null; starts_at: string; ends_at: string | null }>
}

async function readShows(db: SupabaseClient, ids: string[]): Promise<Map<string, StoredShow>> {
  type Row = Pick<StoredShow, 'title' | 'date_time' | 'lifecycle_status' | 'time_local' | 'venue_id' | 'venue' | 'city' | 'series_id'> & { id: string; lineup_revision: number; show_artists: StoredShow['billed'] | null; place: { time_zone: string | null } | null
    lineup: Array<StoredEntry & { slot: number }>; items: Array<{ id: string; kind: string; entry_id: string | null; starts_at: string; ends_at: string | null }> }
  const rows = (await readChunks(ids, async (chunk) => {
    const { data, error } = await db.from('shows')
      .select('id, title, date_time, lifecycle_status, time_local, venue_id, venue, city, series_id, lineup_revision, show_artists, place:venues(time_zone), lineup:show_lineup(id, slot, billed_name, billing, artist_id, set_tag, b2b_group), items:show_schedule_items(id, kind, entry_id, starts_at, ends_at)')
      .in('id', chunk)
    if (error) throw error
    return (data ?? []) as unknown as Row[]
  })).flat()
  return new Map(rows.map(({ id, lineup, items, place, show_artists, lineup_revision, ...row }) => [id, {
    ...row, revision: lineup_revision, zone: place?.time_zone ?? null, entries: [...lineup].sort((a, b) => a.slot - b.slot), billed: Array.isArray(show_artists) ? show_artists : [],
    sets: new Map(items.filter((item) => item.kind === 'set').map((item) => [item.id, item])),
  }]))
}

/** The show has started, as it is stored or as this change makes it. */
export const isPastEither = (show: StoredShow, set: Record<string, Value>, now: Date) => [show.date_time, ...(set.date_time ? [asText(set.date_time)] : [])].some((start) => hasShowStarted(start, now))

const POSITION = { headliner: 'Headliner', support: 'Support', local: 'Local' } as const

function buildLineup(show: StoredShow, { revision, steps }: NonNullable<ImportRequest['changes'][number]['lineup']>, zone: string | null): { ok: true; change: Pick<DatabaseChange, 'lineup' | 'lineup_revision' | 'set_times'> } | { ok: false; status: number; error: string } {
  const changed = { ok: false as const, status: 409, error: 'The lineup changed since the review. Check the file again. Nothing was saved.' }
  if (show.revision !== revision) return changed
  const lineup = show.entries.map((entry, slot) => ({
    entry_id: entry.id as string | undefined, name: entry.billed_name, position: entry.billing ?? 'Support', artist_id: entry.artist_id, set_tag: entry.set_tag, b2b_group: entry.b2b_group,
    ...(entry.artist_id ? {} : { spotify_id: show.billed[slot]?.spotify_id, spotify_url: show.billed[slot]?.spotify_url, image_url: show.billed[slot]?.image_url }),
  }))
  const times: unknown[] = []
  // What the review saw is read on the present clock, what is saved on the one the show has afterwards.
  const at = (local: string, on = zone) => showLocalToUTC(local.slice(0, 10), local.slice(11), on).toISOString()
  const timed = (next: { starts: string; ends: string | null; stage: string | null }) => ({ starts_at: at(next.starts), ends_at: next.ends && at(next.ends), stage: next.stage })
  let written = false
  for (const step of steps) {
    if (step.do === 'add') {
      lineup.push({ entry_id: undefined, name: step.artist, position: POSITION[step.billing], artist_id: step.artist_id, set_tag: step.set_label, b2b_group: null })
      written = true
      if (step.set) times.push({ slot: lineup.length - 1, entry_id: null, item_id: null, was: null, ...timed(step.set) })
      continue
    }
    const slot = lineup.findIndex((entry) => entry.entry_id === step.entry_id)
    if (slot < 0) return changed
    if (step.do === 'billing') { lineup[slot].position = POSITION[step.billing]; written = true }
    else if (step.do === 'label') { lineup[slot].set_tag = step.set_label; written = true }
    else {
      const old = step.item_id ? show.sets.get(step.item_id) : null
      // The review saw clocks to the minute; the stored instant is what the database compares.
      if (step.item_id && (!old || !step.was || Math.floor(Date.parse(old.starts_at) / 60000) !== Date.parse(at(step.was.starts, show.zone)) / 60000)) return changed
      times.push({ slot, entry_id: step.entry_id, item_id: step.item_id, was: old ? { starts_at: old.starts_at, ends_at: old.ends_at } : null, ...timed(step.set) })
    }
  }
  if (lineup.length > 200) return { ok: false, status: 400, error: 'A lineup has at most 200 artists.' }
  return { ok: true, change: { ...(written ? { lineup, lineup_revision: revision } : {}), ...(times.length ? { set_times: times } : {}) } }
}
