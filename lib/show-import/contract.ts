// The one contract of a show package (MAINT-17, DEC-282; version 2 since V2.2.5, DEC-946). The validator, the downloadable JSON Schema, the
// example and the limits quoted by the instructions all come from this file. Client-safe: no server imports.
//
// Two versions are read. Version 1 is frozen in contract-v1.ts; its times are Eastern. Version 2 has every version 1 field with the same meaning,
// except that a date and time are the venue's own clock. So both open as one ImportManifest, and only its schema_version tells them apart.
//
// Structure and types are strict (unknown keys refused, references must exist). Field values that the application's own show rules refuse (a short
// title, an unknown time zone, a date out of range, a missing time) are NOT contract errors: the review reports them where they can be corrected.
import { z } from 'zod'
import { PRESALE_TYPES } from '@/lib/presales'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import { TICKET_PROVIDERS } from '@/lib/ticket-providers'
import { BILLINGS } from '@/lib/show-import/billing'
import { manifestSchemaV1 } from '@/lib/show-import/contract-v1'
import { IMPORT_LIMITS } from '@/lib/show-import/limits'
import { GROUP_TYPES, posterPathPattern } from '@/lib/show-import/package-words'

export { GROUP_TYPES, IMPORT_LIMITS, posterPathPattern }
export { BILLINGS, BILLING_POSITION, type Billing } from '@/lib/show-import/billing'

export const IMPORT_SCHEMA_VERSION = 2
export const MANIFEST_FILENAME = 'shows.json'
export const POSTER_FOLDER = 'posters'
export const SCHEDULE_EXTRA_KINDS = ['doors', 'other'] as const

const ref = z.string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, 'Use 1 to 64 letters, digits, dots, hyphens or underscores, starting with a letter or digit.')
  .describe('Package-local identifier, unique within its list. Chosen by whoever prepares the package; never a Show Tracker ID.')

const nullableText = (max: number, description: string) =>
  z.string().max(max).nullable().optional().describe(description)
const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/, 'Use a full local date and time, for example 2027-06-13T00:30.')

export const venueSchema = z.strictObject({
  ref,
  name: z.string().max(300).describe('Established venue name. Omit a redundant city qualifier when the venue is unambiguous.'),
  city: z.string().max(100).describe('City without the state or country (for example "Boston").'),
  address: nullableText(300, 'Street address when the source gives one.'),
  region: nullableText(60, 'State or province in its short form (for example "IL").'),
  country: nullableText(60, 'Two-letter country code (for example "US").'),
  time_zone: nullableText(100, 'Full time zone name of the venue (for example "America/Chicago"). Never an abbreviation such as CST.'),
  other_names: z.array(z.string().min(1).max(200)).max(10).optional().describe('Other names the source uses for this venue.'),
}).describe('A venue used by one or more shows.')

export const artistSchema = z.strictObject({
  ref,
  name: z.string().max(300).describe('Artist name exactly as billed in the source.'),
  spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/, 'A Spotify artist ID has 22 letters and digits.').nullable().optional()
    .describe('Spotify artist ID (22 characters) ONLY when it appears in the source. Never guess or look one up; Show Tracker suggests profiles during review.'),
  apple_music_url: nullableText(500, 'Apple Music artist page, ONLY when it appears in the source.'),
  soundcloud_url: nullableText(500, 'SoundCloud profile (https://soundcloud.com/name), ONLY when it appears in the source.'),
  disambiguation: nullableText(80, 'Short note that tells apart two different artists with the same name (for example a city). Omit when not needed.'),
}).describe('An artist performing in one or more shows.')

export const groupSchema = z.strictObject({
  ref,
  name: z.string().max(200).describe('Tour or festival name as the source writes it.'),
  type: z.enum(GROUP_TYPES).describe('tour: two or more shows of one tour, all in the same city (never for stops in different cities); festival: two or more days of one festival (each day is its own show); other: a relationship the source states between two or more shows, such as a residency.'),
  description: nullableText(2000, 'Optional short description from the source.'),
}).describe('A proposed group of two or more shows: a tour whose shows are all in one city, a multi-day festival, or a stated relationship. Never for a lone show. The administrator approves it during review.')

