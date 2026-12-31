// What a directory file can carry (V2.2.5, DEC-951): for each kind of record its fields, which of them a file may change, and how a written value
// is read. The page, the files and the save all use these definitions. Client-safe; nothing here reads or saves.
import { parseAppleMusicProfileUrl, normalizeAppleArtistLink } from '@/lib/apple-music'
import { normalizeAppleReleaseLink, parseAppleMusicReleaseUrl } from '@/lib/apple-music-release'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { isSpotifyArtistId, spotifyArtistUrl } from '@/lib/entities'
import { parseSoundCloudProfileUrl } from '@/lib/soundcloud'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { TICKET_PROVIDERS } from '@/lib/ticket-providers'
import { validateCity, validateDate, validateNotes, validateTime, validateTitle, validateUrl, validateVenue, type ValidationResult } from '@/lib/validation'
import { GUIDE_NOTE_MAX, POINT_KINDS, readCoordinates, readGuidePlaces } from '@/lib/venue-guide'
import { normalizeCountryInput } from '@/lib/venue-region'

export const TRANSFER_KINDS = ['artists', 'venues', 'groups', 'shows', 'releases'] as const
export type TransferKind = (typeof TRANSFER_KINDS)[number]

/** One value of a record: a text, a list (other names of a venue) or nothing. */
export type Value = string | readonly string[] | null
export type Checked = { ok: true; value: Value } | { ok: false; error: string }

export interface TransferField {
  /** The column in the file. */
  key: string
  label: string
  /** The column in the database; absent for a field that is only exported for reading. */
  column?: string
  /** One half of something that is changed as a whole (V2.3.1): the start of a show is its date and time, its place the venue and city. */
  part?: 'start' | 'place'
  /** A record cannot be without it. */
  required?: true
  /** A linked profile counts as verified: replacing it is always a decision of its own. */
  verified?: true
  list?: true
  /** A list whose order says something: stations and parking, the best first. */
  ordered?: true
  check?: (text: string) => Checked
}

export interface KindDefinition {
  label: string
  one: string
  /** The name of the id column, which also says what a CSV file lists. */
  id: string
  /** Whether a file may bring new records. New shows come only through the AI Importer. */
  creates: boolean
  fields: readonly TransferField[]
}

const good = (value: Value): Checked => ({ ok: true, value })
const bad = (error: string): Checked => ({ ok: false, error })
const text = (max: number) => (value: string): Checked => (value.length > max ? bad(`At most ${max} characters.`) : good(value))
const oneLine = (max: number) => (value: string) => text(max)(value.replace(/\s+/g, ' '))
const oneOf = (options: readonly string[]) => (value: string): Checked =>
  options.includes(value.toLowerCase()) ? good(value.toLowerCase()) : bad(`Use one of: ${options.join(', ')}.`)

/** A Spotify artist link, a spotify: address or the bare id, as the link that is stored. */
export function readSpotifyArtist(input: string): Checked {
  const id = /^(?:https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?artist\/|spotify:artist:)?([A-Za-z0-9]{22})(?:[/?#].*)?$/.exec(input)?.[1]
  return isSpotifyArtistId(id) ? good(spotifyArtistUrl(id)) : bad('This is not a link to a Spotify artist.')
}
function readAppleArtist(input: string): Checked {
  const parsed = parseAppleMusicProfileUrl(input)
  if (!parsed.ok) return bad(parsed.error)
  const link = normalizeAppleArtistLink(input, parsed.id)
  return link ? good(link) : bad('This is not a link to an Apple Music artist.')
}
function readSoundCloud(input: string): Checked {
  const parsed = parseSoundCloudProfileUrl(input)
  return parsed.ok ? good(parsed.url) : bad(parsed.error)
}
function readAppleRelease(input: string): Checked {
  const parsed = parseAppleMusicReleaseUrl(input)
  if (!parsed.ok) return bad(parsed.error)
  const link = normalizeAppleReleaseLink(input, parsed.kind, parsed.id)
  return link ? good(link) : bad('Use the link to the album, or to the song inside its album.')
}
function readNames(input: string): Checked {
  const names = [...new Set(input.split('|').map((name) => name.trim().replace(/\s+/g, ' ')).filter(Boolean))]
  return names.length > 20 ? bad('List at most 20 other names.') : names.some((name) => name.length > 200) ? bad('A name has at most 200 characters.') : good(names)
}
const link = (input: string): Checked => {
  const result = validateUrl(input)
  return result.isValid && result.sanitizedValue ? good(result.sanitizedValue) : bad(`${result.error ?? 'Enter a valid URL'}.`)
}

/** The rules of Add and Edit Show. */
const form = (validate: (value: string) => ValidationResult) => (input: string): Checked => {
  const result = validate(input)
  return result.isValid ? good(result.sanitizedValue ?? input) : bad(`${result.error ?? 'This is not valid'}.`)
}
/** A day that exists, as 2027-06-12. */
function readDay(input: string): Checked {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input) || Number.isNaN(Date.parse(input)) || new Date(input).toISOString().slice(0, 10) !== input) return bad('Write a date that exists, for example 2027-06-12.')
  return form(validateDate)(input)
}
function readClock(input: string): Checked {
  const result = validateTime(input)
  return result.isValid ? good(input.padStart(5, '0')) : bad('Write the time as hours and minutes, for example 19:30.')
}

