import type { SpotifyArtist, SpotifyRelease } from './types'

const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID
const SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET

// Check if Spotify API credentials are available
export const isSpotifyConfigured = !!(SPOTIFY_CLIENT_ID && SPOTIFY_CLIENT_SECRET)

let accessToken: string | null = null
let tokenExpiry: number = 0

async function getAccessToken(): Promise<string> {
  if (!isSpotifyConfigured) {
    throw new Error('Spotify API credentials not configured')
  }

  // Check if we have a valid token
  if (accessToken && Date.now() < tokenExpiry) {
    return accessToken
  }

  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Authorization': `Basic ${Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64')}`
    },
    body: 'grant_type=client_credentials'
  })

  if (!response.ok) {
    throw new Error(`Failed to get Spotify access token: ${response.statusText}`)
  }

  const data = await response.json()
  accessToken = data.access_token
  tokenExpiry = Date.now() + (data.expires_in * 1000) - 60000 // Refresh 1 minute early

  if (!accessToken) {
    throw new Error('Failed to get access token from Spotify response')
  }

  return accessToken
}

/**
 * Throws on an upstream error, carrying Spotify's HTTP `status` and, for a 429, `retryAfter` in whole seconds when
 * Spotify gives it (MAINT-18, so callers can pause instead of retrying). `signal` bounds the request.
 */
export async function searchArtists(query: string, limit: number = 10, signal?: AbortSignal): Promise<SpotifyArtist[]> {
  const token = await getAccessToken()
  // Feb 2026: Search limit max reduced from 50 to 10
  const clampedLimit = Math.min(limit, 10)

  const response = await fetch(
    `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=artist&limit=${clampedLimit}`,
    {
      headers: {
        'Authorization': `Bearer ${token}`
      },
      signal
    }
  )

  if (!response.ok) {
    const errorBody = await response.text().catch(() => 'no body')
    console.error(`Spotify search error: ${response.status} ${response.statusText}`, errorBody)
    const retryAfter = Number(response.headers.get('retry-after'))
    throw Object.assign(new Error(`Spotify API error: ${response.status} ${response.statusText}`), {
      status: response.status,
      ...(response.status === 429 && Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfter: Math.ceil(retryAfter) } : {}),
    })
  }

  const data = await response.json()
  return data.artists.items
}

/** Throws on an upstream error, carrying Spotify's HTTP `status`; `signal` bounds the artist request. */
export async function getArtist(artistId: string, signal?: AbortSignal): Promise<SpotifyArtist> {
  const token = await getAccessToken()
  
  const response = await fetch(
    `https://api.spotify.com/v1/artists/${artistId}`,
    {
      headers: {
        'Authorization': `Bearer ${token}`
      },
      signal
    }
  )

  if (!response.ok) {
    const errorBody = await response.text().catch(() => 'no body')
    console.error(`Spotify getArtist error for ${artistId}: ${response.status} ${response.statusText}`, errorBody)
    throw Object.assign(new Error(`Spotify API error: ${response.status} ${response.statusText}`), { status: response.status })
  }

  return response.json()
}

/** Spotify's documented maximum page size for Get Artist's Albums (B-53: 10, not 50). */
export const ARTIST_ALBUMS_PAGE = 10
/**
 * At most this many pages per artist (200 catalog entries). The endpoint documents no ordering, so a refresh cannot stop
 * at the first old release; it reads every page up to this cap, which keeps one artist's refresh bounded.
 */
export const ARTIST_ALBUMS_MAX_PAGES = 20

/**
 * An artist's albums and singles (GET /v1/artists/{id}/albums), read page by page at the documented page size (B-53).
 * Pages are requested by offset (never by following a returned URL) until Spotify reports no further page, a page comes
 * back empty, the reported total is reached, or ARTIST_ALBUMS_MAX_PAGES is hit. Entries are de-duplicated by Spotify ID,
 * so a catalog that shifts between pages cannot produce duplicates. Throws on any upstream error (including 429), as
 * before, so a refresh records the failure instead of storing a partial catalog.
 */