export const lineupEntrySchema = z.strictObject({
  artist: ref.describe('The ref of an entry in "artists". An artist who plays twice is listed twice.'),
  billing: z.enum(BILLINGS).describe('headliner: the primary act and explicitly advertised co-headliners. support: openers, special guests and any confirmed act whose billing is uncertain. local: only an explicitly identified local support act.'),
  billed_name: nullableText(300, 'Only when the show bills the artist under a different name than artists[].name.'),
  set_label: nullableText(40, 'Label of this set, for example "Sunset set".'),
  b2b: z.number().int().min(1).max(100).nullable().optional().describe('Back-to-back set: entries of one show with the same number play together. At least two entries need the number.'),
  starts: localTime.nullable().optional().describe('Set time as the full local date and time at the venue. A set after midnight has the next date.'),
  ends: localTime.nullable().optional().describe('End of the set, in the same form.'),
  stage: nullableText(80, 'Stage or room of this set.'),
})

export const scheduleEntrySchema = z.strictObject({
  kind: z.enum(SCHEDULE_EXTRA_KINDS).describe('doors: when the doors open. other: anything else that is not an artist\'s set, such as a fireworks show.'),
  label: nullableText(200, 'What it is called. Required for "other".'),
  starts: localTime.describe('Full local date and time at the venue.'),
  ends: localTime.nullable().optional(),
  stage: nullableText(80, 'Stage or room.'),
}).describe('A timetable entry that is not an artist\'s set.')

export const presaleSchema = z.strictObject({
  type: z.enum(PRESALE_TYPES).describe('Who the presale is for.'),
  starts: localTime.describe('Full local date and time the presale starts, in time_zone.'),
  time_zone: nullableText(100, 'Full name of the time zone the presale time is given in. Omit it when it is the zone of the venue.'),
  provider: z.string().min(1).max(60).describe('Who sells it, for example "Ticketmaster".'),
  link: nullableText(500, 'https address of the presale.'),
  code: nullableText(40, 'Code, only when the source publishes it for everybody. Never a personal or single-use code.'),
}).describe('A ticket presale. It stays off until the administrator turns it on during review.')

