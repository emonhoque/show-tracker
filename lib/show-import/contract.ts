// MAINT-17 bulk show import: the ONE authoritative import contract (DEC-282). The validator, the downloadable JSON
// Schema and the limits quoted by the external-tool instructions all come from this file. Client-safe: no server
// imports. Version 1 is frozen once released; a change of meaning needs schema_version 2 and a new definition here.
//
// Structure and types are strict (unknown keys refused, references must exist). Field values that the application's
// own show rules refuse (a short title, a city with unsupported characters, a date out of range, a missing time) are
// NOT contract errors: the review reports them per show so the administrator can correct them.
import { z } from 'zod'
import { TICKET_PROVIDERS } from '@/lib/ticket-providers'
import { MAX_IMAGE_PIXELS, MAX_IMAGE_SIDE, MAX_UPLOAD_IMAGE_BYTES } from '@/lib/image-limits'

export const IMPORT_SCHEMA_VERSION = 1
export const MANIFEST_FILENAME = 'shows.json'
export const POSTER_FOLDER = 'posters'

const MiB = 1024 * 1024

/** Every limit the importer enforces. Quoted by the instructions and the reference; checked in browser and server. */
export const IMPORT_LIMITS = {
  /** The ZIP or JSON file the administrator chooses. Read in the browser only; never uploaded. */
  packageBytes: 60 * MiB,
  manifestBytes: 1 * MiB,
  /** Archive entries, folders and ignored system files included. */
  archiveEntries: 160,
  posterFiles: 100,
  /** One poster as stored in the archive, uncompressed. */
  posterBytes: 15 * MiB,
  /** Everything extracted from one archive. */
  extractedBytes: 200 * MiB,
  /** Uncompressed to compressed size, for entries of 64 KiB or more. */
  compressionRatio: 100,
  shows: 100,
  venues: 100,
  artists: 500,
  groups: 50,
  lineup: 50,
  reviewFlags: 10,
  /** Poster pixel bounds (either side, and in total). */
  imageSide: MAX_IMAGE_SIDE,
  imagePixels: MAX_IMAGE_PIXELS,
  /** One poster upload request: the shared processed-image budget (lib/image-limits.ts), below Vercel's 4.5 MB function request limit. Larger posters are scaled down first. */
  uploadBytes: MAX_UPLOAD_IMAGE_BYTES,
  /** The longest side of a stored poster. */
  storedEdge: 4096,
} as const

export const BILLINGS = ['headliner', 'support', 'local'] as const
export type Billing = (typeof BILLINGS)[number]
/** Contract billing to the lineup position the application stores. */
export const BILLING_POSITION = { headliner: 'Headliner', support: 'Support', local: 'Local' } as const

export const GROUP_TYPES = ['tour', 'festival', 'other'] as const

const ref = z.string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, 'Use 1 to 64 letters, digits, dots, hyphens or underscores, starting with a letter or digit.')
  .describe('Package-local identifier, unique within its list. Chosen by whoever prepares the package; never a Show Tracker ID.')

const nullableText = (max: number, description: string) =>
  z.string().max(max).nullable().optional().describe(description)

export const posterPathPattern = /^posters\/[^/\\:*?"<>|\u0000-\u001f]{1,120}\.(?:jpe?g|png|webp)$/i

export const venueSchema = z.strictObject({
  ref,
  name: z.string().max(300).describe('Established venue name. Omit a redundant city qualifier when the venue is unambiguous.'),
  city: z.string().max(100).describe('City exactly as the source writes it, without the state or country (for example "Boston").'),
  address: nullableText(300, 'Street address when the source gives one; otherwise null or omitted.'),
}).describe('A venue used by one or more shows.')

export const artistSchema = z.strictObject({
  ref,
  name: z.string().max(300).describe('Artist name exactly as billed in the source.'),
  spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/, 'A Spotify artist ID has 22 letters and digits.').nullable().optional()
    .describe('Spotify artist ID (22 characters) ONLY when it appears in the source material. Never guess or look one up; Show Tracker offers Spotify suggestions to the administrator during review.'),
  disambiguation: nullableText(80, 'Short note that tells apart two different artists with the same name (for example a city). Omit when not needed.'),
}).describe('An artist performing in one or more shows.')

export const groupSchema = z.strictObject({
  ref,
  name: z.string().max(200).describe('Tour or festival name as the source writes it.'),
  type: z.enum(GROUP_TYPES).describe('tour: two or more shows of one tour, all in the same city (never for stops in different cities); festival: two or more days of one festival (each day is its own show); other: a relationship the source states between two or more shows, such as a residency.'),
  description: nullableText(2000, 'Optional short description from the source.'),
}).describe('A proposed group of two or more shows: a tour whose shows are all in one city, a multi-day festival, or a stated relationship. Never for a lone show. The administrator approves it during review.')

