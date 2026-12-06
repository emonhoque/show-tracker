import { notFound } from 'next/navigation'
import { VenueDetail } from '@/components/VenueDetail'
import { uuidParam } from '@/lib/api-schemas'
import '../../shows/shows.css'

// Venue page (Phase 6, DEC-137). Keyed by the venue identity's UUID, so a rename never changes the link. Signed-out
// requests are redirected to sign in by proxy.ts; the data is read through the member's session by GET /api/venues/[id].
export default async function VenuePage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = uuidParam.safeParse((await params).id)
  if (!parsed.success) notFound()
  return <VenueDetail venueId={parsed.data} />
}
