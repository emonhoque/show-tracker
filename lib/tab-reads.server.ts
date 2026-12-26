import 'server-only'
import type { PageRead } from '@/lib/page-answers.server'
import { tabAnswerUrls, type TabPage } from '@/lib/tab-answers'
import { GET as readMyShows } from '@/app/api/my-shows/route'
import { GET as readProfile } from '@/app/api/profile/route'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readOverview } from '@/app/api/profile/overview/route'
import { GET as readReleases } from '@/app/api/releases/route'
import { GET as readPast } from '@/app/api/shows/past/route'
import { GET as readUpcoming } from '@/app/api/shows/upcoming/route'

/** In the order of the addresses (lib/tab-answers.ts). */
const HANDLERS: Record<TabPage, Array<PageRead['handler']>> = {
  '/shows': [readUpcoming, readPast],
  '/music': [readReleases],
  '/profile': [readProfile, readExpenseVisibility, readMyShows, readOverview],
}

export const tabReads = (page: TabPage, sections: boolean): PageRead[] =>
  tabAnswerUrls(page, sections).map((url, index) => ({ url, handler: HANDLERS[page][index] }))
