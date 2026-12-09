// MAINT-22 (AC-04): shared types, filters, sorting and Spotify metadata consistency checks for generalized Release
// Management. Client-safe; no requests. Spotify remains the authoritative source of release metadata and tracking.
// Missing Apple Music links are never flagged as defects.

import { isSpotifyArtistId, isTrustedArtworkUrl } from '@/lib/entities'
import { normalizeSearchText } from '@/lib/search'
import { storedCredits } from '@/lib/release-catalog'

export const RELEASE_CATALOG_TYPES = ['all', 'album', 'single', 'ep', 'compilation'] as const
export type ReleaseCatalogType = (typeof RELEASE_CATALOG_TYPES)[number]

export const RELEASE_CATALOG_TYPE_LABELS: Record<ReleaseCatalogType, string> = {
  all: 'All types',
  album: 'Album',
  single: 'Single',
  ep: 'EP',
  compilation: 'Compilation',
}

export const RELEASE_CATALOG_SORTS = ['newest', 'oldest', 'title', 'artist', 'added'] as const
export type ReleaseCatalogSort = (typeof RELEASE_CATALOG_SORTS)[number]

export const RELEASE_CATALOG_SORT_LABELS: Record<ReleaseCatalogSort, string> = {
  newest: 'Newest release',
  oldest: 'Oldest release',
  title: 'Title',
  artist: 'Artist',
  added: 'Recently added',
}

export const RELEASE_INCONSISTENCY_IDS = [
  'missing_owner',
  'owner_untracked',
  'owner_no_spotify',
  'invalid_spotify_id',
  'missing_spotify_url',
  'missing_artwork',
  'missing_track_count',
  'missing_release_type',
  'unlinked_credits',
  'owner_not_in_credits',
] as const
export type ReleaseInconsistencyId = (typeof RELEASE_INCONSISTENCY_IDS)[number]

export const RELEASE_INCONSISTENCY_LABELS: Record<ReleaseInconsistencyId, string> = {
  missing_owner: 'No owning artist',
  owner_untracked: 'Owning artist untracked',
  owner_no_spotify: 'Owning artist has no Spotify ID',
  invalid_spotify_id: 'Unusual Spotify ID',
  missing_spotify_url: 'Missing Spotify link',
  missing_artwork: 'Missing artwork',
  missing_track_count: 'Missing track count',
  missing_release_type: 'Missing release type',
  unlinked_credits: 'Unlinked credited artist',
  owner_not_in_credits: 'Owner missing from credits',
}

export const RELEASE_INCONSISTENCY_DESCRIPTIONS: Record<ReleaseInconsistencyId, string> = {
  missing_owner: 'This release row has no primary artist_id reference.',
  owner_untracked: 'The primary artist has release tracking turned off and no other credited artist is tracked.',
  owner_no_spotify: 'The primary artist record has no Spotify artist ID linked.',
  invalid_spotify_id: 'The stored spotify_id does not match a standard 22-character Spotify album ID.',
  missing_spotify_url: 'No Spotify album URL is stored on this release.',
  missing_artwork: 'No trusted artwork URL is stored on this release.',
  missing_track_count: 'The stored track count is missing or zero.',
  missing_release_type: 'Spotify release_type (album, single, ep, compilation) is not recorded.',
  unlinked_credits: 'One or more credited Spotify artists on this release have no Show Tracker artist record.',
  owner_not_in_credits: 'The primary artist’s Spotify ID does not appear in the release’s stored credits.',
}

export interface ReleaseCatalogCredit {
  name: string
  spotify_id: string | null
  artist_id: string | null
  slug: string | null
  is_active: boolean | null
}

export interface ReleaseCatalogRow {
  id: string
  name: string
  release_type: string | null
  release_date: string
  total_tracks: number | null
  image_url: string | null
  spotify_id: string
  spotify_url: string | null
  created_at: string | null
  apple_music_id: string | null
  apple_music_url: string | null
  apple_music_kind: 'album' | 'song' | null
  artist_id: string | null
  artist_name: string | null
  artist_slug: string | null
  artist_spotify_id: string | null
  artist_is_active: boolean | null
  artist_last_checked: string | null
  credits: ReleaseCatalogCredit[]
  inconsistencies: ReleaseInconsistencyId[]
}

export interface ReleaseArtistFacet {
  id: string
  slug: string | null
  artist_name: string
  disambiguation: string | null
  spotify_id: string | null
  spotify_url: string | null
  is_active: boolean
  last_checked: string | null
  release_count: number
}

export interface ReleaseCatalogPage {
  releases: ReleaseCatalogRow[]
  total: number
  total_all: number
  offset: number
  limit: number
  years: string[]
  type_counts: Record<ReleaseCatalogType, number>
  inconsistency_total: number
  artists: ReleaseArtistFacet[]
  spotify: {
    configured: boolean
    total_artists: number
    tracked_artists: number
    checked_artists: number
    newest_check: string | null
    oldest_check: string | null
  }
}

export const RELEASE_DIRECTORY_PAGE_SIZE = 25

export const isSpotifyAlbumUrl = (value: unknown): value is string =>
  typeof value === 'string' && /^https:\/\/open\.spotify\.com\/album\/[A-Za-z0-9]{22}(?:\?.*)?$/.test(value)

export interface ArtistRecordInfo {
  id: string
  slug: string | null
  artist_name: string
  disambiguation: string | null
  spotify_id: string | null
  spotify_url: string | null
  is_active: boolean | null
  last_checked: string | null
}

