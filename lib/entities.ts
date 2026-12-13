// Phase 6 and 6A entity identities: artists, venues and members. Shared by routes, pages and components, so it imports
// nothing server-only. Members have a readable canonical URL keyed by username and a stable UUID route that redirects
// to it (DEC-137). Artists, venues, shows and groups have readable slugs (MAINT-15, MIG-043): links use the slug when
// the data carries it and the UUID otherwise; the page redirects a UUID or an earlier slug to the current slug.
import { z } from 'zod'
import { isTrustedBlobUrl } from '@/lib/blob-store'
import { isDemoArtworkPath } from '@/lib/demo/presentation'
import { normalizedArtistName } from '@/lib/artist-attendance'

/** An entity to link to: its UUID, or the UUID with its readable slug when the data carries one. */
export type EntityRef = string | { id: string; slug?: string | null }

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** The path segment for an entity: its slug when known and well formed, otherwise its UUID. */
export const entitySegment = (ref: EntityRef): string =>
  typeof ref === 'string' ? ref : ref.slug && ref.slug.length <= 100 && SLUG.test(ref.slug) ? ref.slug : ref.id
export const isEntitySlug = (value: string): boolean => value.length <= 100 && SLUG.test(value)

export const artistPath = (artist: EntityRef) => `/artists/${entitySegment(artist)}`
/** The in-app view of a credited artist with no artist record yet, addressed by exact Spotify ID (MAINT-15, DEC-272). */
export const spotifyArtistPath = (spotifyId: string) => `/artists/spotify/${spotifyId}`
export const venuePath = (venue: EntityRef) => `/venues/${entitySegment(venue)}`
/** The member page: the canonical username URL when the username is known, otherwise the stable UUID route. */
export const memberPath = (member: { userId: string; username?: string | null }) =>
  member.username ? `/members/${member.username}` : `/members/id/${member.userId}`

export const LINEUP_POSITIONS = ['Headliner', 'Support', 'Local'] as const
export type LineupPosition = (typeof LINEUP_POSITIONS)[number]
export const LINEUP_MAX = 200

/** Identity first; otherwise preserve historical name + city. Never infer a name-to-identity match. */
export function venueAttendanceKey(show: { venue_id?: string | null; venue?: string | null; city?: string | null }): string | null {
  if (show.venue_id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(show.venue_id)) return `venue:${show.venue_id}`
  const name = show.venue?.trim() ?? ''
  return !name || isPlaceholderVenueText(name) ? null : `text:${name}|${show.city?.trim() || ''}`
}

/**
 * The city a show counts toward (MAINT-12 R-08): the venue identity's city when the show is linked to one, otherwise
 * the show's own city text. Unicode NFKC, case-insensitive, trimmed, inner whitespace collapsed and periods removed.
 * Empty and placeholder text is no city. No aliases: "Boston" and "Boston, MA" stay distinct.
 */
export function cityAttendanceKey(show: { city?: string | null }, venueCity?: string | null): string | null {
  const raw = (venueCity?.trim() ? venueCity : show.city) ?? ''
  const city = raw.normalize('NFKC').replace(/\./g, '').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('en-US')
  return !city || isPlaceholderVenueText(city) ? null : `city:${city}`
}

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/
export const isSpotifyArtistId = (value: unknown): value is string => typeof value === 'string' && SPOTIFY_ID.test(value)
export const spotifyArtistUrl = (spotifyId: string) => `https://open.spotify.com/artist/${spotifyId}`
/** Only Spotify's own artist URLs are rendered as external links (the same rule as the database). */
export const isSpotifyArtistUrl = (value: unknown): value is string =>
  typeof value === 'string' && /^https:\/\/open\.spotify\.com\/artist\/[A-Za-z0-9]{22}$/.test(value)
export const isSpotifyImageUrl = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 2048 && /^https:\/\/i\.scdn\.co\/\S*$/i.test(value)
/** Artwork an artist identity may carry: Spotify's image host or the application's own Blob store. */
export const isTrustedArtworkUrl = (value: unknown): value is string =>
  typeof value === 'string' && (isSpotifyImageUrl(value) || isTrustedBlobUrl(value) || isDemoArtworkPath(value))

/** An artist identity as members read it. */
export interface ArtistIdentity {
  id: string
  artist_name: string
  disambiguation: string | null
  spotify_id: string | null
  spotify_url: string | null
  /** MAINT-20 (MIG-050): the optional Apple Music profile, independent of Spotify. */
  apple_music_artist_id: string | null
  apple_music_url: string | null
  image_url: string | null
  is_active: boolean | null
}
export const ARTIST_IDENTITY_COLUMNS = 'id, artist_name, disambiguation, spotify_id, spotify_url, apple_music_artist_id, apple_music_url, image_url, is_active'

export interface VenueIdentity {
  id: string
  name: string
  city: string
  address: string | null
  image_url: string | null
}
export const VENUE_COLUMNS = 'id, name, city, address, image_url'

