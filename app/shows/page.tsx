import { PageAnswers } from '@/lib/page-answers.server'
import { calendarMonths, isCalendarDay, monthListUrl, parseMonth, showDay } from '@/lib/show-calendar'
import { UPCOMING_LIST_URL, pastListUrl } from '@/lib/show-list-filters'
import { GET as readMonth } from '@/app/api/shows/month/route'
import { GET as readPast } from '@/app/api/shows/past/route'
import { GET as readUpcoming } from '@/app/api/shows/upcoming/route'
import ShowsPage from './ShowsPage'

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

// The Shows page (ShowsPage.tsx) with what it opens on: both lists, or the months the calendar shows (its address, as ShowsPage reads it).
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const search = await searchParams
  const text = (value: string | string[] | undefined) => (typeof value === 'string' ? value : null)
  const day = text(search.day)
  const today = showDay(new Date())
  const month = parseMonth(text(search.month)) ? text(search.month)! : today.slice(0, 7)
  const reads = search.view === 'calendar'
    ? calendarMonths(month, isCalendarDay(day) ? day : null, search.span === 'week', today).map((part) => ({ url: monthListUrl(part), handler: readMonth }))
    : [{ url: UPCOMING_LIST_URL, handler: readUpcoming }, { url: pastListUrl(), handler: readPast }]
  return <PageAnswers reads={reads}><ShowsPage /></PageAnswers>
}
