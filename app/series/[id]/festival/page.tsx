import type { Metadata } from 'next'
import { DocumentTitle } from '@/components/DocumentTitle'
import { FeaturePage } from '@/components/features/FeaturePage'
import { FestivalMode } from '@/components/companion/FestivalMode'
import { resolveNamedEntityPage } from '@/lib/entity-route'
import { PageAnswers } from '@/lib/page-answers.server'
import { GET as readFestival } from '@/app/api/series/[id]/festival/route'
import '../../../shows/shows.css'
import '@/components/companion/companion.css'

export const metadata: Metadata = { title: 'Festival Mode' }

// Festival Mode for one festival group (FT-0174): /series/<slug>/festival. A UUID or an earlier slug redirects to the current
// slug and keeps /festival. The data is read through the member's session by GET /api/series/[id]/festival.
export default async function FestivalModePage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id, name } = await resolveNamedEntityPage('group', (await params).id, await searchParams, '/festival')
  return (
    <>
      {name && <DocumentTitle page="Festival Mode" name={`${name} · Festival Mode`} />}
      <PageAnswers reads={[{ url: `/api/series/${id}/festival`, handler: readFestival, params: { id } }]}>
        <FeaturePage feature="festival_mode"><FestivalMode seriesId={id} /></FeaturePage>
      </PageAnswers>
    </>
  )
}
