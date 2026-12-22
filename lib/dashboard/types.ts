import type { MyTicket } from '@/lib/tickets'
import type { SecretArtwork } from '@/lib/achievements/image'

/**
 * View models for the Home dashboard. Presentation components consume only these
 * shapes; lib/dashboard/queries.ts produces them from session-scoped reads.
 */

/** The only RSVP intents that make a show part of the member's plans. */
export type DashboardRsvp = 'going' | 'maybe'

export interface DashboardShow {
  id: string
  /** Readable address (MAINT-15). */
  slug?: string | null
  title: string
  /** The authoritative start instant (`shows.date_time`, as stored). The only key used to order shows. */
  startsAt: string
  /** Calendar date of the show in the app's show time zone (Boston), `YYYY-MM-DD`. Presentation only. */
  date: string
  /** 24-hour `HH:MM` as entered for the show, or null when missing or unreadable. Presentation only, never ordering. */
  time: string | null
  venue: string
  /** The place as it is written everywhere (lib/place-label.ts). */
  city: string
  status: DashboardRsvp
  artworkUrl: string | null
  /** Only a valid destination is rendered as a Tickets action. */
  ticketUrl: string | null
  /** The show's official ticketing provider key (Phase 4A); the member's own ticket record decides the action. */
  ticketProvider?: string | null
  myTicket?: MyTicket
}

export interface DashboardPlans {
  featured: DashboardShow | null
  comingUp: DashboardShow[]
}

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
  /** Attended shows that belong to a Festival group; each date counts once. */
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