const read = (key: string, label: string): TransferField => ({ key, label })

export const KINDS: Record<TransferKind, KindDefinition> = {
  artists: {
    label: 'Artists', one: 'artist', id: 'artist_id', creates: true,
    fields: [
      { key: 'name', label: 'Name', column: 'artist_name', required: true, check: oneLine(200) },
      { key: 'note', label: 'Note', column: 'disambiguation', check: oneLine(80) },
      { key: 'spotify', label: 'Spotify', column: 'spotify_id', verified: true, check: readSpotifyArtist },
      { key: 'apple_music', label: 'Apple Music', column: 'apple_music_url', verified: true, check: readAppleArtist },
      { key: 'soundcloud', label: 'SoundCloud', column: 'soundcloud_url', verified: true, check: readSoundCloud },
      read('genres', 'Genres'), read('followers', 'Followers'), read('tracked', 'Release tracking'), read('shows', 'Shows'), read('picture', 'Picture'),
    ],
  },
  venues: {
    label: 'Venues', one: 'venue', id: 'venue_id', creates: true,
    fields: [
      { key: 'name', label: 'Name', column: 'name', required: true, check: oneLine(200) },
      { key: 'city', label: 'City', column: 'city', required: true, check: oneLine(100) },
      { key: 'address', label: 'Address', column: 'address', check: oneLine(200) },
      { key: 'region', label: 'Region', column: 'region', check: oneLine(60) },
      { key: 'country', label: 'Country', column: 'country', check: (value) => {
        const code = normalizeCountryInput(value)
        return code ? good(code) : bad('Use a two-letter country code, for example US.')
      } },
      { key: 'time_zone', label: 'Time zone', column: 'time_zone', check: (value) => (isCalendarTimeZone(value) ? good(value) : bad('Use a full zone name, for example America/Chicago.')) },
      { key: 'other_names', label: 'Other names', column: 'aliases', list: true, check: readNames },
      // Where it is and how to get there (MIG-128). The days they were checked are set by saving, so a file only carries them for reading.
      { key: 'coordinates', label: 'Coordinates', column: 'coordinates', check: readCoordinates },
      { key: 'coordinates_point', label: 'What the point marks', column: 'coordinates_point', check: oneOf(POINT_KINDS) },
      { key: 'coordinates_source', label: 'Source of the coordinates', column: 'coordinates_source', check: oneLine(120) },
      { key: 'website', label: 'Website', column: 'website_url', check: link },
      { key: 'directions_page', label: 'Official directions page', column: 'directions_url', check: link },
      { key: 'stations', label: 'Stations nearby', column: 'stations', list: true, ordered: true, check: readGuidePlaces },
      { key: 'transit_note', label: 'Transit tips', column: 'transit_note', check: text(GUIDE_NOTE_MAX) },
      { key: 'parking', label: 'Parking', column: 'parking_places', list: true, ordered: true, check: readGuidePlaces },
      { key: 'parking_note', label: 'Parking tips', column: 'parking_note', check: text(GUIDE_NOTE_MAX) },
      { key: 'places_source', label: 'Source of stations and parking', column: 'places_source', check: oneLine(120) },
      { key: 'entry_note', label: 'Bags and entry', column: 'entry_note', check: text(GUIDE_NOTE_MAX) },
      { key: 'access_note', label: 'Accessibility', column: 'access_note', check: text(GUIDE_NOTE_MAX) },
      read('coordinates_checked', 'Coordinates checked'), read('guide_checked', 'Guide checked'), read('shows', 'Shows'), read('picture', 'Picture'),
    ],
  },
  groups: {
    label: 'Groups, tours and festivals', one: 'group', id: 'group_id', creates: true,
    fields: [
      { key: 'name', label: 'Name', column: 'name', required: true, check: oneLine(120) },
      { key: 'type', label: 'Type', column: 'type', required: true, check: oneOf(['tour', 'festival', 'other']) },
      { key: 'description', label: 'Description', column: 'description', check: text(2000) },
      read('first_date', 'First date'), read('last_date', 'Last date'), read('shows', 'Shows'), read('artwork', 'Artwork'),
    ],
  },
  shows: {
    label: 'Shows', one: 'show', id: 'show_id', creates: false,
    fields: [
      { key: 'title', label: 'Title', column: 'title', required: true, check: form(validateTitle) },
      { key: 'date', label: 'Date', part: 'start', required: true, check: readDay },
      { key: 'time', label: 'Time', part: 'start', required: true, check: readClock },
      { key: 'venue', label: 'Venue', part: 'place', required: true, check: form(validateVenue) },
      { key: 'city', label: 'City', part: 'place', required: true, check: form(validateCity) },
      read('time_zone', 'Time zone'),
      // For reading only (FT-0293): a file never postpones, cancels or restores a show, whatever it says or leaves out.
      read('status', 'Status'),
      { key: 'group', label: 'Group', column: 'series_id', check: oneLine(120) },
      { key: 'ticket_link', label: 'Ticket link', column: 'ticket_url', check: link },
      { key: 'ticket_provider', label: 'Ticket provider', column: 'ticket_provider', check: (value) => {
        const found = TICKET_PROVIDERS.find(({ key, name }) => key === value.toLowerCase() || name.toLowerCase() === value.toLowerCase())
        return found ? good(found.key) : bad(`Use one of: ${TICKET_PROVIDERS.map(({ key }) => key).join(', ')}.`)
      } },
      { key: 'photo_link', label: 'Photo link', column: 'google_photos_url', check: link },
      { key: 'notes', label: 'Notes', column: 'notes', check: (value) => { const result = validateNotes(value); return result.isValid ? good(result.sanitizedValue ?? value) : bad(`${result.error}.`) } },
      read('poster', 'Poster'),
    ],
  },
  releases: {
    label: 'Releases', one: 'release', id: 'release_id', creates: false,
    fields: [
      read('title', 'Title'), read('artist', 'Artist'), read('type', 'Type'), read('date', 'Date'), read('spotify', 'Spotify'),
      { key: 'apple_music', label: 'Apple Music', column: 'apple_music_url', verified: true, check: readAppleRelease },
    ],
  },
}

