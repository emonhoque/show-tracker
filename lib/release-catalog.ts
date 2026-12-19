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

/** Pages of the catalogue asked for at once after the first one says how many there are. */
const CATALOG_CONCURRENCY = 4

export async function readReleaseCatalog(
  { days, weeks }: { days: number; weeks: number },
  signal: AbortSignal
) {
  // The route's largest page: every page rebuilds and counts the feed, so fewer, larger pages cost less (same releases).
  const params = new URLSearchParams({ limit: '500' })
  if (weeks > 0) params.set('weeks', String(weeks))
  else params.set('days', String(days))

  /** One page, or null when releases are unavailable. */
  const readPage = async (page: number) => {
    const response = await fetch(`/api/releases?${params}&page=${page}`, { signal })
    if (response.status === 503) return null
    if (!response.ok) throw new Error('Could not load releases')
    return await response.json() as { releases: Release[]; pagination: { hasNext: boolean; totalPages?: number } }
  }

  const unavailable = { releases: [] as Release[], unavailable: true }
  const first = await readPage(1)
  if (!first) return unavailable
  const pages = [first]

  // The first page states the count, so the rest are fetched together instead of one after another (FT-0298).
  const totalPages = first.pagination.totalPages ?? 1
  for (let next = 2; next <= totalPages; next += CATALOG_CONCURRENCY) {
    const batch = Array.from({ length: Math.min(CATALOG_CONCURRENCY, totalPages - next + 1) }, (_, index) => readPage(next + index))
    for (const result of await Promise.all(batch)) {
      if (!result) return unavailable
      pages.push(result)
    }
  }
  // Releases stored while the pages were being read can add a page: follow it.
  while (pages[pages.length - 1].pagination.hasNext) {
    const result = await readPage(pages.length + 1)
    if (!result) return unavailable
    pages.push(result)
  }

  const catalog = new Map<string, Release>()
  for (const page of pages) for (const release of page.releases) catalog.set(release.id, release)
  return { releases: [...catalog.values()], unavailable: false }
}
