// Version 1 of the show package (MAINT-17, DEC-282), frozen: packages written for it stay readable for good. Dates and times are Eastern. New fields
// go into the present version only (lib/show-import/contract.ts).
import { z } from 'zod'
import { TICKET_PROVIDERS } from '@/lib/ticket-providers'
import { BILLINGS } from '@/lib/show-import/billing'
import { posterPathPattern, GROUP_TYPES } from '@/lib/show-import/package-words'

const ref = z.string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, 'Use 1 to 64 letters, digits, dots, hyphens or underscores, starting with a letter or digit.')
  .describe('Package-local identifier, unique within its list. Chosen by whoever prepares the package; never a Show Tracker ID.')

const nullableText = (max: number, description: string) =>
  z.string().max(max).nullable().optional().describe(description)

const venueSchema = z.strictObject({
  ref,
  name: z.string().max(300).describe('Established venue name. Omit a redundant city qualifier when the venue is unambiguous.'),
  city: z.string().max(100).describe('City exactly as the source writes it, without the state or country (for example "Boston").'),
  address: nullableText(300, 'Street address when the source gives one; otherwise null or omitted.'),
}).describe('A venue used by one or more shows.')

const artistSchema = z.strictObject({
  ref,
  name: z.string().max(300).describe('Artist name exactly as billed in the source.'),
  spotify_id: z.string().regex(/^[A-Za-z0-9]{22}$/, 'A Spotify artist ID has 22 letters and digits.').nullable().optional()
    .describe('Spotify artist ID (22 characters) ONLY when it appears in the source material. Never guess or look one up; Show Tracker offers Spotify suggestions to the administrator during review.'),
  disambiguation: nullableText(80, 'Short note that tells apart two different artists with the same name (for example a city). Omit when not needed.'),
}).describe('An artist performing in one or more shows.')

const groupSchema = z.strictObject({
  ref,
  name: z.string().max(200).describe('Tour or festival name as the source writes it.'),
  type: z.enum(GROUP_TYPES).describe('tour: two or more shows of one tour, all in the same city (never for stops in different cities); festival: two or more days of one festival (each day is its own show); other: a relationship the source states between two or more shows, such as a residency.'),
  description: nullableText(2000, 'Optional short description from the source.'),
}).describe('A proposed group of two or more shows: a tour whose shows are all in one city, a multi-day festival, or a stated relationship. Never for a lone show. The administrator approves it during review.')

const lineupEntrySchema = z.strictObject({
  artist: ref.describe('The ref of an entry in "artists".'),
  billing: z.enum(BILLINGS).describe('headliner: the primary act and explicitly advertised co-headliners. support: openers, special guests and any confirmed act whose billing is uncertain. local: only an explicitly identified local support act.'),
  billed_name: nullableText(300, 'Only when the show bills the artist under a different name than artists[].name.'),
})

const showSchema = z.strictObject({
  import_id: ref.describe('Package-local show identifier, unique within the package (for example "show-001").'),
  title: z.string().max(300).describe('Show title. Usually "Headliner" or "Headliner: Tour name", 2 to 100 characters.'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').describe('Local calendar date of the show (YYYY-MM-DD). One show per date: list each festival day separately.'),
  time: z.string().regex(/^\d{2}:\d{2}$/, 'Use 24-hour HH:MM.').nullable().optional()
    .describe('Eastern start (24-hour HH:MM). Use advertised doors when there is no distinct show time. Null only when no reliable time can be established.'),
  venue: ref.describe('The ref of an entry in "venues".'),
  lineup: z.array(lineupEntrySchema).max(50).describe('Every performer confirmed for this specific show, in billing order, headliners first. May be empty when none is confirmed.'),
  group: ref.nullable().optional().describe('The ref of an entry in "groups" only when the show qualifies: one of two or more shows of the same tour that are all in the same city, or one of two or more days of a festival. Omit or null for a lone tour stop, a single festival day, or any stop of a tour whose stops are in more than one city; keep an advertised tour name in the title instead.'),
  ticket_url: nullableText(2048, 'Ticket page address (http or https) when the source gives one.'),
  ticket_provider: z.enum(TICKET_PROVIDERS.map(({ key }) => key) as [string, ...string[]]).nullable().optional()
    .describe('Ticketing company, only when certain: ' + TICKET_PROVIDERS.map(({ key, name }) => `${key} (${name})`).join(', ') + '.'),
  notes: nullableText(500, 'Short public note from the source (for example "18+ · Doors at 7:00 PM"). Write times in 12-hour form with AM or PM. Not for uncertainty: use review_flags.'),
  poster: z.string().regex(posterPathPattern, 'Use posters/<file name>.jpg, .jpeg, .png or .webp.').nullable().optional()
    .describe('Path of the poster image inside the ZIP, for example "posters/show-001.jpg". Several shows may use the same poster.'),
  review_flags: z.array(z.string().min(1).max(300)).max(10).optional()
    .describe('Only actionable uncertainty the administrator must check, such as conflicting dates, times or age limits, an uncertain artist or venue identity, or a missing required fact. Not for routine defaults, a missing poster or Spotify ID, or an advertised doors time.'),
}).describe('One show on one date at one venue.')

export const manifestSchemaV1 = z.strictObject({
  schema_version: z.literal(1).describe('Always 1 for this format.'),
  source: nullableText(500, 'Optional note on where the information came from (for example "Venue newsletter, March 2027").'),
  venues: z.array(venueSchema).max(100),
  artists: z.array(artistSchema).max(500),
  groups: z.array(groupSchema).max(50).optional(),
  shows: z.array(showSchema).min(1, 'The package lists no shows.').max(100),
}).describe('Show Tracker show import manifest, schema version 1.')