export const showSchema = z.strictObject({
  import_id: ref.describe('Package-local show identifier, unique within the package (for example "show-001").'),
  title: z.string().max(300).describe('Show title. Usually "Headliner" or "Headliner: Tour name", 2 to 100 characters.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').describe('Calendar date of the show at the venue (YYYY-MM-DD). One show per date: list each festival day separately.'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Use 24-hour HH:MM.').nullable().optional()
    .describe('Start on the clock of the venue (24-hour HH:MM), never converted. Use advertised doors when there is no distinct show time. Null only when no reliable time can be established.'),
  venue: ref.describe('The ref of an entry in "venues".'),
  lineup: z.array(lineupEntrySchema).max(IMPORT_LIMITS.lineup).describe('Every performer confirmed for this specific show, in billing order, headliners first. May be empty when none is confirmed.'),
  schedule: z.array(scheduleEntrySchema).max(100).optional().describe('Doors and other timetable entries that are not an artist\'s set.'),
  group: ref.nullable().optional().describe('The ref of an entry in "groups" only when the show qualifies: one of two or more shows of the same tour that are all in the same city, or one of two or more days of a festival. Omit or null for a lone tour stop, a single festival day, or any stop of a tour whose stops are in more than one city; keep an advertised tour name in the title instead.'),
  ticket_url: nullableText(2048, 'Ticket page address (http or https) when the source gives one.'),
  ticket_provider: z.enum(TICKET_PROVIDERS.map(({ key }) => key) as [string, ...string[]]).nullable().optional()
    .describe('Ticketing company, only when certain: ' + TICKET_PROVIDERS.map(({ key, name }) => `${key} (${name})`).join(', ') + '.'),
  presales: z.array(presaleSchema).max(10).optional().describe('Presales that have not started yet.'),
  photos_url: nullableText(2048, 'Address of a shared photo album. Only for a show in the past.'),
  notes: nullableText(2000, 'Short public note from the source, at most 500 characters (for example "18+ · No re-entry"). Not for uncertainty: use review_flags.'),
  poster: z.string().regex(posterPathPattern, 'Use posters/<file name>.jpg, .jpeg, .png or .webp.').nullable().optional()
    .describe('Path of the poster image inside the ZIP, for example "posters/show-001.jpg". Several shows may use the same poster.'),
  review_flags: z.array(z.string().min(1).max(300)).max(IMPORT_LIMITS.reviewFlags).optional()
    .describe('Only actionable uncertainty the administrator must check, such as conflicting dates, times or age limits, an uncertain artist or venue identity, or a missing required fact. Not for routine defaults, a missing poster or Spotify ID, or an advertised doors time.'),
}).describe('One show on one date at one venue.')

export const manifestSchema = z.strictObject({
  schema_version: z.literal(IMPORT_SCHEMA_VERSION).describe(`Always ${IMPORT_SCHEMA_VERSION} for this format.`),
  source: nullableText(500, 'Optional note on where the information came from (for example "Venue newsletter, March 2027").'),
  venues: z.array(venueSchema).max(IMPORT_LIMITS.venues),
  artists: z.array(artistSchema).max(IMPORT_LIMITS.artists),
  groups: z.array(groupSchema).max(IMPORT_LIMITS.groups).optional(),
  shows: z.array(showSchema).min(1, 'The package lists no shows.').max(IMPORT_LIMITS.shows),
}).describe(`Show Tracker show import manifest, schema version ${IMPORT_SCHEMA_VERSION}.`)

/** An opened package of either version. A version 1 package has none of the newer fields, and its dates and times are Eastern. */
export type ImportManifest = Omit<z.infer<typeof manifestSchema>, 'schema_version'> & { schema_version: 1 | 2 }
export type ImportVenue = z.infer<typeof venueSchema>
export type ImportArtist = z.infer<typeof artistSchema>

/** The JSON Schema (draft 2020-12) generated from the contract: the downloadable machine-readable definition. */
export function importJsonSchema(): Record<string, unknown> {
  return {
    $id: `https://show-tracker.app/schemas/show-import-v${IMPORT_SCHEMA_VERSION}.json`,
    title: `Show Tracker show import, schema version ${IMPORT_SCHEMA_VERSION}`,
    ...z.toJSONSchema(manifestSchema, { target: 'draft-2020-12' }),
  }
}

export interface ContractIssue { path: string; message: string }

const pathText = (path: readonly PropertyKey[]) =>
  path.reduce<string>((text, part) => (typeof part === 'number' ? `${text}[${part}]` : text ? `${text}.${String(part)}` : String(part)), '')

const KIND_NAMES: Record<string, string> = { array: 'a list', object: 'an object', string: 'text', number: 'a number', boolean: 'true or false' }

/** The validator's own wording said in words; a message written in this contract stays as it is. */
function plainMessage(issue: z.core.$ZodIssue, raw: unknown): string {
  if (!/^(?:Invalid (?:input|option)|Too (?:big|small)|Unrecognized key)/.test(issue.message)) return issue.message
  const value = issue.path.reduce<unknown>((at, part) => (at as Record<PropertyKey, unknown> | null | undefined)?.[part], raw)
  if (value === undefined) return 'This is missing.'
  if (issue.code === 'invalid_type') return `This must be ${KIND_NAMES[issue.expected] ?? issue.expected}.`
  if (issue.code === 'invalid_value') return `Use one of: ${issue.values.map(String).join(', ')}.`
  if (issue.code === 'too_big') return issue.origin === 'array' ? `Too many entries: ${issue.maximum} at most.` : issue.origin === 'number' ? `${issue.maximum} at most.` : `Too long: ${issue.maximum} characters at most.`
  if (issue.code === 'too_small') return issue.origin === 'number' ? `${issue.minimum} at least.` : 'This is empty.'
  if (issue.code === 'unrecognized_keys') return `The format has no ${issue.keys.map((key) => `"${key}"`).join(', ')}.`
  return issue.message
}

export type ParseResult = { ok: true; manifest: ImportManifest } | { ok: false; issues: ContractIssue[]; elsewhere?: 'import' }

/**
 * Parses manifest text against the contract and checks its references. Returns the manifest or every issue found (at
 * most 50), each with the JSON path, so the administrator or the external tool can fix the package.
 */
export function parseManifest(text: string): ParseResult {
  const refuse = (message: string, path = ''): ParseResult => ({ ok: false, issues: [{ path, message }] })
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''))
  } catch (error) {
    return refuse(`The manifest is not valid JSON (${error instanceof Error ? error.message : 'parse error'}).`)
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return refuse('The manifest must be a JSON object.')
  if ('show_tracker_export' in raw) return { ...refuse('This is a Show Tracker export, not a show package. Open it under Import.'), elsewhere: 'import' } as ParseResult
  if ('show_tracker_personal_export' in raw) return refuse('This is the export of a member’s own data. It is for reading and cannot be imported.')
  const version = (raw as Record<string, unknown>).schema_version
  if (version !== 1 && version !== IMPORT_SCHEMA_VERSION) {
    return refuse(version === undefined ? 'The manifest has no schema_version. This importer reads versions 1 and 2.'
      : `schema_version ${JSON.stringify(version)} is not supported. This importer reads versions 1 and 2; download the current schema and instructions.`, 'schema_version')
  }
  const parsed = (version === 1 ? manifestSchemaV1 : manifestSchema).safeParse(raw)
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.slice(0, 50).map((issue) => ({ path: pathText(issue.path), message: plainMessage(issue, raw) })) }
  }
  const manifest: ImportManifest = parsed.data
  const issues = referenceIssues(manifest)
  return issues.length ? { ok: false, issues: issues.slice(0, 50) } : { ok: true, manifest }
}

