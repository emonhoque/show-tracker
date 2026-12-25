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
  /**
   * MIG-083: the newest call by the scheduler, whatever it answered (it is stamped while the switch is off too). Absent
   * (undefined) when the database predates MIG-083: then nothing is known about the scheduler, which is never read as "none".
   */
  scheduler_called_at?: string | null
  /** MIG-083: the newest run the scheduler started (the runs list may hold only administrator batches). */
  last_scheduled_run?: MatchingRun | null
}

/** The scheduler calls every 5 minutes; three missed calls means it is not calling (as for the notification job). */
export const MATCHING_SCHEDULER_FRESH_MINUTES = 15

/**
 * Whether anything is calling the worker, from the MIG-083 heartbeat:
 * unrecorded  the database does not record scheduler calls (before MIG-083)
 * never       no scheduled call has ever been recorded: no scheduler is configured, or every call fails before the database
 * silent      calls were recorded, but none in the last 15 minutes
 * calling     a scheduled call was recorded in the last 15 minutes
 */
export type MatchingScheduler = 'unrecorded' | 'never' | 'silent' | 'calling'

export function matchingScheduler(status: Pick<MatchingStatus, 'scheduler_called_at'>, now: string): MatchingScheduler {
  if (status.scheduler_called_at === undefined) return 'unrecorded'
  if (!status.scheduler_called_at) return 'never'
  const age = Date.parse(now) - Date.parse(status.scheduler_called_at)
  return Number.isFinite(age) && age <= MATCHING_SCHEDULER_FRESH_MINUTES * 60_000 ? 'calling' : 'silent'
}

/** One thing administrators should know about automatic matching: a warning when the switch and the scheduler disagree. */
export interface MatchingNotice { text: string; tone: 'warning' | 'info' }

/**
 * Why new releases are not being matched automatically, in words for administrators; empty when nothing is wrong (or
 * nothing is known). Automatic matching needs both a scheduler calling in and the switch on; either alone does nothing.
 * A contradiction (on without a scheduler, or a scheduler calling while off) is a warning; off with nothing calling is the
 * resting state of a deployment that has not activated matching (and of the demo), so it is information.
 */
export function matchingAttention(status: MatchingStatus, now: string): MatchingNotice[] {
  const scheduler = matchingScheduler(status, now)
  if (scheduler === 'unrecorded') return []
  if (status.enabled) {
    if (scheduler === 'never') return [{ tone: 'warning', text: 'Automatic Apple Music matching is on, but no scheduler has ever called it, so new releases are not searched. Only "Run a batch now" links releases until the schedule is created.' }]
    if (scheduler === 'silent') return [{ tone: 'warning', text: `Automatic Apple Music matching is on, but the scheduler has not called in the last ${MATCHING_SCHEDULER_FRESH_MINUTES} minutes, so new releases are not being searched.` }]
    return []
  }
  if (scheduler === 'calling') return [{ tone: 'warning', text: 'The scheduler is calling, but automatic Apple Music matching is off, so new releases are not searched. Turn it on to link them automatically.' }]
  return [{ tone: 'info', text: 'Automatic Apple Music matching is off and no scheduler is calling: new releases get an Apple Music link only when an administrator runs a batch or links them by hand.' }]
}

/** "Last called 3 minutes ago" style words for the scheduler line. */
export function schedulerLine(status: MatchingStatus, now: string, ago: (iso: string) => string): string {
  switch (matchingScheduler(status, now)) {
    case 'unrecorded': return 'Not recorded by this database'
    case 'never': return 'Not calling, no call ever recorded'
    case 'silent': return `Not calling, last call ${ago(status.scheduler_called_at as string)}`
    case 'calling': return `Calling, last call ${ago(status.scheduler_called_at as string)}`
  }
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

/** What a run did, in a sentence: a recorded run or the answer of a batch started by hand. */
export function runSentence(run: Record<string, unknown> | MatchingRun): string {
  const n = (key: string) => (typeof (run as Record<string, unknown>)[key] === 'number' ? (run as Record<string, number>)[key] : 0)
  const searched = n('linked') + n('unmatched') + n('ambiguous') + n('failed')
  if (searched === 0) return 'Nothing was searched.'
  return `${searched} searched: ${[`${n('linked')} linked`, `${n('unmatched') + n('ambiguous')} without a match`, ...(n('failed') ? [`${n('failed')} failed`] : [])].join(', ')}.`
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
