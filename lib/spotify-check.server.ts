import 'server-only'
import { isSpotifyImageUrl } from '@/lib/entities'
import type { SpotifyCheck } from '@/lib/show-import/review'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'

/** What Spotify says about artist ids a package or a file names. `unchecked`: Spotify is not set up or could not be reached. */
export async function checkSpotifyArtists(ids: readonly string[]): Promise<Map<string, SpotifyCheck>> {
  const checks = new Map<string, SpotifyCheck>()
  if (!isSpotifyConfigured) {
    for (const id of ids) checks.set(id, { state: 'unchecked' })
    return checks
  }
  const queue = [...new Set(ids)]
  await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        const artist = await getArtist(id, AbortSignal.timeout(8000))
        const image = artist.images?.[0]?.url
        checks.set(id, { state: 'verified', name: artist.name, image_url: isSpotifyImageUrl(image) ? image : null })
      } catch (error) {
        const status = (error as { status?: number }).status
        checks.set(id, status === 404 || status === 400 ? { state: 'missing' } : { state: 'unchecked' })
      }
    }
  }))
  return checks
}
