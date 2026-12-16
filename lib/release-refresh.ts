import type { SupabaseClient } from '@supabase/supabase-js'
import { mapSpotifyReleaseToRelease } from '@/lib/spotify'
import type { SpotifyRelease } from '@/lib/types'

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