/** Unique refs and import ids, every reference pointing at an existing entry, and back-to-back sets that are complete. */
export function referenceIssues(manifest: ImportManifest): ContractIssue[] {
  const issues: ContractIssue[] = []
  const unique = (list: readonly { ref: string }[], name: string) => {
    const seen = new Set<string>()
    list.forEach((entry, i) => {
      if (seen.has(entry.ref)) issues.push({ path: `${name}[${i}].ref`, message: `The ref "${entry.ref}" is used twice in ${name}.` })
      seen.add(entry.ref)
    })
    return seen
  }
  const venues = unique(manifest.venues, 'venues')
  const artists = unique(manifest.artists, 'artists')
  const groups = unique(manifest.groups ?? [], 'groups')
  const ids = new Set<string>()
  manifest.shows.forEach((show, i) => {
    const at = `shows[${i}]`
    if (ids.has(show.import_id)) issues.push({ path: `${at}.import_id`, message: `The import_id "${show.import_id}" is used twice.` })
    ids.add(show.import_id)
    if (!venues.has(show.venue)) issues.push({ path: `${at}.venue`, message: `No venue has the ref "${show.venue}".` })
    if (show.group && !groups.has(show.group)) issues.push({ path: `${at}.group`, message: `No group has the ref "${show.group}".` })
    const billed = new Set<string>()
    const together = new Map<number, number[]>()
    show.lineup.forEach((entry, j) => {
      const here = `${at}.lineup[${j}]`
      if (!artists.has(entry.artist)) issues.push({ path: `${here}.artist`, message: `No artist has the ref "${entry.artist}".` })
      if (manifest.schema_version === 1 && billed.has(entry.artist)) issues.push({ path: `${here}.artist`, message: `The artist "${entry.artist}" is listed twice in this lineup.` })
      billed.add(entry.artist)
      if (entry.b2b != null) together.set(entry.b2b, [...(together.get(entry.b2b) ?? []), j])
      if (entry.ends && !entry.starts) issues.push({ path: `${here}.ends`, message: 'A set with an end needs its start as well.' })
    })
    for (const [number, places] of together) {
      if (places.length < 2) issues.push({ path: `${at}.lineup[${places[0]}].b2b`, message: `Only one entry has the back-to-back number ${number}. Give it to every artist of the set.` })
      const times = new Set(places.flatMap((j) => (show.lineup[j].starts ? [`${show.lineup[j].starts}|${show.lineup[j].ends ?? ''}`] : [])))
      if (times.size > 1) issues.push({ path: `${at}.lineup[${places[0]}].b2b`, message: `The back-to-back set ${number} has different set times.` })
    }
    show.schedule?.forEach((entry, j) => {
      if (entry.kind === 'other' && !entry.label?.trim()) issues.push({ path: `${at}.schedule[${j}].label`, message: 'An entry of the kind "other" needs a label.' })
    })
  })
  return issues
}

