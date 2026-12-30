import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { ARTIST_IDENTITY_COLUMNS, type ArtistIdentity } from '@/lib/entities'

// Removing an artist's Spotify link, for whoever may manage artists. The Show Tracker artist is never touched beyond the link itself: its name, note,
// internal ID, slug, shows, lineups, attendance, follows, merchandise, Apple Music profile and artwork all stay.
//
// public.unlink_artist_spotify (MIG-160) asks for the permission and does it in one step on the person's own session, only while the artist still holds
// the Spotify profile they saw: the Spotify ID and address become empty and release tracking stops, because it cannot exist without a Spotify profile.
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
  artistId: string
  provider: 'spotify'
  previousId: string
  policy?: PreviousConnectionPolicy
}): Promise<PreviousConnectionOutcome> {
  void context.artistId; void context.provider; void context.previousId
  return { policy: context.policy ?? PREVIOUS_CONNECTION_POLICY, releases: 'kept', artwork: 'kept', tracks: 'not-stored' }
}

// ---- Removing the Spotify link ----------------------------------------------------------------------------------------------

export type UnlinkResult =
  | { ok: true; artist: ArtistIdentity; tracking_stopped: boolean; previous: PreviousConnectionOutcome }
  | { ok: false; status: number; error: string }

const fail = (status: number, error: string): UnlinkResult => ({ ok: false, status, error })

/** `session` is the person's own: the database function asks whether they may. */
export async function unlinkArtistSpotify(session: SupabaseClient, artistId: string, request: UnlinkRequest): Promise<UnlinkResult> {
  const { data, error } = await session.rpc('unlink_artist_spotify', { p_artist_id: artistId, p_expected: request.expected_spotify_id })
  if (error) {
    if (error.code === '42501') return fail(403, 'You don’t have permission to remove a Spotify link.')
    console.error('Error removing the Spotify link:', error.code ?? 'unknown')
    return fail(500, 'Could not remove the Spotify link. Nothing was changed.')
  }
  const result = data as { status?: string; tracking_stopped?: boolean } | null
  switch (result?.status) {
    case 'unlinked': break
    case 'not_found': return fail(404, 'Artist not found.')
    case 'stale': return fail(409, 'This artist changed since you opened it. Reload and try again.')
    case 'not_linked': return fail(409, 'This artist is not linked to Spotify, so there is nothing to remove.')
    case 'secret_badge': return fail(409, 'A secret badge is defined by this Spotify profile, so the link cannot be removed. Nothing was changed.')
    case 'needed': return fail(409, 'Something only a full administrator can change needs this Spotify profile, so the link cannot be removed. Nothing was changed.')
    default: return fail(500, 'Could not remove the Spotify link. Nothing was changed.')
  }
  const { data: artist, error: readError } = await session.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', artistId).maybeSingle()
  if (readError || !artist) return fail(500, 'The link was removed, but the artist could not be read back. Reload the page.')
  const previous = await settlePreviousConnectionData({ artistId, provider: 'spotify', previousId: request.expected_spotify_id })
  return { ok: true, artist: artist as unknown as ArtistIdentity, tracking_stopped: result.tracking_stopped === true, previous }
}
