import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { ARTIST_IDENTITY_COLUMNS, type ArtistIdentity } from '@/lib/entities'

// Removing an artist's Spotify link. Administrators only (the route checks; the database guard also refuses a member who tries to
// clear a Spotify identity, MIG-081). The Show Tracker artist is never touched beyond the link itself: its name, note,
// internal ID, slug, shows, lineups, attendance, follows, merchandise, Apple Music profile and artwork all stay.
//
// What the removal writes, in ONE conditional update (so it either all happens or none of it does, and only while the artist still
// holds the Spotify profile the administrator saw):
//   * spotify_id and spotify_url become empty, and
//   * is_active becomes false. Release tracking cannot exist without a Spotify profile (the database constraint
//     artists_tracking_requires_spotify), so tracking stops with the link; the artist's stored releases are not touched.
// `is_active` is a catalog column an administrator's own session cannot write, so this write uses the retained secret-key client
// (the same single-column elevation as stopping tracking, DEC-137), after the administrator check, with the administrator named
// as the actor so the audit log records who did it; the audit trigger on `artists` records the three changed columns.
//
// What happens to everything the previous connection brought in (releases, artwork, ...) is the owner's decision (DEC-692,
// gate FT-0324). It lives behind ONE function, settlePreviousConnectionData, which today keeps all of it.

const spotifyId = z.string().regex(/^[A-Za-z0-9]{22}$/, 'That is not a Spotify artist ID.')
export const unlinkRequestSchema = z.strictObject({ expected_spotify_id: spotifyId })
export type UnlinkRequest = z.infer<typeof unlinkRequestSchema>

// ---- The owner-gated seam ---------------------------------------------------------------------------------------------------

/**
 * What to do with the data a connection brought in. Only `keep-all` is implemented and is the only value that can be passed
 * (the type admits no other), because the choice is the owner's. Candidate options, for when the owner decides:
 *   'mark-previous'   keep everything, record the previous profile so the artist page can label old releases
 *   'remove-releases' delete the stored releases (and cascade their Apple Music links) found through the previous profile
 *   'remove-artwork'  clear artwork that came from the previous profile (Spotify-hosted image)
 */
export type PreviousConnectionPolicy = 'keep-all'
export const PREVIOUS_CONNECTION_POLICY: PreviousConnectionPolicy = 'keep-all'

export interface PreviousConnectionOutcome {
  policy: PreviousConnectionPolicy
  /** Stored releases of the artist: kept exactly as they were. */
  releases: 'kept'
  /** The artist's artwork (uploaded or Spotify-hosted): kept exactly as it was. */
  artwork: 'kept'
  /** Track lists are not stored; they are read from Spotify per release, and keep working for kept releases. */
  tracks: 'not-stored'
}

/**
 * The single place that decides what happens to releases, artwork and other data tied to the connection that was just
 * removed. It runs after the link has been removed, receives everything a real policy would need, and today changes nothing.
 */
export async function settlePreviousConnectionData(context: {
  db: SupabaseClient
  artistId: string
  provider: 'spotify'
  previousId: string
  policy?: PreviousConnectionPolicy
}): Promise<PreviousConnectionOutcome> {
  void context.db; void context.artistId; void context.provider; void context.previousId
  return { policy: context.policy ?? PREVIOUS_CONNECTION_POLICY, releases: 'kept', artwork: 'kept', tracks: 'not-stored' }
}

// ---- Removing the Spotify link ----------------------------------------------------------------------------------------------

export type UnlinkResult =
  | { ok: true; artist: ArtistIdentity; tracking_stopped: boolean; previous: PreviousConnectionOutcome }
  | { ok: false; status: number; error: string }

const fail = (status: number, error: string): UnlinkResult => ({ ok: false, status, error })

/**
 * `reader` is the administrator's own session; `writer` is the secret-key client carrying the administrator as the audit actor.
 * Both are passed in so the caller decides where they come from.
 */
export async function unlinkArtistSpotify(reader: SupabaseClient, writer: SupabaseClient, artistId: string, request: UnlinkRequest): Promise<UnlinkResult> {
  const { data: current, error: readError } = await reader.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', artistId).maybeSingle()
  if (readError) return fail(500, 'Could not read the artist. Try again.')
  if (!current) return fail(404, 'Artist not found.')
  const artist = current as unknown as ArtistIdentity

  // Stale protection: the administrator saw this artist with this Spotify profile. Anything else changed it since.
  if (artist.spotify_id !== request.expected_spotify_id) {
    return fail(409, artist.spotify_id ? 'This artist changed since you opened it. Reload and try again.' : 'This artist is not linked to Spotify, so there is nothing to remove.')
  }

  // A secret badge is defined by a Spotify profile: removing the link would leave it with no artist to match.
  const { data: badge, error: badgeError } = await writer.from('secret_badge_definitions').select('key').eq('spotify_id', request.expected_spotify_id).limit(1)
  if (badgeError) return fail(500, 'Could not check the artist’s badges. Nothing was changed.')
  if (badge && badge.length > 0) return fail(409, 'A secret badge is defined by this Spotify profile, so the link cannot be removed. Nothing was changed.')

  const { data, error } = await writer.from('artists')
    .update({ spotify_id: null, spotify_url: null, is_active: false })
    .eq('id', artistId).eq('spotify_id', request.expected_spotify_id)
    .select(ARTIST_IDENTITY_COLUMNS)
  if (error) {
    console.error('Error removing the Spotify link:', error.code ?? 'unknown')
    return fail(500, 'Could not remove the Spotify link. Nothing was changed.')
  }
  if (!data || data.length === 0) return fail(409, 'This artist changed since you opened it. Reload and try again.')

  const previous = await settlePreviousConnectionData({ db: writer, artistId, provider: 'spotify', previousId: request.expected_spotify_id })
  return { ok: true, artist: data[0] as unknown as ArtistIdentity, tracking_stopped: artist.is_active === true, previous }
}
