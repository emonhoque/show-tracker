import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { ARTIST_IDENTITY_COLUMNS, isSpotifyImageUrl, spotifyArtistUrl, type ArtistIdentity } from '@/lib/entities'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'

// MAINT-18 (18C): link an existing artist identity to a Spotify profile, or refresh the details of an already linked
// one. The identity keeps its UUID, so every show, attendance selection, follow, release and merchandise record that
// points at it is untouched. Only spotify_id, spotify_url and (by the rule below) image_url are written. The caller is
// an administrator (decision 8); the write runs on that administrator's own session, so RLS and the column grants
// still apply, and the audit trigger on `artists` records the actor. No migration is involved.

const spotifyId = z.string().regex(/^[A-Za-z0-9]{22}$/, 'That is not a Spotify artist ID.')
const expected = {
  expected_spotify_id: spotifyId.nullable(),
  expected_image_url: z.string().max(2048).nullable(),
  replace_artwork: z.boolean().optional(),
}
export const linkRequestSchema = z.union([
  z.strictObject({ spotify_id: spotifyId, ...expected }),
  z.strictObject({ refresh: z.literal(true), ...expected }),
])
export type LinkRequest = z.infer<typeof linkRequestSchema>

/** What happened to the artwork, for the message the administrator reads. */
export type ArtworkOutcome =
  | 'set'               // Spotify's image was stored
  | 'unchanged'         // the stored image is already Spotify's current image
  | 'kept-upload'       // an uploaded image was kept (replacement was not approved)
  | 'kept-no-image'     // Spotify has no image; the stored one (if any) was kept

/**
 * The artwork rule (decision 9). An uploaded (non-Spotify) image is never replaced unless the administrator said so.
 * An empty or Spotify-hosted image takes Spotify's current one. Spotify having no image never clears a stored one.
 */
export function decideArtwork(current: string | null, spotifyImage: string | null, replaceUpload: boolean): { image_url?: string; outcome: ArtworkOutcome } {
  if (!spotifyImage) return { outcome: 'kept-no-image' }
  if (current === spotifyImage) return { outcome: 'unchanged' }
  const replaceable = !current || isSpotifyImageUrl(current)
  if (replaceable || replaceUpload) return { image_url: spotifyImage, outcome: 'set' }
  return { outcome: 'kept-upload' }
}

export type LinkResult =
  | { ok: true; artist: ArtistIdentity; spotify_name: string; artwork: ArtworkOutcome }
  | { ok: false; status: number; error: string; holder?: { id: string; artist_name: string }; retry_after?: number }

interface Deps { fetchArtist?: typeof getArtist; configured?: boolean }

export async function linkArtistToSpotify(supabase: SupabaseClient, artistId: string, request: LinkRequest, deps: Deps = {}): Promise<LinkResult> {
  const fetchArtist = deps.fetchArtist ?? getArtist
  const configured = deps.configured ?? isSpotifyConfigured
  const fail = (status: number, error: string, extra: Partial<Extract<LinkResult, { ok: false }>> = {}): LinkResult => ({ ok: false, status, error, ...extra })

  const { data: current, error: readError } = await supabase.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', artistId).maybeSingle()
  if (readError) return fail(500, 'Could not read the artist. Try again.')
  if (!current) return fail(404, 'Artist not found.')
  const artist = current as ArtistIdentity

  // Stale protection: the administrator saw this artist with these values. Anything else changed it since.
  if ((request.expected_spotify_id ?? null) !== (artist.spotify_id ?? null) || (request.expected_image_url ?? null) !== (artist.image_url ?? null)) {
    return fail(409, 'This artist changed since you opened it. Reload and try again.')
  }

  const targetId = 'refresh' in request ? artist.spotify_id : request.spotify_id
  if (!targetId) return fail(400, 'This artist is not linked to Spotify, so there is nothing to refresh.')
  if (!configured) return fail(503, 'Spotify is not available right now, so the profile cannot be checked. Try again later.')

  if (targetId !== artist.spotify_id) {
    const { data: holder, error: holderError } = await supabase.from('artists').select('id, artist_name').eq('spotify_id', targetId).neq('id', artistId).maybeSingle()
    if (holderError) return fail(500, 'Could not check the Spotify profile. Try again.')
    if (holder) return fail(409, `Another artist already uses that Spotify profile: ${holder.artist_name}. Nothing was changed.`, { holder })
  }

  let found
  try {
    found = await fetchArtist(targetId, AbortSignal.timeout(8000))
  } catch (error) {
    const { status, retryAfter } = error as { status?: number; retryAfter?: number }
    if (status === 404 || status === 400) return fail(400, 'Spotify has no artist with that ID.')
    if (status === 429) return fail(429, 'Spotify is busy. Try again in a moment.', retryAfter ? { retry_after: retryAfter } : {})
    return fail(502, 'Spotify could not be reached. Try again.')
  }

  const image = found.images?.[0]?.url
  const artwork = decideArtwork(artist.image_url, isSpotifyImageUrl(image) ? image : null, request.replace_artwork === true)
  const patch: Record<string, string> = { spotify_id: targetId, spotify_url: spotifyArtistUrl(targetId), ...(artwork.image_url ? { image_url: artwork.image_url } : {}) }

  // One conditional update: it applies only while spotify_id and image_url still hold the values read above.
  let update = supabase.from('artists').update(patch).eq('id', artistId)
  update = artist.spotify_id === null ? update.is('spotify_id', null) : update.eq('spotify_id', artist.spotify_id)
  update = artist.image_url === null ? update.is('image_url', null) : update.eq('image_url', artist.image_url)
  const { data, error } = await update.select(ARTIST_IDENTITY_COLUMNS)
  if (error) {
    if (error.code === '23505') return fail(409, 'Another artist already uses that Spotify profile. Nothing was changed.')
    if (error.code === '42501') return fail(403, 'You do not have permission to change this artist.')
    return fail(500, 'Could not save the artist. Try again.')
  }
  if (!data || data.length === 0) return fail(409, 'This artist changed since you opened it. Reload and try again.')
  return { ok: true, artist: data[0] as ArtistIdentity, spotify_name: found.name, artwork: artwork.outcome }
}