export interface RawReleaseRecord {
  id: string
  artist_id: string | null
  spotify_id: string
  name: string
  release_type: string | null
  release_date: string
  spotify_url: string | null
  image_url: string | null
  total_tracks: number | null
  created_at: string | null
  artists: unknown
  apple_music_id: string | null
  apple_music_url: string | null
  apple_music_kind: 'album' | 'song' | null
}

/**
 * Derive factual metadata inconsistencies and resolved credits from stored release and artist rows alone.
 * Missing Apple Music links are intentionally never flagged.
 */
export function buildReleaseCatalogRow(
  raw: RawReleaseRecord,
  artistsById: ReadonlyMap<string, ArtistRecordInfo>,
  artistsBySpotifyId: ReadonlyMap<string, ArtistRecordInfo>,
): ReleaseCatalogRow {
  const owner = raw.artist_id ? artistsById.get(raw.artist_id) ?? null : null
  const parsedCredits = storedCredits(raw.artists)
  const credits: ReleaseCatalogCredit[] = parsedCredits.map((credit) => {
    const matched = credit.spotifyId ? artistsBySpotifyId.get(credit.spotifyId) : undefined
    return {
      name: credit.name,
      spotify_id: credit.spotifyId,
      artist_id: matched?.id ?? null,
      slug: matched?.slug ?? null,
      is_active: matched?.is_active ?? null,
    }
  })

  const inconsistencies: ReleaseInconsistencyId[] = []
  if (!raw.artist_id || !owner) {
    inconsistencies.push('missing_owner')
  } else {
    const anyTrackedCredit = credits.some((c) => c.is_active === true)
    if (owner.is_active !== true && !anyTrackedCredit) inconsistencies.push('owner_untracked')
    if (!owner.spotify_id) inconsistencies.push('owner_no_spotify')
  }
  if (!isSpotifyArtistId(raw.spotify_id)) inconsistencies.push('invalid_spotify_id')
  if (!raw.spotify_url || !isSpotifyAlbumUrl(raw.spotify_url)) inconsistencies.push('missing_spotify_url')
  if (!raw.image_url || !isTrustedArtworkUrl(raw.image_url)) inconsistencies.push('missing_artwork')
  if (raw.total_tracks === null || raw.total_tracks <= 0) inconsistencies.push('missing_track_count')
  if (!raw.release_type) inconsistencies.push('missing_release_type')

  const creditSpotifyIds = credits.map((c) => c.spotify_id).filter((id): id is string => Boolean(id))
  if (credits.some((c) => c.spotify_id && !c.artist_id)) {
    inconsistencies.push('unlinked_credits')
  }
  if (owner?.spotify_id && creditSpotifyIds.length > 0 && !creditSpotifyIds.includes(owner.spotify_id)) {
    inconsistencies.push('owner_not_in_credits')
  }

  return {
    id: raw.id,
    name: raw.name,
    release_type: raw.release_type,
    release_date: raw.release_date,
    total_tracks: raw.total_tracks,
    image_url: raw.image_url,
    spotify_id: raw.spotify_id,
    spotify_url: raw.spotify_url,
    created_at: raw.created_at,
    apple_music_id: raw.apple_music_id,
    apple_music_url: raw.apple_music_url,
    apple_music_kind: raw.apple_music_kind,
    artist_id: owner?.id ?? raw.artist_id,
    artist_name: owner?.artist_name ?? null,
    artist_slug: owner?.slug ?? null,
    artist_spotify_id: owner?.spotify_id ?? null,
    artist_is_active: owner?.is_active ?? null,
    artist_last_checked: owner?.last_checked ?? null,
    credits,
    inconsistencies,
  }
}

export function matchesReleaseCatalogQuery(row: ReleaseCatalogRow, query: string): boolean {
  const trimmed = query.trim()
  if (!trimmed) return true
  if (row.spotify_id.toLowerCase().includes(trimmed.toLowerCase())) return true
  const needle = normalizeSearchText(trimmed)
  if (!needle) return true
  if (normalizeSearchText(row.name).includes(needle)) return true
  if (row.artist_name && normalizeSearchText(row.artist_name).includes(needle)) return true
  return row.credits.some((c) => normalizeSearchText(c.name).includes(needle))
}

export function releaseMatchesArtist(row: ReleaseCatalogRow, artistId: string, artistSpotifyId: string | null): boolean {
  if (row.artist_id === artistId) return true
  if (artistSpotifyId && row.credits.some((c) => c.spotify_id === artistSpotifyId)) return true
  return false
}

export function sortReleaseCatalogRows(rows: readonly ReleaseCatalogRow[], sort: ReleaseCatalogSort): ReleaseCatalogRow[] {
  const primaryArtist = (r: ReleaseCatalogRow) => (r.credits[0]?.name ?? r.artist_name ?? '').toLowerCase()
  return [...rows].sort((a, b) => {
    switch (sort) {
      case 'oldest':
        return a.release_date.localeCompare(b.release_date) || a.id.localeCompare(b.id)
      case 'title':
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || b.release_date.localeCompare(a.release_date) || a.id.localeCompare(b.id)
      case 'artist':
        return primaryArtist(a).localeCompare(primaryArtist(b)) || b.release_date.localeCompare(a.release_date) || a.id.localeCompare(b.id)
      case 'added':
        return (b.created_at ?? '').localeCompare(a.created_at ?? '') || b.release_date.localeCompare(a.release_date) || a.id.localeCompare(b.id)
      case 'newest':
      default:
        return b.release_date.localeCompare(a.release_date) || a.id.localeCompare(b.id)
    }
  })
}
