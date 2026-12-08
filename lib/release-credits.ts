import type { SupabaseClient } from '@supabase/supabase-js'
import { releaseCredits, storedCredits } from '@/lib/release-catalog'
import { idChunks, logStatisticsError, readAll } from '@/lib/statistics-read'
import type { Release, ReleaseCredit } from '@/lib/types'

// Credited artists of a release (MAINT-15 part D), resolved on the server: see releaseCredits for the rule.

/**
 * Adds `credits` to each release, reading the matching artist records under the caller's session. If that read fails
 * the credits still render, linking to the Spotify artist view, which itself leads on to a profile that exists.
 */
export async function withReleaseCredits<T extends Pick<Release, 'artists'>>(supabase: SupabaseClient, releases: readonly T[]): Promise<Array<T & { credits: ReleaseCredit[] }>> {
  const spotifyIds = [...new Set(releases.flatMap((release) => storedCredits(release.artists).flatMap((c) => (c.spotifyId ? [c.spotifyId] : []))))]
  const records = new Map<string, { id: string; slug: string | null }>()
  try {
    for (const chunk of idChunks(spotifyIds)) {
      const rows = await readAll<{ id: string; spotify_id: string; slug: string | null }>((from, to) => supabase.from('artists')
        .select('id, spotify_id, slug', { count: 'exact' }).in('spotify_id', chunk).order('spotify_id').range(from, to), (row) => row.spotify_id)
      for (const row of rows) records.set(row.spotify_id, { id: row.id, slug: row.slug })
    }
  } catch (error) {
    logStatisticsError('release credits', error)
    records.clear()
  }
  return releases.map((release) => ({ ...release, credits: releaseCredits(release, records) }))
}
