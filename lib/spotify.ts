import { answerOf, serviceAnswered } from '@/lib/admin-alerts/services.server'
import { requestProvider, type ProviderFailure } from '@/lib/integrations/request.server'
import type { SpotifyArtist, SpotifyRelease } from './types'

const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID
const SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET

// Check if Spotify API credentials are available
export const isSpotifyConfigured = !!(SPOTIFY_CLIENT_ID && SPOTIFY_CLIENT_SECRET)

/** Time limits. Each covers one request; a caller's own signal can end the work earlier, the wait for a token included. */
const TOKEN_TIMEOUT_MS = 5000
const REQUEST_TIMEOUT_MS = 8000
/** One page of a catalog. Generous: a refresh reads up to ARTIST_ALBUMS_MAX_PAGES of them and has its own total limit. */
const PAGE_TIMEOUT_MS = 10_000

/**
 * A failed request to Spotify. `kind` says what happened. `status` is Spotify's answer about the thing asked for, and
 * `retryAfter` its pause in whole seconds. A failure to get an access token has no `status`: a refused token says nothing
 * about the artist or album, so it must not read as "no such artist". A rate limit of the token address is one all the same:
 * `kind` and `retryAfter` say so.
 */
export class SpotifyError extends Error {
  readonly kind: ProviderFailure['kind']
  readonly asked: 'token' | 'catalog'
  readonly status?: number
  readonly retryAfter?: number
  readonly quotaExceeded: boolean
  constructor(failure: ProviderFailure, asked: 'token' | 'catalog') {
    super(asked === 'token' ? 'Spotify gave no access token'
      : failure.status ? `Spotify API error: ${failure.status}`
      : failure.kind === 'timeout' ? 'Spotify did not answer in time' : 'Spotify could not be reached')
    this.name = 'SpotifyError'
    this.kind = failure.kind
    this.asked = asked
    this.retryAfter = failure.retryAfter
    this.quotaExceeded = Boolean(failure.quotaExceeded)
    if (asked === 'catalog') this.status = failure.status
  }
}

let accessToken: string | null = null
let tokenExpiry: number = 0
let tokenRequest: Promise<string> | null = null

async function requestToken(): Promise<string> {
  const result = await requestProvider({
    provider: 'Spotify token',
    url: 'https://accounts.spotify.com/api/token',
    init: {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64')}`
      },
      body: 'grant_type=client_credentials'
    },
    timeoutMs: TOKEN_TIMEOUT_MS,
    readRateLimitReason: true,
    parse: (body) => {
      const { access_token: token, expires_in: seconds } = body as { access_token?: unknown; expires_in?: unknown }
      if (typeof token !== 'string' || !token) throw new Error('no token')
      return { token, seconds: Number(seconds) || 0 }
    },
  })
  if (!result.ok) {
    // Refused with any 4xx, it is the key: Spotify answers 400 to one it does not know.
    serviceAnswered('spotify', result.failure.kind === 'rejected' ? 'credentials' : answerOf(result))
    throw new SpotifyError(result.failure, 'token')
  }
  accessToken = result.value.token
  tokenExpiry = Date.now() + (result.value.seconds * 1000) - 60000 // Refresh 1 minute early
  return accessToken
}

/** The access token. Requests at the same moment share one request for it, so no caller's signal may end that request. */
async function getAccessToken(signal?: AbortSignal): Promise<string> {
  if (!isSpotifyConfigured) {
    throw new Error('Spotify API credentials not configured')
  }
  if (accessToken && Date.now() < tokenExpiry) {
    return accessToken
  }
  const token = tokenRequest ??= requestToken().finally(() => { tokenRequest = null })
  if (!signal) return token
  let stop = () => {}
  const ended = new Promise<never>((_, reject) => {
    stop = () => reject(new SpotifyError({ kind: 'timeout' }, 'token'))
    if (signal.aborted) stop()
    else signal.addEventListener('abort', stop, { once: true })
  })
  try {
    return await Promise.race([token, ended])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

async function readSpotify<T>(url: string, timeoutMs: number, signal: AbortSignal | undefined, parse: (body: unknown) => T): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const token = await getAccessToken(signal)
    const result = await requestProvider({
      provider: 'Spotify', url, init: { headers: { 'Authorization': `Bearer ${token}` }, signal }, timeoutMs, readRateLimitReason: true, parse,
    })
    // A caller who gave up (another letter typed, a run at its end) says nothing about Spotify, and the first 401 is a token that ended early.
    if (!signal?.aborted && !(attempt === 0 && !result.ok && result.failure.status === 401)) serviceAnswered('spotify', answerOf(result))
    if (result.ok) return result.value
    // Spotify no longer takes this token, whatever its expiry said: ask once more with a new one instead of failing for up to an hour.
    if (result.failure.status !== 401 || attempt > 0) throw new SpotifyError(result.failure, 'catalog')
    if (accessToken === token) accessToken = null
  }
}

/** The list a catalog answer promises. An answer without one is not an empty catalog: it is a failed request, and nothing may be learned from it. */
function listOf<T>(page: { items?: T[] } | null | undefined): T[] {
  if (!Array.isArray(page?.items)) throw new Error('no items')
  return page.items
}

