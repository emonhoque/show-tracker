import type { DashboardBadge, DashboardShow } from './types'

export const COMING_UP_LIMIT = 4
export const RECENT_BADGE_LIMIT = 3

const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * Chronological order is the stored start instant, then the show id so equal instants always sort the
 * same way. The Boston calendar date and the stored display time are presentation only: two shows can
 * show the same local time an hour apart (the daylight-saving fall-back), or a display time that
 * disagrees with the instant, and neither may reorder them.
 */
function byStart(a: DashboardShow, b: DashboardShow) {
  return Date.parse(a.startsAt) - Date.parse(b.startsAt) || compareText(a.id, b.id)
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

/**
 * The most recently unlocked badges, newest first. Ordered by the full unlock timestamp, then by the
 * badge's identity (`key`: badge key and scope year, unique per member) so equal timestamps resolve
 * the same way whatever order the rows arrive in. Anything without a valid timestamp is dropped.
 */
export function selectRecentBadges(badges: readonly DashboardBadge[]) {
  return badges
    .filter((badge) => Number.isFinite(Date.parse(badge.unlockedAt)))
    .sort((a, b) => Date.parse(b.unlockedAt) - Date.parse(a.unlockedAt) || compareText(a.key, b.key))
    .slice(0, RECENT_BADGE_LIMIT)
}
