import type { SecretArtwork } from '@/lib/achievements/image'
import type { EqualMonthRun, Milestone, RecapPeriod, TopMonth, TopYear, YearCount } from '@/lib/recap-stats'

/**
 * Recap story types (Phase 8). Slides are built from the member's own Recap data (lib/recap-stats.ts) and their own
 * badges; nothing financial is ever placed on a slide or in the shareable summary. Each slide kind has its own
 * composition (StorySlideView), so the story does not read as one card with different text.
 */

/** Five positions of the light over the period's colours (storyColors.ts); consecutive slides step through them. */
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

/** Opening: the year (or "All time") in large type, the member's name and a one-line framing. */
export interface IntroSlide extends BaseSlide {
  kind: 'intro'
  year: number | string
  wordFigure?: boolean
  name: string
  headline: string
  subtext: string
}

/** One dominant figure. `art` adds an artwork ribbon (total); `months` a month-by-month dot row (average). */
export interface StatSlide extends BaseSlide {
  kind: 'stat'
  icon: StoryIcon
  headline: string
  unit?: string
  subtext?: string
  art?: string[]
  months?: Array<{ label: string; active: boolean; future: boolean; peak: boolean }>
}

export interface ChartSlide extends BaseSlide {
  kind: 'chart'
  subtext?: string
  byYear?: boolean
  data: Array<{ label: string; name: string; value: number; future?: boolean }>
}

/** A single artist or venue in the spotlight: large artwork (or an icon), the name and its count. */
export interface SpotlightSlide extends BaseSlide {
  kind: 'spotlight'
  icon: StoryIcon
  name: string
  detail?: string
  value: string
  chip?: string
  imageUrl?: string | null
  round: boolean
  frame?: 'flyer'
}

export interface ListSlide extends BaseSlide {
  kind: 'list'
  subtext?: string
  icon?: StoryIcon
  /** Each item shows its artwork, else its icon. The member's own lists carry counts and no rank. */
  items: Array<{ key: string; label: string; detail?: string; value: string; badge?: string; imageUrl?: string | null; icon?: StoryIcon }>
}

export interface StoryBadge {
  key: string
  name: string
  description: string
  secret: boolean
  artworkKey: string
  secretArtwork?: SecretArtwork
}

/** The year's badges as a wall of medals. */
export interface BadgesSlide extends BaseSlide {
  kind: 'badges'
  subtext: string
  items: StoryBadge[]
}

export interface ComparisonSlide extends BaseSlide {
  kind: 'comparison'
  headline: string
  subtext: string
  entries: Array<{ key: string; name: string; shows: number; rank: number; isCurrentUser: boolean }>
}

/** Closing summary card: the year's key figures together, with Copy summary below it. */
export interface OutroSlide extends BaseSlide {
  kind: 'outro'
  headline: string
  subtext: string
  facts: Array<{ label: string; value: string }>
}

export type StorySlide = IntroSlide | StatSlide | ChartSlide | SpotlightSlide | ListSlide | BadgesSlide | ComparisonSlide | OutroSlide
/** Kept for existing imports: the text-led slides. */
export type TextSlide = IntroSlide | StatSlide | OutroSlide

/** Everything the story shows, taken from the member's own Recap and badges. */
export interface StoryRecap {
  year: RecapPeriod
  currentYear?: number
  userName: string
  /** False for the current year so far. */
  complete: boolean
  monthsCovered: number
  totalShows: number
  avgPerMonth: number
  monthlyCounts: number[]
  /** `tiedMonths`: the other months on the same count, in calendar order (FC-048, QA-008). */
  busiestMonth: { month: string; count: number; tiedWith: number; tiedMonths: string[] } | null
  /** The same positive count in several consecutive finished months (FT-0194); absent or null when there is no such run. */
  equalMonthRun?: EqualMonthRun | null
  topVenue: { name: string; city: string | null; count: number; imageUrl: string | null; tiedWith: number } | null
  /** The first entries of the Recap's own order. `tied`: another entry of the full list has the same count. */
  topVenues: Array<{ key: string; name: string; city: string | null; count: number; tied: boolean; imageUrl: string | null }>
  topArtists: Array<{ key: string; name: string; count: number; tied: boolean; imageUrl: string | null }>
  /** Unified artist identities seen (canonical and unresolved). */
  uniqueArtists: number
  /** Sets seen (V2.1: a back-to-back set is one, a second set by an artist is its own). Absent or 0 when unknown. */
  sets?: number
  uniqueVenues: number
  rank: { position: number; total: number; tiedWith: number } | null
  leaderboard: Array<{ key: string; displayName: string; totalShows: number; rank: number; isCurrentUser: boolean }>
  badges: StoryBadge[]
  /** Lifetime fields (present when `year === 'all'`). */
  firstShow?: { title: string; venue: string; dateTime: string; zone?: string; poster: string | null } | null
  milestones?: Milestone[]
  years?: YearCount[]
  activeYears?: number
  busiestYear?: TopYear | null
  lifetimeBusiestMonth?: TopMonth | null
  collection?: { awards: number; achievements: number; items: StoryBadge[] }
}

export type RecapStoryPlayerProps = {
  recap: StoryRecap
  onClose: () => void
  initialSlideIndex?: number
}

/** Default slide duration in milliseconds. */
export const DEFAULT_SLIDE_DURATION = 6000
