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
  /** FT-0383 (Spotify: MIG-141): an administrator has said there is no profile there, so the artist is not listed as missing one. */
  spotify_absent?: boolean
  apple_music_absent?: boolean
  soundcloud_absent?: boolean
  image_url: string | null
  is_active: boolean | null
  created_at: string | null
  /** Lineup entries (shows) that use this artist; null when the count could not be read. */
  show_count: number | null
  /** Stored releases; null when the count could not be read. */
  release_count: number | null
}

export const DIRECTORY_FILTERS = ['no-streaming', 'nowhere', 'linked', 'unlinked', 'apple-linked', 'apple-unlinked', 'soundcloud-linked', 'soundcloud-unlinked', 'tracking', 'not-tracking', 'no-artwork', 'conflicts', 'in-lineup', 'unused'] as const
export type DirectoryFilter = (typeof DIRECTORY_FILTERS)[number]

export const DIRECTORY_FILTER_LABELS: Record<DirectoryFilter, string> = {
  // FT-0358: none of the three platforms. The one streaming state worth looking for; the pairs below narrow by platform.
  'no-streaming': 'No streaming link',
  nowhere: 'Marked as not on streaming',
  linked: 'Linked to Spotify',
  unlinked: 'Not linked to Spotify',
  'apple-linked': 'Linked to Apple Music',
  'apple-unlinked': 'Not linked to Apple Music',
  'soundcloud-linked': 'Linked to SoundCloud',
  'soundcloud-unlinked': 'Not linked to SoundCloud',
  tracking: 'Tracking on',
  'not-tracking': 'Tracking off',
  'no-artwork': 'No artwork',
  conflicts: 'Possible duplicates',
  // FT-0239: the queues Data Management links to.
  'in-lineup': 'In a lineup',
  unused: 'Unused',
}

// One platform at a time: each platform has its own tab in Artist Management, which opens on the artists still without it. The two
// states are the platform filters above, so a tab, a deep link and Data Management's counts all mean the same artists.
export const PLATFORM_FILTERS = {
  spotify: { linked: 'linked', missing: 'unlinked' },
  apple: { linked: 'apple-linked', missing: 'apple-unlinked' },
  soundcloud: { linked: 'soundcloud-linked', missing: 'soundcloud-unlinked' },
} as const satisfies Record<string, Record<'linked' | 'missing', DirectoryFilter>>
export type DirectoryPlatform = keyof typeof PLATFORM_FILTERS
export type PlatformState = 'missing' | 'linked' | 'everyone'
export const DIRECTORY_VIEWS = ['all', 'spotify', 'apple', 'soundcloud'] as const
export type DirectoryView = (typeof DIRECTORY_VIEWS)[number]
/** The filters offered as switches: everything the platform tabs do not already choose. */
const CHOSEN_BY_TABS = new Set<DirectoryFilter>(Object.values(PLATFORM_FILTERS).flatMap((pair) => [pair.linked, pair.missing]))
export const GENERAL_FILTERS = DIRECTORY_FILTERS.filter((filter) => !CHOSEN_BY_TABS.has(filter))

/** What an address asks for: `view` (with `links`) opens a platform's tab; a platform filter from an older link opens the same place. */
export function directoryStart(params: URLSearchParams): { view: DirectoryView; links: PlatformState; filters: ReadonlySet<DirectoryFilter> } {
  const wanted = DIRECTORY_FILTERS.filter((filter) => params.getAll('filter').includes(filter))
  const filters = new Set(wanted.filter((filter) => !CHOSEN_BY_TABS.has(filter)))
  const view = DIRECTORY_VIEWS.find((candidate) => candidate === params.get('view'))
  if (view && view !== 'all') {
    const links = params.get('links')
    return { view, links: links === 'linked' || links === 'everyone' ? links : 'missing', filters }
  }
  for (const platform of ['spotify', 'apple', 'soundcloud'] as const) {
    for (const links of ['missing', 'linked'] as const) if (wanted.includes(PLATFORM_FILTERS[platform][links])) return { view: platform, links, filters }
  }
  return { view: 'all', links: 'missing', filters }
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

/** FT-0358: a profile on any one of Spotify, Apple Music or SoundCloud is enough; public.admin_data_overview uses the same rule. */
export const hasStreamingLink = (artist: Pick<DirectoryArtist, 'spotify_id' | 'apple_music_artist_id' | 'soundcloud_url'>): boolean =>
  Boolean(artist.spotify_id || artist.apple_music_artist_id || artist.soundcloud_url)

/**
 * An artist with no profile who was marked as not being on any of the three platforms (FT-0383): decided, not missing.
 * public.admin_data_overview (MIG-142) uses the same rule.
 */
export const isNowhere = (artist: Pick<DirectoryArtist, 'spotify_id' | 'apple_music_artist_id' | 'soundcloud_url' | 'spotify_absent' | 'apple_music_absent' | 'soundcloud_absent'>): boolean =>
  !hasStreamingLink(artist) && Boolean(artist.spotify_absent && artist.apple_music_absent && artist.soundcloud_absent)

const matchesFilter = (artist: DirectoryArtist, filter: DirectoryFilter, hints: Map<string, DirectoryArtist[]>) => {
  switch (filter) {
    case 'no-streaming': return !hasStreamingLink(artist) && !isNowhere(artist)
    case 'nowhere': return isNowhere(artist)
    case 'linked': return Boolean(artist.spotify_id)
    case 'unlinked': return !artist.spotify_id && !artist.spotify_absent
    case 'apple-linked': return Boolean(artist.apple_music_artist_id)
    case 'apple-unlinked': return !artist.apple_music_artist_id && !artist.apple_music_absent
    case 'soundcloud-linked': return Boolean(artist.soundcloud_url)
    case 'soundcloud-unlinked': return !artist.soundcloud_url && !artist.soundcloud_absent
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
