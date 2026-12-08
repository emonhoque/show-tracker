import { VenueDetail } from '@/components/VenueDetail'
import { resolveEntityPage } from '@/lib/entity-route'
import '../../shows/shows.css'

// Venue page (Phase 6, DEC-137). Addressed by a readable slug (MAINT-15); a UUID or an earlier slug redirects to the
// current slug. Signed-out requests are redirected to sign in by proxy.ts; the data is read through the member's
// session by GET /api/venues/[id], keyed by the UUID.
export default async function VenuePage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const id = await resolveEntityPage('venue', (await params).id, await searchParams)
  return <VenueDetail venueId={id} />
}
