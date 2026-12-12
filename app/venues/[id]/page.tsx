import type { Metadata } from 'next'
import { DocumentTitle } from '@/components/DocumentTitle'
import { VenueDetail } from '@/components/VenueDetail'
import { resolveNamedEntityPage } from '@/lib/entity-route'
import '../../shows/shows.css'

// The tab names the venue once the page is shown (DocumentTitle); the metadata title, which link prefetches
// resolve, stays generic and costs no query (DEC-395).
export const metadata: Metadata = { title: 'Venue' }

// Venue page (Phase 6, DEC-137). Addressed by a readable slug (MAINT-15); a UUID or an earlier slug redirects to the
// current slug. Signed-out requests are redirected to sign in by proxy.ts; the data is read through the member's
// session by GET /api/venues/[id], keyed by the UUID.
export default async function VenuePage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id, name } = await resolveNamedEntityPage('venue', (await params).id, await searchParams)
  return (
    <>
      {name && <DocumentTitle page="Venue" name={name} />}
      <VenueDetail venueId={id} />
    </>
  )
}
