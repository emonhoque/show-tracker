import type { Release } from '@/lib/types'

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

export function normalizeReleaseSearch(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
}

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
    if (!response.ok) throw new Error('Failed to fetch releases')

    const result: { releases: Release[]; pagination: { hasNext: boolean } } = await response.json()
    for (const release of result.releases) catalog.set(release.id, release)
    hasNext = result.pagination.hasNext
  }

  return { releases: [...catalog.values()], unavailable: false }
}
