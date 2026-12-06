import type { BadgeCategory } from '@/lib/badge-definitions'
import type { MyTicket } from '@/lib/tickets'

/**
 * View models for the Home dashboard. Presentation components consume only these
 * shapes; lib/dashboard/queries.ts produces them from session-scoped reads.
 */

/** The only RSVP intents that make a show part of the member's plans. */
export type DashboardRsvp = 'going' | 'maybe'

export interface DashboardShow {
  id: string
  title: string
  /** The authoritative start instant (`shows.date_time`, as stored). The only key used to order shows. */
  startsAt: string
  /** Calendar date of the show in the app's show time zone (Boston), `YYYY-MM-DD`. Presentation only. */
  date: string
  /** 24-hour `HH:MM` as entered for the show, or null when missing or unreadable. Presentation only, never ordering. */
  time: string | null
  venue: string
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
}

export interface DashboardBadge {
  key: string
  name: string
  category: BadgeCategory
  /** The full `unlocked_at` timestamp, as stored. Orders badges; `key` breaks ties. */
  unlockedAt: string
  /** Calendar date unlocked in the show time zone, `YYYY-MM-DD`. Presentation only. */
  earnedAt: string
  imageUrl: string | null
  /** An unlocked secret badge (MAINT-07.2): artwork through the image proxy, secret medal style. */
  secret?: boolean
}

export interface BadgeCounts {
  thisYear: number
  allTime: number
}

/** A section's data, or the fact that it could not be loaded. A failure is never an empty result. */
export type Loaded<T> = { ok: true; value: T } | { ok: false }