export const lineupEntrySchema = z.strictObject({
  artist: ref.describe('The ref of an entry in "artists".'),
  billing: z.enum(BILLINGS).describe('headliner: the primary act and explicitly advertised co-headliners. support: openers, special guests and any confirmed act whose billing is uncertain. local: only an explicitly identified local support act.'),
  billed_name: nullableText(300, 'Only when the show bills the artist under a different name than artists[].name.'),
})

export const showSchema = z.strictObject({
  import_id: ref.describe('Package-local show identifier, unique within the package (for example "show-001").'),
  title: z.string().max(300).describe('Show title. Usually "Headliner" or "Headliner: Tour name", 2 to 100 characters.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').describe('Local calendar date of the show (YYYY-MM-DD). One show per date: list each festival day separately.'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Use 24-hour HH:MM.').nullable().optional()
    .describe('Eastern start (24-hour HH:MM). Use advertised doors when there is no distinct show time. Null only when no reliable time can be established.'),
  venue: ref.describe('The ref of an entry in "venues".'),
  lineup: z.array(lineupEntrySchema).max(IMPORT_LIMITS.lineup).describe('Every performer confirmed for this specific show, in billing order, headliners first. May be empty when none is confirmed.'),
  group: ref.nullable().optional().describe('The ref of an entry in "groups" only when the show qualifies: one of two or more shows of the same tour that are all in the same city, or one of two or more days of a festival. Omit or null for a lone tour stop, a single festival day, or any stop of a tour whose stops are in more than one city; keep an advertised tour name in the title instead.'),
  ticket_url: nullableText(2048, 'Ticket page address (http or https) when the source gives one.'),
  ticket_provider: z.enum(TICKET_PROVIDERS.map(({ key }) => key) as [string, ...string[]]).nullable().optional()
    .describe('Ticketing company, only when certain: ' + TICKET_PROVIDERS.map(({ key, name }) => `${key} (${name})`).join(', ') + '.'),
  notes: nullableText(500, 'Short public note from the source (for example "18+ · Doors at 7:00 PM"). Write times in 12-hour form with AM or PM. Not for uncertainty: use review_flags.'),
  poster: z.string().regex(posterPathPattern, 'Use posters/<file name>.jpg, .jpeg, .png or .webp.').nullable().optional()
    .describe('Path of the poster image inside the ZIP, for example "posters/show-001.jpg". Several shows may use the same poster.'),
  review_flags: z.array(z.string().min(1).max(300)).max(IMPORT_LIMITS.reviewFlags).optional()
    .describe('Only actionable uncertainty the administrator must check, such as conflicting dates, times or age limits, an uncertain artist or venue identity, or a missing required fact. Not for routine defaults, a missing poster or Spotify ID, or an advertised doors time.'),
}).describe('One show on one date at one venue.')

export const manifestSchema = z.strictObject({
  schema_version: z.literal(IMPORT_SCHEMA_VERSION).describe('Always 1 for this format.'),
  source: nullableText(500, 'Optional note on where the information came from (for example "Venue newsletter, March 2027").'),
  venues: z.array(venueSchema).max(IMPORT_LIMITS.venues),
  artists: z.array(artistSchema).max(IMPORT_LIMITS.artists),
  groups: z.array(groupSchema).max(IMPORT_LIMITS.groups).optional(),
  shows: z.array(showSchema).min(1, 'The package lists no shows.').max(IMPORT_LIMITS.shows),
}).describe('Show Tracker show import manifest, schema version 1.')

export type ImportManifest = z.infer<typeof manifestSchema>
export type ImportShow = z.infer<typeof showSchema>
export type ImportVenue = z.infer<typeof venueSchema>
export type ImportArtist = z.infer<typeof artistSchema>
export type ImportGroup = z.infer<typeof groupSchema>

/** The JSON Schema (draft 2020-12) generated from the contract: the downloadable machine-readable definition. */
export function importJsonSchema(): Record<string, unknown> {
  return {
    $id: 'https://show-tracker.app/schemas/show-import-v1.json',
    title: 'Show Tracker show import, schema version 1',
    ...z.toJSONSchema(manifestSchema, { target: 'draft-2020-12' }),
  }
}

export interface ContractIssue { path: string; message: string }

const pathText = (path: readonly PropertyKey[]) =>
  path.reduce<string>((text, part) => (typeof part === 'number' ? `${text}[${part}]` : text ? `${text}.${String(part)}` : String(part)), '')

/**
 * Parses manifest text against the contract and checks its references. Returns the manifest or every issue found (at
 * most 50), each with the JSON path, so the administrator or the external tool can fix the package.
 */
export function parseManifest(text: string): { ok: true; manifest: ImportManifest } | { ok: false; issues: ContractIssue[] } {
  let raw: unknown
  try {
    raw = JSON.parse(text.replace(/^﻿/, ''))
  } catch (error) {
    return { ok: false, issues: [{ path: '', message: `The manifest is not valid JSON (${error instanceof Error ? error.message : 'parse error'}).` }] }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, issues: [{ path: '', message: 'The manifest must be a JSON object.' }] }
  }
  const version = (raw as Record<string, unknown>).schema_version
  if (version !== IMPORT_SCHEMA_VERSION) {
    return { ok: false, issues: [{ path: 'schema_version', message: version === undefined
      ? 'The manifest has no schema_version. This importer reads schema_version 1.'
      : `schema_version ${JSON.stringify(version)} is not supported. This importer reads schema_version 1 only; download the current schema and instructions.` }] }
  }
  const parsed = manifestSchema.safeParse(raw)
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.slice(0, 50).map((issue) => ({ path: pathText(issue.path), message: issue.message })) }
  }
  const issues = referenceIssues(parsed.data)
  return issues.length ? { ok: false, issues: issues.slice(0, 50) } : { ok: true, manifest: parsed.data }
}

