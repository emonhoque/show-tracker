// MAINT-21 (21E, 21F): the shapes and words of Release Management, shared by its routes and its client components.
// Client-safe; no requests.

export const RELEASE_STATUS_FILTERS = ['all', 'linked', 'automatic', 'manual', 'unmatched', 'failed', 'not_searched', 'disabled'] as const
export type ReleaseStatusFilter = (typeof RELEASE_STATUS_FILTERS)[number]
export const RELEASE_SORTS = ['newest', 'oldest', 'title', 'artist', 'searched'] as const
export type ReleaseSort = (typeof RELEASE_SORTS)[number]

/** The derived state of one release (MIG-051 private.release_apple_music_status). */
export type ReleaseAppleStatus = 'automatic' | 'manual' | 'disabled' | 'failed' | 'unmatched' | 'not_searched'

export interface ReleaseDirectoryRow {
  id: string
  name: string
  release_type: string | null
  release_date: string
  total_tracks: number | null
  image_url: string | null
  spotify_url: string | null
  created_at: string
  apple_music_id: string | null
  apple_music_url: string | null
  apple_music_kind: 'album' | 'song' | null
  link_method: 'automatic' | 'manual' | null
  search_disabled: boolean
  searched_at: string | null
  search_outcome: 'matched' | 'unmatched' | 'ambiguous' | 'failed' | null
  next_search_at: string | null
  artist_id: string | null
  artist_name: string | null
  artist_slug: string | null
  credits: string
  status: ReleaseAppleStatus
}

export interface ReleaseCounts {
  all: number
  linked: number
  automatic: number
  manual: number
  unmatched: number
  failed: number
  not_searched: number
  disabled: number
  due: number
}

export interface ReleaseDirectory {
  releases: ReleaseDirectoryRow[]
  total: number
  offset: number
  limit: number
  counts: ReleaseCounts
}

export interface MatchingRun {
  id: number
  trigger: 'scheduled' | 'administrator'
  started_at: string
  finished_at: string | null
  claimed: number
  linked: number
  unmatched: number
  ambiguous: number
  failed: number
  stale: number
  released: number
  requests: number
  stop_reason: 'done' | 'time' | 'budget' | 'rate_limited' | 'error' | null
}

export interface MatchingStatus {
  enabled: boolean
  changed_at: string | null
  changed_by: string | null
  running: boolean
  counts: ReleaseCounts
  runs: MatchingRun[]
  budget: { total: number; background: number; paused: boolean | null }
}

export interface ReleaseCandidateView {
  kind: 'album' | 'song'
  id: string
  name: string
  artistName: string
  releaseDate: string | null
  trackCount: number | null
  explicitness: 'explicit' | 'cleaned' | 'notExplicit' | null
  url: string
  type_label: string
  collection: { id: string; name: string } | null
  score: number
  rejected: string | null
  notes: string[]
  recommended: boolean
}

export const STATUS_LABEL: Record<ReleaseAppleStatus, string> = {
  automatic: 'Linked automatically',
  manual: 'Linked manually',
  disabled: "Don't search",
  failed: 'Search failed',
  unmatched: 'No match yet',
  not_searched: 'Not searched yet',
}

export const FILTER_LABEL: Record<ReleaseStatusFilter, string> = {
  all: 'All',
  linked: 'Linked',
  automatic: 'Automatic',
  manual: 'Manual',
  unmatched: 'No match yet',
  failed: 'Failed',
  not_searched: 'Not searched',
  disabled: "Don't search",
}

export const SORT_LABEL: Record<ReleaseSort, string> = {
  newest: 'Newest release',
  oldest: 'Oldest release',
  title: 'Title',
  artist: 'Artist',
  searched: 'Last searched',
}

export const STOP_LABEL: Record<NonNullable<MatchingRun['stop_reason']>, string> = {
  done: 'Finished',
  time: 'Stopped for time',
  budget: 'Paused for the request budget',
  rate_limited: 'Apple Music asked us to slow down',
  error: 'Stopped by an error',
}

/**
 * The pace of the scheduled worker (docs/v2/MAINT-21-APPLE-MUSIC-RELEASE-LINKING.md §6): one run every 5 minutes, at
 * most 8 releases and the background share of 8 Apple requests a minute; about 1.3 requests per release on average.
 */
export const MATCHING_PACE = { runsPerHour: 12, releasesPerRun: 6 } as const

/** A plain estimate of how long the scheduler needs for the releases due now, or null when nothing is due. */
export function estimateBackfill(due: number): string | null {
  if (!Number.isFinite(due) || due <= 0) return null
  const hours = due / (MATCHING_PACE.runsPerHour * MATCHING_PACE.releasesPerRun)
  if (hours < 1) return 'under an hour'
  if (hours < 36) return `about ${Math.ceil(hours)} hour${Math.ceil(hours) === 1 ? '' : 's'}`
  return `about ${Math.ceil(hours / 24)} days`
}

/** "Single", "Album", "EP", "Compilation" for a Spotify release type. */
export function releaseTypeLabel(type: string | null): string {
  switch (type) {
    case 'album': return 'Album'
    case 'ep': return 'EP'
    case 'compilation': return 'Compilation'
    default: return 'Single'
  }
}
