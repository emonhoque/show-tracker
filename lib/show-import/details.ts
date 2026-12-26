// What a package says about a venue or an artist besides its name (V2.2.5). For a new one the values are taken over; for one that exists an empty
// field is filled, and a value that differs is offered as a replacement nobody has approved yet. Read with the rules of the directory files. Pure.
import { movesClock } from '@/lib/venue-dates/plan'
import { KINDS, asText, isEmpty, sameValue, type Value } from '@/lib/data-transfer/kinds'
import { nameKey } from '@/lib/entity-names'
import type { ImportArtist, ImportVenue } from '@/lib/show-import/contract'
import { suggestRegion } from '@/lib/venue-region'
import { suggestTimeZone } from '@/lib/venue-time-zone'

export type DetailKind = 'venue' | 'artist'
const DIRECTORY = { venue: 'venues', artist: 'artists' } as const
const definition = (kind: DetailKind, key: string) => KINDS[DIRECTORY[kind]].fields.find((field) => field.key === key)!

/** The readable values, and a sentence for each one that cannot be used. */
function readValues(kind: DetailKind, source: Record<string, Value | undefined>): { values: Record<string, Value>; refused: string[] } {
  const values: Record<string, Value> = {}
  const refused: string[] = []
  for (const [key, given] of Object.entries(source)) {
    if (isEmpty(given)) continue
    const field = definition(kind, key)
    const read = field.check!(asText(given).trim())
    if (read.ok) values[key] = read.value
    else refused.push(`${field.label} “${asText(given)}” is left out. ${read.error}`)
  }
  return { values, refused }
}

export function venueValues(venue: ImportVenue) {
  const read = readValues('venue', { address: venue.address, region: venue.region, country: venue.country, time_zone: venue.time_zone,
    other_names: (venue.other_names ?? []).filter((name) => nameKey(name) !== nameKey(venue.name)) })
  // A region is only stored with its country; the code of a state or province says which one that is.
  if (read.values.region && !read.values.country) {
    const known = suggestRegion(`${venue.city}, ${asText(read.values.region)}`)
    if (known) read.values.country = known.country
    else { read.refused.push(`Region “${asText(read.values.region)}” is left out. The package names no country.`); delete read.values.region }
  }
  return read
}

/** A new venue as it will be added. What the package leaves open is taken from the city where that leaves no doubt; the review shows it. */
export interface NewVenueRecord { name: string; city: string; address: string | null; region: string | null; country: string | null; time_zone: string | null; other_names: string[] }
export function newVenueRecord(venue: ImportVenue): NewVenueRecord {
  const { values } = venueValues(venue)
  const place = suggestRegion(venue.city)
  const region = (values.region as string | undefined) ?? (values.country ? null : place?.region ?? null)
  return {
    name: venue.name.trim(), city: venue.city.trim(), address: (values.address as string | undefined) ?? null, region,
    country: (values.country as string | undefined) ?? place?.country ?? null,
    time_zone: (values.time_zone as string | undefined) ?? suggestTimeZone(region ? `${venue.city.replace(/,.*$/, '')}, ${region}` : venue.city),
    other_names: (values.other_names as string[] | undefined) ?? [],
  }
}

export const artistValues = (artist: ImportArtist) => readValues('artist', { apple_music: artist.apple_music_url, soundcloud: artist.soundcloud_url })

export interface DetailChange {
  /** `venue:<ref>:region`: what an answer is kept under. */
  key: string
  kind: DetailKind
  ref: string
  id: string
  name: string
  field: string
  label: string
  from: Value
  to: Value
  /** `fill`: the field is empty now. `replace`: it holds something else, or the change reaches further, so it happens only when it is ticked. */
  type: 'fill' | 'replace'
}

/** `known`: the record's present values; a field that is not in it was never read, so nothing is offered for it. */
export function detailChangesOf(kind: DetailKind, ref: string, record: { id: string; name: string; known: Record<string, Value | undefined>; absent?: readonly string[]; hasShows?: boolean }, values: Record<string, Value>): DetailChange[] {
  return Object.entries(values).flatMap(([field, given]): DetailChange[] => {
    const from = record.known[field]
    if (from === undefined) return []
    let to = given
    if (field === 'other_names') {
      const names = Array.isArray(from) ? from : []
      const taken = new Set([record.name, ...names].map(nameKey))
      const added = (given as readonly string[]).filter((name) => !taken.has(nameKey(name)))
      if (!added.length) return []
      to = [...names, ...added].slice(0, 20)
    }
    if (sameValue(from, to)) return []
    // The clock of a venue that has shows is changed on the venue, together with their start times.
    if (field === 'time_zone' && movesClock(asText(from), asText(to), record.hasShows !== false)) return []
    // Another name is only added. A field marked as "there is none" is a decision somebody made: it is not filled in silently.
    const type = field === 'other_names' || (isEmpty(from) && !record.absent?.includes(field)) ? 'fill' : 'replace'
    return [{ key: `${kind}:${ref}:${field}`, kind, ref, id: record.id, name: record.name, field, label: definition(kind, field).label, from, to, type }]
  })
}

/** An empty field is filled unless it was unticked; a replacement needs its own tick. */
export const detailApproved = (change: DetailChange, answers: ReadonlyMap<string, boolean> | undefined) => answers?.get(change.key) ?? change.type === 'fill'
