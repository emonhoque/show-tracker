import type { Release, ReleaseCredit } from '@/lib/types'
import { isSpotifyArtistId } from '@/lib/entities'
import { normalizeSearchText } from '@/lib/search'

type StoredCredit = { id?: unknown; name?: unknown }

/** The stored credits (MAINT-15 part D), in Spotify's order, with a name; tolerates the older string and object shapes. */
export function storedCredits(value: unknown): Array<{ name: string; spotifyId: string | null }> {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return [] }
  }
  if (Array.isArray(value)) {
    return (value as StoredCredit[]).flatMap((credit) => credit && typeof credit.name === 'string' && credit.name.trim()
      ? [{ name: credit.name.trim(), spotifyId: isSpotifyArtistId(credit.id) ? credit.id : null }]
      : [])
  }
  if (value && typeof value === 'object' && 'artist_name' in value && typeof value.artist_name === 'string' && value.artist_name.trim()) {
    return [{ name: value.artist_name.trim(), spotifyId: null }]
  }
  return []
}

/**
 * Where each credited name leads, always inside the application (DEC-272). A credit's Spotify ID is matched exactly
 * against the artist records given: a match opens that artist's profile; otherwise a well-formed Spotify ID opens the
 * Spotify artist view; otherwise the name is plain text. Names are never matched, and nothing is created or tracked
 * from a credit.
 */
export function releaseCredits(release: Pick<Release, 'artists'>, records: ReadonlyMap<string, { id: string; slug: string | null }>): ReleaseCredit[] {
  return storedCredits(release.artists).map(({ name, spotifyId }) => {
    const record = spotifyId ? records.get(spotifyId) : undefined
    return { name, artistId: record?.id ?? null, slug: record?.slug ?? null, spotifyId }
  })
}

export function getReleaseArtistNames(value: unknown): string[] {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      return []
    }
  }

  if (Array.isArray(value)) {
    return value.flatMap(artist =>
      artist && typeof artist.name === 'string' && artist.name.trim() ? [artist.name] : []
    )
  }

  if (value && typeof value === 'object' && 'artist_name' in value &&
      typeof value.artist_name === 'string' && value.artist_name.trim()) {
    return [value.artist_name]
  }

  return []
}

export const normalizeReleaseSearch = normalizeSearchText

/** Artist pages show releases from this many weeks back (the Music page window, P6-11). */
export const ARTIST_RELEASE_WEEKS = 13

export async function readReleaseCatalog(
  { days, weeks }: { days: number; weeks: number },
  signal: AbortSignal
) {
  const params = new URLSearchParams({ limit: '100' })
  if (weeks > 0) params.set('weeks', String(weeks))
  else params.set('days', String(days))

  const catalog = new Map<string, Release>()
  let hasNext = true
  for (let page = 1; hasNext; page++) {
    params.set('page', String(page))
    const response = await fetch(`/api/releases?${params}`, { signal })
    if (response.status === 503) return { releases: [], unavailable: true }
    if (!response.ok) throw new Error('Could not load releases')

    const result: { releases: Release[]; pagination: { hasNext: boolean } } = await response.json()
    for (const release of result.releases) catalog.set(release.id, release)
    hasNext = result.pagination.hasNext
  }

  return { releases: [...catalog.values()], unavailable: false }
}