export const fieldOf = (kind: TransferKind, key: string): TransferField | undefined => KINDS[kind].fields.find((field) => field.key === key)
/** Whether a file can change it. The rest is exported for reading. */
export const canChange = (field: TransferField): boolean => Boolean(field.column || field.part)
export const isTransferKind = (value: unknown): value is TransferKind => TRANSFER_KINDS.includes(value as TransferKind)

/** A record as the app has it now. */
export interface TransferRecord {
  id: string
  slug: string | null
  name: string
  /** What tells two records of one name apart. */
  detail: string | null
  values: Record<string, Value>
  /** Fields an administrator has answered with "there is none": a link for them is asked about, never filled in. */
  absent?: string[]
  /** Shows only: whether it has started, the id of its group, and its lineup with set times. */
  past?: boolean
  group_id?: string | null
  lineup?: LineupRecord
  /** Shows only: the stored start, the written time beside it (they can differ, DR-519), and the venue record. */
  start?: string
  written_time?: string
  venue_id?: string | null
  /** Shows only: postponed or cancelled. */
  status?: LifecycleStatus | null
}

/** A venue a show may be moved to, with every name it is found by. */
export interface VenueChoice { id: string; name: string; city: string; other_names: string[]; time_zone: string | null }

/** One artist of a show with its sets, as files carry them. Clocks are the venue's. */
export interface LineupRecordEntry {
  entry_id: string
  artist: string
  artist_id: string | null
  billing: 'headliner' | 'support' | 'local'
  set_label: string | null
  b2b: number | null
  sets: Array<{ item_id: string; starts: string; ends: string | null; stage: string | null }>
}
/** `by_name`: sets the timetable has by name only, without a lineup entry. A file does not carry them. */
export interface LineupRecord { revision: number; entries: LineupRecordEntry[]; by_name?: string[] }

/** What the page works on: every record of one kind, and the groups and venues a show may be put in. */
export interface TransferRecords { kind: TransferKind; records: TransferRecord[]; groups?: Array<{ id: string; name: string }>; venues?: VenueChoice[]; /** Shows only: every artist, to find the profile of an added name. */ artists?: Array<{ id: string; name: string }> }

export const asText = (value: Value | undefined): string => (value == null ? '' : typeof value === 'string' ? value : value.join(' | '))
export const isEmpty = (value: Value | undefined): boolean => value == null || value.length === 0
/** The same value, whatever the letter case of a list's entries and, unless it is `ordered`, their order. */
export function sameValue(a: Value | undefined, b: Value | undefined, ordered = false): boolean {
  if (isEmpty(a) || isEmpty(b)) return isEmpty(a) === isEmpty(b)
  if (typeof a === 'string' || typeof b === 'string') return a === b
  const plain = (list: readonly string[]) => { const small = list.map((entry) => entry.toLowerCase()); return (ordered ? small : small.sort()).join('|') }
  return plain(a!) === plain(b!)
}