export async function getArtistAlbums(artistId: string): Promise<SpotifyRelease[]> {
  const token = await getAccessToken()
  const byId = new Map<string, SpotifyRelease>()
  let offset = 0
  let more = true
  let pages = 0

  // Feb 2026: album_group field removed; include_groups parameter may no longer work.
  // Fetch all albums and filter client-side by album_type instead.
  while (more && pages < ARTIST_ALBUMS_MAX_PAGES) {
    const response = await fetch(
      `https://api.spotify.com/v1/artists/${artistId}/albums?limit=${ARTIST_ALBUMS_PAGE}&offset=${offset}&market=US`,
      {
        headers: {
          'Authorization': `Bearer ${token}`
        }
      }
    )
    pages++

    if (!response.ok) {
      const errorBody = await response.text().catch(() => 'no body')
      console.error(`Spotify getArtistAlbums error for ${artistId}: ${response.status} ${response.statusText}`, errorBody)
      // The status lets a full refresh stop on a rate limit instead of asking for the next artist.
      throw Object.assign(new Error(`Spotify API error: ${response.status} ${response.statusText}`), { status: response.status })
    }

    const data: { items?: SpotifyRelease[]; next?: string | null; total?: number } = await response.json()
    const items = Array.isArray(data.items) ? data.items : []
    for (const item of items) {
      if (item && typeof item.id === 'string' && !byId.has(item.id)) byId.set(item.id, item)
    }
    offset += items.length
    more = Boolean(data.next) && items.length > 0 && (typeof data.total !== 'number' || offset < data.total)
  }

  if (more) console.warn(`Spotify getArtistAlbums for ${artistId}: stopped at the ${ARTIST_ALBUMS_MAX_PAGES}-page cap`)

  // Filter client-side to only albums and singles (replaces include_groups param)
  return [...byId.values()].filter(item => item.album_type === 'album' || item.album_type === 'single')
}

export function mapSpotifyArtistToArtist(spotifyArtist: SpotifyArtist, createdBy?: string) {
  return {
    artist_name: spotifyArtist.name,
    spotify_id: spotifyArtist.id,
    spotify_url: spotifyArtist.external_urls.spotify,
    image_url: spotifyArtist.images?.[0]?.url || null,
    genres: spotifyArtist.genres || [],
    // Feb 2026: popularity and followers removed from Artist responses
    popularity: spotifyArtist.popularity ?? null,
    followers_count: spotifyArtist.followers?.total ?? null,
    created_by: createdBy || null,
    is_active: true
  }
}

export function mapSpotifyReleaseToRelease(spotifyRelease: SpotifyRelease, artistId: string) {
  return {
    artist_id: artistId,
    spotify_id: spotifyRelease.id,
    name: spotifyRelease.name,
    release_type: spotifyRelease.album_type as 'album' | 'single' | 'compilation' | 'ep',
    release_date: spotifyRelease.release_date,
    spotify_url: spotifyRelease.external_urls.spotify,
    image_url: spotifyRelease.images?.[0]?.url || null,
    total_tracks: spotifyRelease.total_tracks || null,
    external_urls: spotifyRelease.external_urls || null,
    artists: spotifyRelease.artists || null
  }
}

export interface SpotifyTrack {
  id: string
  name: string
  track_number: number
  disc_number: number
  duration_ms: number
  external_urls?: { spotify?: string }
  artists?: Array<{ id: string; name: string }>
}

/** Spotify's documented maximum page size for Get Album Tracks; still supported after the February 2026 changes. */
const ALBUM_TRACKS_PAGE = 50
/** At most this many pages per album (200 tracks), so one request can never fan out without bound. */
const ALBUM_TRACKS_MAX_PAGES = 4

/**
 * The tracks of one album, single or EP, in disc and track order (GET /v1/albums/{id}/tracks). The caller has already
 * validated `albumId` as a base-62 Spotify ID taken from the stored catalog, never from free input. Throws on an
 * upstream error; returns `truncated` when the album has more tracks than the bounded pages allow.
 */
export async function getAlbumTracks(albumId: string): Promise<{ tracks: SpotifyTrack[]; truncated: boolean }> {
  const token = await getAccessToken()
  const tracks: SpotifyTrack[] = []
  let url: string | null = `https://api.spotify.com/v1/albums/${albumId}/tracks?limit=${ALBUM_TRACKS_PAGE}&market=US`
  for (let page = 0; url && page < ALBUM_TRACKS_MAX_PAGES; page++) {
    const response: Response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
    if (!response.ok) {
      console.error(`Spotify getAlbumTracks error for ${albumId}: ${response.status} ${response.statusText}`)
      throw new Error(`Spotify API error: ${response.status}`)
    }
    const data: { items?: SpotifyTrack[]; next?: string | null } = await response.json()
    tracks.push(...(data.items ?? []))
    // Follow only Spotify's own pagination links.
    url = typeof data.next === 'string' && data.next.startsWith('https://api.spotify.com/v1/albums/') ? data.next : null
  }
  return { tracks, truncated: Boolean(url) }
}
