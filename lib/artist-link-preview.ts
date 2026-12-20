import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { isSpotifyImageUrl, spotifyArtistUrl } from '@/lib/entities'
import { type AppleMusicCandidate } from '@/lib/apple-music'
import { lookupAppleArtist, claimThrough } from '@/lib/apple-music.server'
import { parseAppleMusicArtistInput, parseSpotifyArtistInput } from '@/lib/artist-link-input'
import { spotifyReadFailure, type Deps as SpotifyDeps } from '@/lib/artist-spotify'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import type { SpotifyCandidate } from '@/lib/spotify-suggestions'

// What a pasted Spotify or Apple Music link, URI or ID names, shown for confirmation before anything is saved (manual artist
// linking). Read only: nothing here writes. The pasted text is only ever parsed for its identifier (lib/artist-link-input.ts);
// the identifier then goes to the provider's existing fixed client (Spotify's artist endpoint, Apple's lookup endpoint). No pasted
// address is ever requested, so no text a caller types can make the server fetch another address.

// ---- Spotify ---------------------------------------------------------------------------------------------------------------

export const previewRequestSchema = z.strictObject({ input: z.string().max(500) })

/** The matched artist, as the dialog shows it before anything is saved. Spotify no longer reports popularity, and followers only sometimes. */
export type SpotifyPreview = SpotifyCandidate & { followers: number | null }

export type PreviewResult =
  | { ok: true; preview: SpotifyPreview }
  | { ok: false; status: number; error: string; retry_after?: number }

/**
 * Reads a pasted Spotify link, URI or ID and shows who it names, without saving anything: the artist's name, picture, genres
 * and followers from Spotify's fixed artist endpoint, and which Show Tracker artist (if any) already holds it. Only the
 * extracted 22-character ID is ever sent to Spotify, never the pasted text, so nothing the caller types can make the
 * server request another address. The same checks run again when the link is saved.
 */
export async function previewSpotifyArtist(supabase: SupabaseClient, artistId: string, input: string, deps: SpotifyDeps = {}): Promise<PreviewResult> {
  const fetchArtist = deps.fetchArtist ?? getArtist
  const configured = deps.configured ?? isSpotifyConfigured
  const fail = (status: number, error: string, extra: { retry_after?: number } = {}): PreviewResult => ({ ok: false, status, error, ...extra })

  const parsed = parseSpotifyArtistInput(input)
  if (!parsed.ok) return fail(400, parsed.error)
  const { data: current, error: readError } = await supabase.from('artists').select('id').eq('id', artistId).maybeSingle()
  if (readError) return fail(500, 'Could not read the artist. Try again.')
  if (!current) return fail(404, 'Artist not found.')
  if (!configured) return fail(503, 'Spotify is not available right now, so the profile cannot be checked. Try again later.')

  const { data: holder, error: holderError } = await supabase.from('artists').select('id, artist_name, is_active').eq('spotify_id', parsed.id).maybeSingle()
  if (holderError) return fail(500, 'Could not check the Spotify profile. Try again.')

  let found
  try {
    found = await fetchArtist(parsed.id, AbortSignal.timeout(8000))
  } catch (error) {
    const failure = spotifyReadFailure(error)
    return fail(failure.status, failure.error, failure.retry_after ? { retry_after: failure.retry_after } : {})
  }
  if (!found || typeof found.name !== 'string' || !found.name.trim()) return fail(400, 'Spotify has no artist with that ID.')

  const image = found.images?.[0]?.url
  const followers = found.followers?.total
  return {
    ok: true,
    preview: {
      id: parsed.id,
      name: found.name,
      genres: Array.isArray(found.genres) ? found.genres.filter((genre) => typeof genre === 'string').slice(0, 4) : [],
      image_url: isSpotifyImageUrl(image) ? image : null,
      profile_url: spotifyArtistUrl(parsed.id),
      followers: typeof followers === 'number' && Number.isFinite(followers) && followers >= 0 ? followers : null,
      show_tracker: holder ? (holder as { id: string; artist_name: string; is_active: boolean | null }) : null,
    },
  }
}

// ---- Apple Music -----------------------------------------------------------------------------------------------------------

type AppleDeps = { lookup?: typeof lookupAppleArtist }
const appleFail = (status: number, error: string, extra: { retry_after?: number } = {}) => ({ ok: false as const, status, error, ...extra })

export const applePreviewSchema = z.strictObject({ input: z.string().max(500) })

export type ApplePreviewResult =
  | { ok: true; preview: AppleMusicCandidate; storefront: string }
  | { ok: false; status: number; error: string; retry_after?: number }

/**
 * Reads a pasted Apple Music link or artist number and shows who it names, without saving anything: Apple's name, primary
 * genre and profile link for the number, and which Show Tracker artist (if any) already holds it. Apple supplies no artwork or
 * follower counts. Only the extracted number and a two-letter storefront go to Apple's fixed lookup endpoint (through the shared
 * request budget), never the pasted text. The save repeats the checks.
 */
export async function previewAppleMusicArtist(supabase: SupabaseClient, artistId: string, input: string, deps: AppleDeps = {}): Promise<ApplePreviewResult> {
  const lookup = deps.lookup ?? lookupAppleArtist
  const parsed = parseAppleMusicArtistInput(input)
  if (!parsed.ok) return appleFail(400, parsed.error)
  const { data: current, error: readError } = await supabase.from('artists').select('id').eq('id', artistId).maybeSingle()
  if (readError) return appleFail(500, 'Could not read the artist. Try again.')
  if (!current) return appleFail(404, 'Artist not found.')

  const { data: holder, error: holderError } = await supabase.from('artists').select('id, artist_name').eq('apple_music_artist_id', parsed.id).maybeSingle()
  if (holderError) return appleFail(500, 'Could not check the Apple Music profile. Try again.')

  const found = await lookup(parsed.id, parsed.storefront, claimThrough(supabase))
  if (!found.ok) return appleFail(found.status, found.error, found.retry_after ? { retry_after: found.retry_after } : {})
  if (!found.value) {
    return appleFail(400, 'Apple Music has no artist with that number. It may be an album or song link, or the artist may not be available in that country.')
  }
  return { ok: true, preview: { ...found.value, show_tracker: holder ? (holder as { id: string; artist_name: string }) : null }, storefront: parsed.storefront }
}
