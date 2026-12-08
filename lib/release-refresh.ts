import type { SupabaseClient } from '@supabase/supabase-js'
import { getArtistAlbums, mapSpotifyReleaseToRelease } from '@/lib/spotify'
import type { SpotifyRelease } from '@/lib/types'

/** Releases dated within this many days are stored by a refresh. */
export const RECENT_RELEASE_DAYS = 30

export interface ReleaseRefreshResult {
  artist: string
  status: 'success' | 'no_new_releases' | 'error'
  newReleases?: number
  error?: string
}

/**
 * Stores an artist's Spotify releases: one canonical row per Spotify release (releases_spotify_id_key).
 *
 * A release not stored yet is inserted with `artist_id` = the artist whose refresh found it. A release already stored
 * (a collaboration another credited artist's refresh found first) keeps its `artist_id`: only its Spotify metadata
 * and credits are updated, so the association never depends on the order artists are refreshed in (MAINT-15 part D).
 * Credited artists are associated through the stored credits' Spotify IDs (MIG-041), not through `artist_id`.
 *
 * Returns the number of releases newly stored, or the database error.
 */
export async function storeArtistReleases(
  db: SupabaseClient,
  artistId: string,
  releases: readonly SpotifyRelease[],
): Promise<{ inserted: number; error: { message: string } | null }> {
  if (releases.length === 0) return { inserted: 0, error: null }
  const rows = releases.map((release) => mapSpotifyReleaseToRelease(release, artistId))
  // Insert what is new; an existing row (concurrent refresh included) is left untouched by this statement.
  const { data: inserted, error: insertError } = await db
    .from('releases')
    .upsert(rows, { onConflict: 'spotify_id', ignoreDuplicates: true })
    .select('spotify_id')
  if (insertError) return { inserted: 0, error: insertError }

  const insertedIds = new Set((inserted ?? []).map((row: { spotify_id: string }) => row.spotify_id))
  const existing = rows.filter((row) => !insertedIds.has(row.spotify_id))
    .map((row) => {
      const metadata: Partial<typeof row> = { ...row }
      delete metadata.artist_id
      return metadata
    })
  if (existing.length > 0) {
    const { error: updateError } = await db
      .from('releases')
      .upsert(existing, { onConflict: 'spotify_id', ignoreDuplicates: false })
      .select('spotify_id')
    if (updateError) return { inserted: insertedIds.size, error: updateError }
  }
  return { inserted: insertedIds.size, error: null }
}

/**
 * Refreshes one artist: fetches its Spotify albums, stores those released in the last RECENT_RELEASE_DAYS days and
 * stamps `last_checked`. This is the unit the cron route runs for every active artist, kept separate so a single
 * artist can be refreshed through exactly the same code (acceptance Option A). Never throws.
 */
export async function refreshArtistReleases(
  db: SupabaseClient,
  artist: { id: string; artist_name: string; spotify_id: string },
  now: Date = new Date(),
): Promise<ReleaseRefreshResult> {
  try {
    const spotifyReleases = await getArtistAlbums(artist.spotify_id)

    const cutoff = new Date(now)
    cutoff.setDate(cutoff.getDate() - RECENT_RELEASE_DAYS)
    const recentReleases = spotifyReleases.filter((release) => new Date(release.release_date) >= cutoff)

    let result: ReleaseRefreshResult
    if (recentReleases.length > 0) {
      const stored = await storeArtistReleases(db, artist.id, recentReleases)
      if (stored.error) {
        console.error(`Error inserting releases for ${artist.artist_name}:`, stored.error)
        result = { artist: artist.artist_name, status: 'error', error: stored.error.message }
      } else {
        result = { artist: artist.artist_name, status: 'success', newReleases: stored.inserted }
      }
    } else {
      result = { artist: artist.artist_name, status: 'no_new_releases', newReleases: 0 }
    }

    await db.from('artists').update({ last_checked: new Date().toISOString() }).eq('id', artist.id)
    return result
  } catch (error) {
    console.error(`Error checking releases for ${artist.artist_name}:`, error)
    return { artist: artist.artist_name, status: 'error', error: error instanceof Error ? error.message : 'Unknown error' }
  }
}
