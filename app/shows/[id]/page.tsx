import type { Metadata } from 'next'
import { DocumentTitle } from '@/components/DocumentTitle'
import { ShowDetail } from '@/components/ShowDetail'
import { resolveNamedEntityPage } from '@/lib/entity-route'
import { PageAnswers } from '@/lib/page-answers.server'
import { hasShowStarted } from '@/lib/attendance'
import type { Show } from '@/lib/types'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readFestival } from '@/app/api/series/[id]/route'
import { GET as readFestivalCosts } from '@/app/api/series/[id]/costs/route'
import { GET as readShow } from '@/app/api/shows/[id]/route'
import { GET as readAttendance } from '@/app/api/shows/[id]/attendance/route'
import { GET as readCosts } from '@/app/api/shows/[id]/costs/route'
import { GET as readPresales } from '@/app/api/shows/[id]/presales/route'
import '../shows.css'

// The tab names the show once the page is shown (DocumentTitle); the metadata title, which link prefetches
// resolve, stays generic and costs no query (DEC-395).
export const metadata: Metadata = { title: 'Show' }

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

/** What the page shows beside the show itself: a festival's days and its expenses, and which artists the member saw. */
function beside(show: Show) {
  const festival = show.series?.type === 'festival' ? { id: show.series.id } : null
  const recorded = show.myStatus === 'going' && (show.show_artists?.length ?? 0) > 0 && hasShowStarted(show.date_time)
  return [
    ...(festival ? [
      { url: `/api/series/${festival.id}`, handler: readFestival, params: festival },
      { url: `/api/series/${festival.id}/costs`, handler: readFestivalCosts, params: festival },
    ] : []),
    ...(recorded ? [{ url: `/api/shows/${show.id}/attendance`, handler: readAttendance, params: { id: show.id } }] : []),
  ]
}

// Permanent show page (P5-09). Addressed by a readable slug (MAINT-15): title and Eastern date. A UUID or an earlier
// slug (after a rename or date change) redirects to the current slug. Signed-out requests are redirected to sign in by
// proxy.ts like every other private route; the data is read through the member's session by GET /api/shows/[id].
export default async function ShowPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id, name } = await resolveNamedEntityPage('show', (await params).id, await searchParams)
  return (
    <>
      {name && <DocumentTitle page="Show" name={name} />}
      <PageAnswers reads={[
        { url: `/api/shows/${id}`, handler: readShow, params: { id }, then: beside },
        { url: '/api/profile/expense-visibility', handler: readExpenseVisibility },
        { url: `/api/shows/${id}/presales`, handler: readPresales, params: { id } },
        { url: `/api/shows/${id}/costs`, handler: readCosts, params: { id } },
      ]}>
        <ShowDetail showId={id} />
      </PageAnswers>
    </>
  )
}
