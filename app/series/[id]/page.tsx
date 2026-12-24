import type { Metadata } from 'next'
import { DocumentTitle } from '@/components/DocumentTitle'
import { SeriesDetail } from '@/components/SeriesDetail'
import { resolveNamedEntityPage } from '@/lib/entity-route'
import { PageAnswers } from '@/lib/page-answers.server'
import { GET as readExpenseVisibility } from '@/app/api/profile/expense-visibility/route'
import { GET as readCosts } from '@/app/api/series/[id]/costs/route'
import { GET as readGroup } from '@/app/api/series/[id]/route'
import '../../shows/shows.css'

// The tab names the group once the page is shown (DocumentTitle); the metadata title, which link prefetches
// resolve, stays generic and costs no query (DEC-395).
export const metadata: Metadata = { title: 'Group' }

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

/** A festival's page has the member's whole-festival expenses; a tour's has none. */
const beside = ({ series }: { series?: { id: string; type?: string } }) => (series?.type === 'festival'
  ? [{ url: `/api/series/${series.id}/costs`, handler: readCosts, params: { id: series.id } }] : [])

// Permanent event group page (P5-14). Addressed by a readable slug (MAINT-15); a UUID or an earlier slug redirects to
// the current slug. Signed-out requests are redirected to sign in by proxy.ts; the data is read through the member's
// session by GET /api/series/[id], keyed by the UUID.
export default async function SeriesPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id, name } = await resolveNamedEntityPage('group', (await params).id, await searchParams)
  return (
    <>
      {name && <DocumentTitle page="Group" name={name} />}
      <PageAnswers reads={[
        { url: `/api/series/${id}`, handler: readGroup, params: { id }, then: beside },
        { url: '/api/profile/expense-visibility', handler: readExpenseVisibility },
      ]}>
        <SeriesDetail seriesId={id} />
      </PageAnswers>
    </>
  )
}
