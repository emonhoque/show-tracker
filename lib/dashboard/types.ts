import type { MyTicket } from '@/lib/tickets'
import type { CompanionWindow, LaunchWindow, LifecycleStatus } from '@/lib/show-lifecycle'
import type { Release, SeriesRef, ShowArtist } from '@/lib/types'
import type { SecretArtwork } from '@/lib/achievements/image'

/**
 * View models for the Home dashboard. Presentation components consume only these
 * shapes; lib/dashboard/queries.ts produces them from session-scoped reads.
 */

/** The member's own answer. Only Going and Maybe make a show one of their plans. */
export type DashboardRsvp = 'going' | 'maybe' | 'not_going'

/** A stored show as Home reads it. */
export interface DashboardShow {
  id: string
  /** Readable address (MAINT-15). */
  slug: string | null
  title: string
  /** The authoritative start instant (`shows.date_time`, as stored). The only key used to order shows. */
  startsAt: string
  /** The venue's own zone when an administrator set one (FT-0321); null means the show zone. */
  zone: string | null
  /** 24-hour `HH:MM` as entered for the show, or null when missing or unreadable. Presentation only, never ordering. */
  time: string | null
  venue: string
  /** The place as it is written everywhere (lib/place-label.ts). */
  city: string
  /** Null for a community show the member has not answered. */
  status: DashboardRsvp | null
  artworkUrl: string | null
  /** Only a valid destination is rendered as a Tickets action. */
  ticketUrl: string | null
  /** The show's official ticketing provider key (Phase 4A); the member's own ticket record decides the action. */
  ticketProvider: string | null
  myTicket: MyTicket
  /** The group the show belongs to; the dates of a Festival are one plan. */
  series: SeriesRef | null
  artists: ShowArtist[]
}

/** One date of a plan, as the page needs it. */
export interface PlanDay extends Omit<DashboardShow, 'series' | 'artists'> {
  /** When Concert Day opens and closes for this date (lib/show-lifecycle.ts). */
  window: CompanionWindow
  launch: LaunchWindow
  /** The published times, when there are a few (doors and sets). Never a guess. */
  timetable?: Array<{ label: string; startsAt: string }>
}

/** A show, or the member's dates of one festival edition. */
export interface Plan {
  id: string
  /** Its companion is Festival Mode rather than Concert Day. */
  festival: boolean
  title: string
  href: string
  companionHref: string
  artworkUrl: string | null
  /** "with Lowtide Kids". */
  acts: string | null
  /** In time order, at least one; more than one only for a festival. */
  days: PlanDay[]
}

/** A plan beyond the ones sent in full: only its month is shown. */
export interface LaterPlan { startsAt: string; zone: string | null }

/** An artist on one of the member's plans, with the first date they play. */
export interface PlannedArtist { artistId: string; href: string; startsAt: string; zone: string | null }

/** One of the member's shows that was postponed, or cancelled before its day: told beside the plans, never one of them (FT-0293). */
export interface PendingShow {
  id: string
  href: string
  title: string
  startsAt: string
  zone: string | null
  status: LifecycleStatus
}

export interface DashboardPlans {
  /** The lead first, then the next ones; enough for the page to move on by itself when a show ends. */
  plans: Plan[]
  later: LaterPlan[]
  artists: PlannedArtist[]
  /** Soonest original date first. */
  pending: PendingShow[]
}

/** Who else is going, by show id. */
export type GoingByShow = Record<string, Array<{ id: string; name: string; avatarUrl: string | null }>>

/** A release on Home, with the member's show that its artist plays, when there is one. */
export type HomeRelease = Release & { show?: { href: string; label: string } }

export interface ShowStats {
  /** Past shows the member RSVP'd Going to. Not independently confirmed attendance (Phase 4). */
  pastShows: number
  /** Distinct artist names (case-insensitive) across those shows, as the badge rules count them. */
  uniqueArtists: number
  /** Performances seen (V2.1 Task 6): a back-to-back set is one, an artist's second set at a show is another. Shows stay shows. */
  sets: number
  b2bSets: number
  specialtySets: number
  repeatSets: number
  /** Calendar days with an attended show of a Festival group. */
  festivalDays: number
}

export interface AttendanceStats {
  /** The current calendar year in the show time zone. */
  year: number
  thisYear: ShowStats
  allTime: ShowStats
}

export interface EarnedBadgeRow {
  badge_key: string
  scope_year: number | null
  unlocked_at: string
  metadata?: Record<string, unknown> | null
}

export interface DashboardBadge {
  /** `key|year`, unique per member. */
  key: string
  name: string
  /** "250 shows", or the description. */
  accomplishment: string
  /** The full `unlocked_at` timestamp, as stored: when the award was recorded. */
  unlockedAt: string
  /** Calendar date recorded in the show time zone, `YYYY-MM-DD`. Presentation only. */
  earnedAt: string
  /** Eastern date of the accomplishment, recorded with new awards only. */
  achievedOn: string | null
  /** Medal artwork key (a superseded version uses its successor's medal). */
  artworkKey: string
  /** An earned secret's artwork (through the image proxy). */
  secretArtwork?: SecretArtwork
  /** An earned secret achievement (MAINT-07.2): secret medal. */
  secret?: boolean
  /** Recorded after the notification watermark and not yet celebrated. */
  isNew?: boolean
}

export interface BadgeCounts {
  thisYear: number
  allTime: number
}

/** A section's data, or the fact that it could not be loaded. A failure is never an empty result. */
export type Loaded<T> = { ok: true; value: T } | { ok: false }
