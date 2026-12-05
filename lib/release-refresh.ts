import type { SupabaseClient } from '@supabase/supabase-js'
import { getArtistAlbums, mapSpotifyReleaseToRelease } from '@/lib/spotify'

/** Releases dated within this many days are stored by a refresh. */
export const RECENT_RELEASE_DAYS = 30

export interface ReleaseRefreshResult {
  artist: string
  status: 'success' | 'no_new_releases' | 'error'
  newReleases?: number
  error?: string
}

/**
 * Refreshes one artist: fetches its Spotify albums, upserts those released in the last
 * RECENT_RELEASE_DAYS days (keyed on spotify_id) and stamps `last_checked`. This is the
 * unit the cron route runs for every active artist, kept separate so a single artist can be
 * refreshed through exactly the same code (acceptance Option A). Never throws.
 */
export async function refreshArtistReleases(
  db: SupabaseClient,
  artist: { id: string; artist_name: string; spotify_id: string },
  now: Date = new Date(),
): Promise<ReleaseRefreshResult> {
  try {
    const spotifyReleases = await getArtistAlbums(artist.spotify_id, 50)

    const cutoff = new Date(now)
    cutoff.setDate(cutoff.getDate() - RECENT_RELEASE_DAYS)
    const recentReleases = spotifyReleases.filter((release) => new Date(release.release_date) >= cutoff)

    let result: ReleaseRefreshResult
    if (recentReleases.length > 0) {
      const releasesToInsert = recentReleases.map((release) => mapSpotifyReleaseToRelease(release, artist.id))
      const { data: newReleases, error: insertError } = await db
        .from('releases')
        .upsert(releasesToInsert, { onConflict: 'spotify_id', ignoreDuplicates: false })
        .select()

      if (insertError) {
        console.error(`Error inserting releases for ${artist.artist_name}:`, insertError)
        result = { artist: artist.artist_name, status: 'error', error: insertError.message }
      } else {
        result = { artist: artist.artist_name, status: 'success', newReleases: newReleases.length }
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
