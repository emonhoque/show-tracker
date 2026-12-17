// MAINT-18 (18D): the Artist Management directory model. Pure and client-safe; nothing here reads or writes data.
// The directory shows every artist identity with what an administrator needs to keep identities tidy. Counts that could
// not be read are null and shown as "not available", never as zero. Duplicate hints are read-only: nothing is merged.
import { looseKey } from '@/lib/loose-key'

export interface DirectoryArtist {
  id: string
  slug: string | null
  artist_name: string
  disambiguation: string | null
  spotify_id: string | null
  spotify_url: string | null
  /** MAINT-20: the optional Apple Music profile, independent of Spotify. */
  apple_music_artist_id: string | null
  apple_music_url: string | null
  /** FT-0124: the optional SoundCloud profile link. */
  soundcloud_url: string | null
  image_url: string | null
  is_active: boolean | null
  created_at: string | null
  /** Lineup entries (shows) that use this artist; null when the count could not be read. */
  show_count: number | null
  /** Stored releases; null when the count could not be read. */
  release_count: number | null
}

export const DIRECTORY_FILTERS = ['linked', 'unlinked', 'apple-linked', 'apple-unlinked', 'tracking', 'not-tracking', 'no-artwork', 'conflicts', 'in-lineup', 'unused'] as const
export type DirectoryFilter = (typeof DIRECTORY_FILTERS)[number]

export const DIRECTORY_FILTER_LABELS: Record<DirectoryFilter, string> = {
  linked: 'Linked to Spotify',
  unlinked: 'Not linked to Spotify',
  'apple-linked': 'Linked to Apple Music',
  'apple-unlinked': 'Not linked to Apple Music',
  tracking: 'Tracking on',
  'not-tracking': 'Tracking off',
  'no-artwork': 'No artwork',
  conflicts: 'Possible duplicates',
  // FT-0239: the queues Data Management links to.
  'in-lineup': 'In a lineup',
  unused: 'Unused',
}

export const DIRECTORY_SORTS = ['name', 'shows', 'releases', 'recent'] as const
export type DirectorySort = (typeof DIRECTORY_SORTS)[number]
export const DIRECTORY_SORT_LABELS: Record<DirectorySort, string> = {
  name: 'Name A–Z',
  shows: 'Most shows',
  releases: 'Most releases',
  recent: 'Recently added',
}

/** Artists that share a loose name, keyed by artist ID: the other artists with that name. Read-only hints. */
export function duplicateHints(artists: readonly DirectoryArtist[]): Map<string, DirectoryArtist[]> {
  const byName = new Map<string, DirectoryArtist[]>()
  for (const artist of artists) {
    const key = looseKey(artist.artist_name)
    if (!key) continue
    byName.set(key, [...(byName.get(key) ?? []), artist])
  }
  const hints = new Map<string, DirectoryArtist[]>()
  for (const group of byName.values()) {
    if (group.length < 2) continue
    for (const artist of group) hints.set(artist.id, group.filter((other) => other.id !== artist.id))
  }
  return hints
}

const compareName = (a: DirectoryArtist, b: DirectoryArtist) =>
  a.artist_name.localeCompare(b.artist_name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id)

/** Counts that could not be read sort last, never as zero. */
const byCount = (read: (artist: DirectoryArtist) => number | null) => (a: DirectoryArtist, b: DirectoryArtist) => {
  const x = read(a)
  const y = read(b)
  if (x === null && y === null) return compareName(a, b)
  if (x === null) return 1
  if (y === null) return -1
  return y - x || compareName(a, b)
}

export function sortArtists(artists: readonly DirectoryArtist[], sort: DirectorySort): DirectoryArtist[] {
  const copy = [...artists]
  if (sort === 'shows') return copy.sort(byCount((a) => a.show_count))
  if (sort === 'releases') return copy.sort(byCount((a) => a.release_count))
  if (sort === 'recent') return copy.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || compareName(a, b))
  return copy.sort(compareName)
}

const matchesFilter = (artist: DirectoryArtist, filter: DirectoryFilter, hints: Map<string, DirectoryArtist[]>) => {
  switch (filter) {
    case 'linked': return Boolean(artist.spotify_id)
    case 'unlinked': return !artist.spotify_id
    case 'apple-linked': return Boolean(artist.apple_music_artist_id)
    case 'apple-unlinked': return !artist.apple_music_artist_id
    case 'tracking': return artist.is_active === true
    case 'not-tracking': return artist.is_active !== true
    case 'no-artwork': return !artist.image_url
    case 'conflicts': return hints.has(artist.id)
    case 'in-lineup': return (artist.show_count ?? 0) > 0
    // The same rule as the Unused artists check: no lineup, no stored release, tracking off. An unread count is never "none".
    case 'unused': return artist.show_count === 0 && artist.release_count === 0 && artist.is_active !== true
  }
}

/** Filters are independent switches: choosing several narrows the list to artists that satisfy all of them. */
export function filterArtists(
  artists: readonly DirectoryArtist[],
  { search, filters }: { search: string; filters: ReadonlySet<DirectoryFilter> },
  hints: Map<string, DirectoryArtist[]>,
): DirectoryArtist[] {
  const needle = looseKey(search)
  return artists.filter((artist) => {
    if (needle && !looseKey(`${artist.artist_name} ${artist.disambiguation ?? ''}`).includes(needle)) return false
    for (const filter of filters) if (!matchesFilter(artist, filter, hints)) return false
    return true
  })
}

/** A short count phrase; null is "not available", never zero. */
export function countText(value: number | null, singular: string, plural = `${singular}s`): string {
  return value === null ? `${singular} count not available` : `${value} ${value === 1 ? singular : plural}`
}
