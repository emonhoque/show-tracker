import 'server-only'
import { getAlbumTracks } from '@/lib/spotify'

// Tracklists for the artist page's recent releases (P6-11, DEC-099, DEC-137). Fetched on demand when a member expands
// a release, never ingested into the database. One server-side request per album at most per cache period: a small
// per-instance cache and a single in-flight request per album keep repeated expansion from fanning out to Spotify.

export interface ReleaseTrack {
  id: string
  name: string
  number: number
  disc: number
  durationMs: number
  /** Spotify track link, only when Spotify supplied its own open.spotify.com URL. */
  spotifyUrl: string | null
  artists: string[]
}

export interface Tracklist { tracks: ReleaseTrack[]; truncated: boolean }

const TTL_MS = 12 * 60 * 60 * 1000
const MAX_ENTRIES = 200
const cache = new Map<string, { expires: number; value: Tracklist }>()
const inFlight = new Map<string, Promise<Tracklist>>()

const trackUrl = (value: unknown) =>
  typeof value === 'string' && /^https:\/\/open\.spotify\.com\/track\/[A-Za-z0-9]{22}$/.test(value) ? value : null

export async function readTracklist(albumSpotifyId: string, now = Date.now()): Promise<Tracklist> {
  const hit = cache.get(albumSpotifyId)
  if (hit && hit.expires > now) return hit.value
  const pending = inFlight.get(albumSpotifyId)
  if (pending) return pending

  const request = (async () => {
    const { tracks, truncated } = await getAlbumTracks(albumSpotifyId)
    const value: Tracklist = {
      truncated,
      tracks: tracks
        .filter((track) => track && typeof track.name === 'string')
        .map((track) => ({
          id: String(track.id ?? ''),
          name: track.name,
          number: Number(track.track_number) || 0,
          disc: Number(track.disc_number) || 1,
          durationMs: Number(track.duration_ms) || 0,
          spotifyUrl: trackUrl(track.external_urls?.spotify),
          artists: (track.artists ?? []).map((artist) => artist?.name).filter((name): name is string => typeof name === 'string'),
        }))
        .sort((a, b) => a.disc - b.disc || a.number - b.number),
    }
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value!)
    cache.set(albumSpotifyId, { expires: Date.now() + TTL_MS, value })
    return value
  })()
  inFlight.set(albumSpotifyId, request)
  try {
    return await request
  } finally {
    inFlight.delete(albumSpotifyId)
  }
}

/** Test hook: forget cached tracklists. */
export function clearTracklistCache() {
  cache.clear()
  inFlight.clear()
}
