import { showWindow, type CompanionWindow, type LaunchWindow } from '@/lib/companion/lifecycle'

/** One companion the navigation may offer (FT-0172, FT-0174): a show, or a festival group with all its days. */
export interface CompanionNavEvent extends CompanionWindow {
  kind: 'show' | 'festival'
  id: string
  title: string
  href: string
  /**
   * When opening the installed app goes straight here (FT-0331): one window for a show, one for each Going day of a festival.
   * Absent from a copy saved before V2.1.3, which then simply never launches.
   */
  launch?: LaunchWindow[]
}

export const showCompanionPath = (show: { id: string; slug?: string | null }) => `/shows/${show.slug || show.id}/day`
export const festivalCompanionPath = (group: { id: string; slug?: string | null }) => `/series/${group.slug || group.id}/festival`

/** The browser event that makes the navigation ask for the member's companions again. */
export const COMPANION_REFRESH = 'companion:refresh'

/**
 * Tells the navigation that the member's companions may have changed (an RSVP was saved). The window's own Event type is
 * used, and nothing it does can fail the save that called it: the navigation also refreshes on focus and on a timer.
 */
export function announceCompanionChange() {
  if (typeof window === 'undefined') return
  try {
    window.dispatchEvent(new window.Event(COMPANION_REFRESH))
  } catch {
    // The entry catches up at the next refresh.
  }
}

/**
 * Whether a show or festival page offers its companion link: until a day after the start, so the link is there before,
 * during and the morning after (to confirm attendance), and gone from old shows.
 */
export function offersCompanionLink(start: string, now: Date = new Date()): boolean {
  return Date.parse(start) + 24 * 3_600_000 > now.getTime()
}

/** Whether the show's day has opened yet (its companion window, lib/companion/lifecycle.ts): the page says so beside the link. */
export function hasCompanionOpened(start: string, now: Date = new Date()): boolean {
  return Date.parse(showWindow(start).opensAt) <= now.getTime()
}