/** A valid example: a tour date with a presale, a festival day with set times, a set after midnight and a back-to-back set, a second day, and a show without a time. */
export const EXAMPLE_MANIFEST: ImportManifest = {
  schema_version: 2,
  source: 'Example package (synthetic data)',
  venues: [
    { ref: 'harbor-hall', name: 'Harbor Hall', city: 'Boston', region: 'MA', country: 'US', time_zone: SHOW_TIME_ZONE },
    { ref: 'lakeside', name: 'Lakeside Grounds', city: 'Chicago', address: '1 Lake Road', region: 'IL', country: 'US', time_zone: 'America/Chicago', other_names: ['Lakeside Park'] },
  ],
  artists: [
    { ref: 'example-headliner', name: 'The Example Headliners' },
    { ref: 'sample-support', name: 'Sample Support', soundcloud_url: 'https://soundcloud.com/sample-support-example' },
    { ref: 'local-opener', name: 'Local Opener' },
  ],
  groups: [{ ref: 'lakeside-fest', name: 'Lakeside Fest 2027', type: 'festival' }],
  shows: [
    {
      import_id: 'show-001', title: 'The Example Headliners: Spring Tour', date: '2027-04-10', time: '19:30', venue: 'harbor-hall',
      lineup: [{ artist: 'example-headliner', billing: 'headliner' }, { artist: 'sample-support', billing: 'support' }],
      schedule: [{ kind: 'doors', starts: '2027-04-10T18:30' }],
      ticket_url: 'https://www.ticketmaster.com/event/example', ticket_provider: 'ticketmaster', notes: 'All ages',
      presales: [{ type: 'artist', starts: '2027-02-03T10:00', provider: 'Ticketmaster', link: 'https://www.ticketmaster.com/event/example' }],
      poster: 'posters/show-001.png',
    },
    {
      import_id: 'fest-day-1', title: 'Lakeside Fest 2027: Day 1', date: '2027-06-12', time: '15:00', venue: 'lakeside', group: 'lakeside-fest',
      lineup: [
        { artist: 'example-headliner', billing: 'headliner', starts: '2027-06-12T21:30', ends: '2027-06-12T23:00', stage: 'Main' },
        { artist: 'example-headliner', billing: 'headliner', b2b: 1, set_label: 'Late set', starts: '2027-06-13T00:30', stage: 'Tent' },
        { artist: 'local-opener', billing: 'local', b2b: 1 },
      ],
      poster: 'posters/lakeside-fest.png',
    },
    {
      import_id: 'fest-day-2', title: 'Lakeside Fest 2027: Day 2', date: '2027-06-13', time: '15:00', venue: 'lakeside', group: 'lakeside-fest',
      lineup: [{ artist: 'sample-support', billing: 'headliner' }],
      poster: 'posters/lakeside-fest.png',
    },
    {
      import_id: 'show-004', title: 'Local Opener', date: '2027-05-02', time: null, venue: 'harbor-hall',
      lineup: [{ artist: 'local-opener', billing: 'headliner' }],
      review_flags: ['The flyer gives no start time.'],
    },
  ],
}