/** Unique refs and import ids, and every reference pointing at an existing entry. */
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
    show.lineup.forEach((entry, j) => {
      if (!artists.has(entry.artist)) issues.push({ path: `${at}.lineup[${j}].artist`, message: `No artist has the ref "${entry.artist}".` })
      if (billed.has(entry.artist)) issues.push({ path: `${at}.lineup[${j}].artist`, message: `The artist "${entry.artist}" is listed twice in this lineup.` })
      billed.add(entry.artist)
    })
  })
  return issues
}

/** A valid, minimal example: two festival days sharing a poster, a tour date, a show without a poster or time. */
export const EXAMPLE_MANIFEST: ImportManifest = {
  schema_version: 1,
  source: 'Example package (synthetic data)',
  venues: [
    { ref: 'harbor-hall', name: 'Harbor Hall', city: 'Boston', address: null },
    { ref: 'riverside-park', name: 'Riverside Park', city: 'Cambridge', address: '1 River Road' },
  ],
  artists: [
    { ref: 'example-headliner', name: 'The Example Headliners', spotify_id: null },
    { ref: 'sample-support', name: 'Sample Support', spotify_id: null },
    { ref: 'local-opener', name: 'Local Opener', spotify_id: null },
  ],
  groups: [
    { ref: 'riverside-fest', name: 'Riverside Fest 2027', type: 'festival', description: null },
  ],
  shows: [
    {
      import_id: 'show-001', title: 'The Example Headliners: Spring Tour', date: '2027-04-10', time: '19:30',
      venue: 'harbor-hall', group: null,
      lineup: [
        { artist: 'example-headliner', billing: 'headliner' },
        { artist: 'sample-support', billing: 'support' },
      ],
      ticket_url: 'https://www.ticketmaster.com/event/example', ticket_provider: 'ticketmaster', notes: 'All ages · Doors at 6:30 PM',
      poster: 'posters/show-001.png',
    },
    {
      import_id: 'fest-day-1', title: 'Riverside Fest 2027: Day 1', date: '2027-06-12', time: '12:00',
      venue: 'riverside-park', group: 'riverside-fest',
      lineup: [{ artist: 'example-headliner', billing: 'headliner' }, { artist: 'local-opener', billing: 'local' }],
      poster: 'posters/riverside-fest.png',
    },
    {
      import_id: 'fest-day-2', title: 'Riverside Fest 2027: Day 2', date: '2027-06-13', time: '12:00',
      venue: 'riverside-park', group: 'riverside-fest',
      lineup: [{ artist: 'sample-support', billing: 'headliner' }],
      poster: 'posters/riverside-fest.png',
    },
    {
      import_id: 'show-004', title: 'Local Opener', date: '2027-05-02', time: null,
      venue: 'harbor-hall', lineup: [{ artist: 'local-opener', billing: 'headliner' }],
      review_flags: ['The flyer gives no start time.'],
    },
  ],
}
