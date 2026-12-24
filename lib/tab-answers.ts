import { yearHistoryUrl } from '@/lib/costs'
import { profileOverviewUrl } from '@/lib/profile-overview'
import { catalogPageUrl } from '@/lib/release-catalog'
import { showYear } from '@/lib/show-calendar'
import { UPCOMING_LIST_URL, pastListUrl } from '@/lib/show-list-filters'

/*
 * What the pages behind the tabs open on, in one place: the page that brings it (their page.tsx), the route that answers for a page whose
 * frame the browser already has (app/api/page-answers) and the browser that asks it (lib/tabs-ahead.ts) name the same addresses.
 */

/** Home is not one of them: it is drawn by the server with its data (app/page.tsx). */
export const TAB_PAGES = ['/shows', '/music', '/profile'] as const
export type TabPage = typeof TAB_PAGES[number]
export const isTabPage = (path: unknown): path is TabPage => TAB_PAGES.some((page) => page === path)

/** Marks a request for a page's frame alone, ahead of its opening. */
export const FRAME_HEADER = 'x-show-tracker-frame'
export const tabAnswersUrl = (page: TabPage, sections: boolean) => `/api/page-answers?page=${encodeURIComponent(page)}${sections ? '&sections=1' : ''}`

/** The Music page: thirteen weeks behind it, the newest thirty days first. */
export const MUSIC_WEEKS = 13

/** `sections`: the Profile page's list with a fact for each section, which only a phone shows. */
export function tabAnswerUrls(page: TabPage, sections: boolean, now = new Date()): string[] {
  if (page === '/shows') return [UPCOMING_LIST_URL, pastListUrl()]
  if (page === '/music') return [catalogPageUrl({ days: 30, weeks: MUSIC_WEEKS })]
  return ['/api/profile', '/api/profile/expense-visibility', yearHistoryUrl(showYear(now)), profileOverviewUrl(sections)]
}
