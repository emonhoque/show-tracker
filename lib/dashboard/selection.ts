import type { DashboardBadge, DashboardShow } from './types'

export const COMING_UP_LIMIT = 4
export const RECENT_BADGE_LIMIT = 3

function byStart(a: DashboardShow, b: DashboardShow) {
  return a.date.localeCompare(b.date) || (a.time ?? '99:99').localeCompare(b.time ?? '99:99')
}

/**
 * Splits the member's Going and Maybe shows into the featured show and the
 * Coming up list. The featured show is the earliest upcoming Going show, else
 * the earliest upcoming Maybe, else none. Coming up lists the other upcoming
 * shows chronologically, so an earlier Maybe still appears there.
 * A show on `today` is upcoming (countdown is in calendar days).
 */
export function selectUpcomingShows(shows: readonly DashboardShow[], today: string) {
  const upcoming = shows.filter((show) => show.date >= today).sort(byStart)
  const featured =
    upcoming.find((show) => show.status === 'going') ??
    upcoming.find((show) => show.status === 'maybe') ??
    null
  const comingUp = upcoming.filter((show) => show !== featured).slice(0, COMING_UP_LIMIT)
  return { featured, comingUp }
}

/** The most recently earned badges, newest first. Anything without an earned date is dropped. */
export function selectRecentBadges(badges: readonly DashboardBadge[]) {
  return badges
    .filter((badge) => Boolean(badge.earnedAt))
    .sort((a, b) => b.earnedAt.localeCompare(a.earnedAt))
    .slice(0, RECENT_BADGE_LIMIT)
}
