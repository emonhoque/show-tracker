/**
 * Recap story types (Phase 8). Slides are built from the member's own Recap data (lib/recap-stats.ts) and their own
 * badges; nothing financial is ever placed on a slide or in the shareable summary.
 */

/** Five background tones over the active colour theme; consecutive slides step through them. */
export type StoryTone = 1 | 2 | 3 | 4 | 5

/** Icon names a slide may carry (lucide icons, mapped in StorySlideView). */
export type StoryIcon = 'sparkles' | 'ticket' | 'calendar' | 'flame' | 'map-pin' | 'mic' | 'award' | 'trophy'

interface BaseSlide {
  id: string
  tone: StoryTone
  title: string
  /** A plain-language description of the whole slide, announced to screen readers. */
  srText: string
  durationMs?: number
}

export interface TextSlide extends BaseSlide {
  kind: 'intro' | 'stat' | 'outro'
  headline?: string
  subtext?: string
  icon?: StoryIcon
  /** Optional artwork (an artist or venue image) shown above the headline. */
  imageUrl?: string | null
}

export interface ChartSlide extends BaseSlide {
  kind: 'chart'
  subtext?: string
  data: Array<{ label: string; name: string; value: number }>
}

export interface ListSlide extends BaseSlide {
  kind: 'list'
  subtext?: string
  icon?: StoryIcon
  /** Each item shows its artwork, else its icon, else its rank. */
  items: Array<{ key: string; label: string; detail?: string; value: string; badge?: string; imageUrl?: string | null; icon?: StoryIcon }>
}

export interface ComparisonSlide extends BaseSlide {
  kind: 'comparison'
  subtext: string
  entries: Array<{ key: string; name: string; shows: number; rank: number; isCurrentUser: boolean }>
}

export type StorySlide = TextSlide | ChartSlide | ListSlide | ComparisonSlide

/** Everything the story shows, taken from the member's own Recap and badges. */
export interface StoryRecap {
  year: number
  userName: string
  totalShows: number
  avgPerMonth: number
  monthlyCounts: number[]
  busiestMonth: { month: string; count: number } | null
  topVenue: { name: string; city: string | null; count: number; imageUrl: string | null } | null
  topVenues: Array<{ key: string; name: string; city: string | null; count: number }>
  topArtists: Array<{ key: string; name: string; count: number; imageUrl: string | null }>
  uniqueArtists: number
  unresolvedArtistNames: number
  rank: { position: number; total: number } | null
  leaderboard: Array<{ key: string; displayName: string; totalShows: number; rank: number; isCurrentUser: boolean }>
  badges: Array<{ key: string; name: string; description: string }>
}

export type RecapStoryPlayerProps = {
  recap: StoryRecap
  onClose: () => void
  initialSlideIndex?: number
}

/** Default slide duration in milliseconds. */
export const DEFAULT_SLIDE_DURATION = 6000