/** Throws a `SpotifyError`, which carries `retryAfter` on a rate limit so callers can pause instead of retrying (MAINT-18). */
export async function searchArtists(query: string, limit: number = 10, signal?: AbortSignal): Promise<SpotifyArtist[]> {
  // Feb 2026: Search limit max reduced from 50 to 10
  const clampedLimit = Math.min(limit, 10)
  return readSpotify(
    `https://api.spotify.com/v1/search?q=${encodeURIComponent(query)}&type=artist&limit=${clampedLimit}`,
    REQUEST_TIMEOUT_MS, signal, (body) => listOf((body as { artists?: { items?: SpotifyArtist[] } } | null)?.artists),
  )
}

/** Throws a `SpotifyError`; its `status` is 400 or 404 when Spotify has no artist with that ID. */
export async function getArtist(artistId: string, signal?: AbortSignal): Promise<SpotifyArtist> {
  return readSpotify(`https://api.spotify.com/v1/artists/${artistId}`, REQUEST_TIMEOUT_MS, signal, (body) => {
    if (!body || typeof body !== 'object') throw new Error('no artist')
    return body as SpotifyArtist
  })
}

/** One album or single (GET /v1/albums/{id}?market=US) with its full catalog metadata for metadata refresh (FT-0414). */
export async function getAlbum(albumId: string, signal?: AbortSignal): Promise<SpotifyRelease> {
  return readSpotify(`https://api.spotify.com/v1/albums/${albumId}?market=US`, REQUEST_TIMEOUT_MS, signal, (body) => {
    if (!body || typeof body !== 'object') throw new Error('no album')
    const album = body as Partial<SpotifyRelease>
    if (typeof album.id !== 'string' || typeof album.name !== 'string' || typeof album.album_type !== 'string' || typeof album.release_date !== 'string') {
      throw new Error('incomplete album')
    }
    return album as SpotifyRelease
  })
}

/** What Spotify says about one song or album, as far as Top Picks shows it. */
export interface SpotifyItem { name: string; artists: { name: string }[]; images?: { url: string }[]; album_type?: string; total_tracks?: number }

const spotifyItem = (body: unknown): SpotifyItem => {
  const { name, artists, album, images, album_type, total_tracks } = (body ?? {}) as Partial<SpotifyItem> & { album?: { images?: { url: string }[] } }
  if (typeof name !== 'string' || !Array.isArray(artists)) throw new Error('no such item')
  return { name, artists, images: album?.images ?? images, album_type, total_tracks }
}

/**
 * One song (GET /v1/tracks/{id}) or album (GET /v1/albums/{id}). The market is named, because without one Spotify calls everything unavailable
 * to an application that has no user. The caller has validated `id`. Throws a `SpotifyError`; its `status` is 400 or 404 when there is none.
 */
export async function getSpotifyItem(kind: 'track' | 'album', id: string, signal?: AbortSignal): Promise<SpotifyItem> {
  return readSpotify(`https://api.spotify.com/v1/${kind}s/${id}?market=US`, REQUEST_TIMEOUT_MS, signal, spotifyItem)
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
 * so a catalog that shifts between pages cannot produce duplicates. Throws on any upstream error (including 429), so a
 * refresh records the failure instead of storing a partial catalog. `signal` ends the reading of all pages.
 */
export async function getArtistAlbums(artistId: string, signal?: AbortSignal): Promise<SpotifyRelease[]> {
  const byId = new Map<string, SpotifyRelease>()
  let offset = 0
  let more = true
  let pages = 0

  // Feb 2026: album_group field removed; include_groups parameter may no longer work.
  // Fetch all albums and filter client-side by album_type instead.
  while (more && pages < ARTIST_ALBUMS_MAX_PAGES) {
    const data = await readSpotify(
      `https://api.spotify.com/v1/artists/${artistId}/albums?limit=${ARTIST_ALBUMS_PAGE}&offset=${offset}&market=US`,
      PAGE_TIMEOUT_MS, signal, (body) => {
        const page = body as { items?: SpotifyRelease[]; next?: string | null; total?: number }
        return { ...page, items: listOf(page) }
      },
    )
    pages++
    const { items } = data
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
  const tracks: SpotifyTrack[] = []
  let url: string | null = `https://api.spotify.com/v1/albums/${albumId}/tracks?limit=${ALBUM_TRACKS_PAGE}&market=US`
  for (let page = 0; url && page < ALBUM_TRACKS_MAX_PAGES; page++) {
    const data: { items: SpotifyTrack[]; next?: string | null } = await readSpotify(url, REQUEST_TIMEOUT_MS, undefined, (body) => {
      const page = body as { items?: SpotifyTrack[]; next?: string | null }
      return { ...page, items: listOf(page) }
    })
    tracks.push(...data.items)
    // Follow only Spotify's own pagination links.
    url = typeof data.next === 'string' && data.next.startsWith('https://api.spotify.com/v1/albums/') ? data.next : null
  }
  return { tracks, truncated: Boolean(url) }
}