/** Venue text that names no venue: the placeholder list MIG-030 never turns into an identity (case and spacing ignored). */
const PLACEHOLDER_VENUES = new Set(['tba', 'tbd', 'tbc', 'unknown', 'secret location', 'secret', 'various', 'various venues', 'n/a', 'na', 'none', '-', '?'])
export const isPlaceholderVenueText = (value: string): boolean =>
  PLACEHOLDER_VENUES.has(value.trim().replace(/\s+/g, ' ').toLowerCase())

/** True only when PostgREST / Postgres reports the table does not exist (for example an unapplied migration). */
export function isMissingTableError(error: unknown, table?: string): boolean {
  if (!error || typeof error !== 'object') return false
  const code = 'code' in error && typeof error.code === 'string' ? error.code : ''
  if (code === 'PGRST205' || code === '42P01') return true
  const message = 'message' in error && typeof error.message === 'string' ? error.message : ''
  return Boolean(table && message.includes(`Could not find the table 'public.${table}'`))
}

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
})
export const lineupSchema = z.array(lineupEntrySchema).max(LINEUP_MAX, `A lineup can list at most ${LINEUP_MAX} artists.`)
export type LineupEntry = z.infer<typeof lineupEntrySchema>

/** Converts a stored show_artists element into an editor entry. Unknown legacy positions become Support only when edited. */
export function lineupEntryFromShowArtist(value: {
  artist: string; position: string; artist_id?: string | null; spotify_id?: string; spotify_url?: string; image_url?: string
}): LineupEntry {
  return {
    name: value.artist,
    position: (LINEUP_POSITIONS as readonly string[]).includes(value.position) ? value.position as LineupPosition : 'Support',
    artist_id: value.artist_id ?? null,
    ...(value.artist_id ? {} : { spotify_id: value.spotify_id ?? '', spotify_url: value.spotify_url ?? '', image_url: value.image_url ?? '' }),
  }
}

/**
 * True when an edit of a saved lineup entry could mean a different act: another billed name, or another artist. The
 * member then says which it is, because only the same act keeps other members' artist selections. Reordering, billing,
 * spelling, linking, unlinking and renaming within one artist never ask. The same rule as set_show_lineup (MIG-034).
 */
export function needsSameActAnswer(
  saved: { artist: string; artist_id?: string | null } | undefined,
  entry: { artist: string; artist_id?: string | null },
): boolean {
  if (!saved) return false
  const from = saved.artist_id ?? null
  const to = entry.artist_id ?? null
  if (from && to) return from !== to
  return normalizedArtistName(saved.artist) !== normalizedArtistName(entry.artist)
}

const BILLING_LABELS: ReadonlyArray<readonly [LineupPosition, 'Headliner' | 'Support' | 'Local support']> = [
  ['Headliner', 'Headliner'],
  ['Support', 'Support'],
  ['Local', 'Local support'],
]

/** First letters of up to two words for missing-artwork monograms, ignoring a leading "The". */
export function entityMonogram(name: string): string {
  const cleaned = name.trim().replace(/^the\s+/i, '')
  return cleaned.split(/\s+/u).filter(Boolean).slice(0, 2)
    .map((word) => Array.from(word)[0] ?? '').join('').toUpperCase() || '?'
}

/** Highest billing label for one artist identity on a show, or null when unmatched. */
export function artistShowBilling(
  show: { show_artists?: ReadonlyArray<{ artist_id?: string | null; position: string }> },
  artistId: string,
): 'Headliner' | 'Support' | 'Local support' | null {
  const entries = show.show_artists ?? []
  for (const [position, label] of BILLING_LABELS) {
    if (entries.some((entry) => entry.artist_id === artistId && entry.position === position)) {
      return label
    }
  }
  return null
}

/** Short label that tells identities with the same name apart in pickers and headers. */
export function artistIdentityLabel(artist: Pick<ArtistIdentity, 'disambiguation' | 'spotify_id'>): string {
  return [artist.disambiguation, artist.spotify_id ? 'Spotify' : 'No Spotify profile'].filter(Boolean).join(' · ')
}

/**
 * Maps a PostgREST error from the entity writes to a status and message a member can act on. Database messages for
 * these codes are written for people (see the migrations); anything else stays generic.
 */
export function entityWriteError(error: { code?: string; message?: string } | null | undefined): { status: number; message: string } {
  switch (error?.code) {
    case '22023': return { status: 400, message: error.message ?? 'Invalid request.' }
    case '22P02': return { status: 400, message: 'Invalid identifier.' }
    case '23514': return { status: 400, message: 'One of the values is not allowed.' }
    case '23503': return { status: 409, message: error.message?.startsWith('update or delete') ? 'This is still used by a show.' : error.message ?? 'This is still in use.' }
    case '23505': return { status: 409, message: 'That already exists.' }
    case 'PT409': return { status: 409, message: error.message ?? 'This changed since you opened it. Reload and try again.' }
    case '42501': return { status: 403, message: error.message ?? 'You do not have permission to do that.' }
    case 'P0002': return { status: 404, message: error.message ?? 'Not found.' }
    default: return { status: 500, message: 'Something went wrong. Try again.' }
  }
}
