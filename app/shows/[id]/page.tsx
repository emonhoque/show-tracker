import type { Metadata } from 'next'
import { DocumentTitle } from '@/components/DocumentTitle'
import { ShowDetail } from '@/components/ShowDetail'
import { resolveNamedEntityPage } from '@/lib/entity-route'
import '../shows.css'

// The tab names the show once the page is shown (DocumentTitle); the metadata title, which link prefetches
// resolve, stays generic and costs no query (DEC-395).
export const metadata: Metadata = { title: 'Show' }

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
      <ShowDetail showId={id} />
    </>
  )
}
