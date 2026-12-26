// Request validation for the entity routes. Kept apart from lib/entities.ts, which pages and components import for
// links and labels, so those do not download zod.
import { z } from 'zod'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { LINEUP_MAX, LINEUP_POSITIONS, SPOTIFY_ID } from '@/lib/entities'

const optionalText = (max: number) => z.union([z.string().trim().max(max), z.null()]).optional()
  .transform((value) => (value ? value : null))

export const artistCreateSchema = z.strictObject({
  artist_name: z.string().trim().min(1, 'Enter the artist name.').max(200, 'Artist names are at most 200 characters.'),
  disambiguation: optionalText(80),
  spotify_id: z.union([z.string().trim().regex(SPOTIFY_ID, 'That is not a Spotify artist ID.'), z.literal(''), z.null()]).optional()
    .transform((value) => (value ? value : null)),
  image_url: z.union([z.string().refine(isTrustedBlobUrl, 'Upload the artwork again.'), z.literal(''), z.null()]).optional()
    .transform((value) => (value ? value : null)),
})
// WP-02: no spotify_id here. An existing artist's Spotify profile is linked by an administrator, never edited with the name.
export const artistPatchSchema = artistCreateSchema.omit({ spotify_id: true }).partial().refine((value) => Object.keys(value).length > 0, 'Nothing to change.')

export const venueFieldsSchema = z.strictObject({
  name: z.string().trim().min(1, 'Enter the venue name.').max(200, 'Venue names are at most 200 characters.'),
  city: z.string().trim().min(1, 'Enter the city.').max(100, 'Cities are at most 100 characters.'),
  address: optionalText(200),
  image_url: z.union([z.string().refine(isTrustedBlobUrl, 'Upload the artwork again.'), z.literal(''), z.null()]).optional()
    .transform((value) => (value ? value : null)),
})
/**
 * A new venue may also say where it is and what its clock is (V2.2.5, DEC-946). Only the parts given are sent on, and only while adding it:
 * changing them later stays with administrators (the region and time-zone routes).
 */
export const venueCreateSchema = venueFieldsSchema.extend({
  region: optionalText(60),
  country: z.union([z.string().regex(/^[A-Z]{2}$/, 'Choose a country from the list.'), z.literal(''), z.null()]).optional().transform((value) => value || null),
  time_zone: z.union([z.string().max(64).refine(isCalendarTimeZone, 'Choose a time zone from the list.'), z.literal(''), z.null()]).optional().transform((value) => value || null),
}).refine((venue) => !venue.region || venue.country, { message: 'Choose a country as well as a region.', path: ['country'] })
  .transform(({ region, country, time_zone, ...venue }) => ({ ...venue, ...(region ? { region } : {}), ...(country ? { country } : {}), ...(time_zone ? { time_zone } : {}) }))
export const venuePatchSchema = venueFieldsSchema.partial().refine((value) => Object.keys(value).length > 0, 'Nothing to change.')

/** One lineup entry as the editor sends it. Spotify fields and artwork matter only for an unresolved entry. */
export const lineupEntrySchema = z.object({
  name: z.string().trim().min(1, 'Every artist needs a billed name.').max(200, 'Billed names are at most 200 characters.'),
  position: z.enum(LINEUP_POSITIONS),
  artist_id: z.union([z.string().uuid(), z.null()]).optional().transform((value) => value ?? null),
  spotify_id: z.string().max(64).optional(),
  spotify_url: z.string().max(2048).optional(),
  image_url: z.string().max(2048).optional(),
  /** The stored entry being edited; absent for a new one. */
  entry_id: z.string().uuid().optional(),
  same_act: z.boolean().optional(),
  /** A specialty or alter-ego set label (V2.1 Task 6); blank clears it, absent keeps what is stored. */
  set_tag: z.string().trim().max(40, 'A set label is at most 40 characters.').nullable().optional(),
  /** Entries sharing this number are one back-to-back set; null is a set of its own. Absent on every entry keeps the stored groups. */
  b2b_group: z.number().int().min(0).max(199).nullable().optional(),
})
export const lineupSchema = z.array(lineupEntrySchema).max(LINEUP_MAX, `A lineup can list at most ${LINEUP_MAX} artists.`)
export type LineupEntry = z.infer<typeof lineupEntrySchema>
