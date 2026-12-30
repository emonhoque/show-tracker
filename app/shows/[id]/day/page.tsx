import type { Metadata } from 'next'
import { DocumentTitle } from '@/components/DocumentTitle'
import { FeaturePage } from '@/components/features/FeaturePage'
import { ConcertDay } from '@/components/companion/ConcertDay'
import { resolveNamedEntityPage } from '@/lib/entity-route'
import { PageAnswers } from '@/lib/page-answers.server'
import { GET as readCompanion } from '@/app/api/shows/[id]/companion/route'
import '../../shows.css'
import '@/components/companion/companion.css'

export const metadata: Metadata = { title: 'Concert Day' }

// Concert Day Mode for one show (FT-0172): /shows/<slug>/day. A UUID or an earlier slug redirects to the current slug and
// keeps /day. Signed-out requests are sent to sign in by proxy.ts; the data is read through the member's session by
// GET /api/shows/[id]/companion.
export default async function ConcertDayPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id, name } = await resolveNamedEntityPage('show', (await params).id, await searchParams, '/day')
  return (
    <>
      {name && <DocumentTitle page="Concert Day" name={`${name} · Concert Day`} />}
      <PageAnswers reads={[{ url: `/api/shows/${id}/companion`, handler: readCompanion, params: { id } }]}>
        <FeaturePage feature="concert_day"><ConcertDay showId={id} /></FeaturePage>
      </PageAnswers>
    </>
  )
}
