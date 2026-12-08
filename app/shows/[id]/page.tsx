import { ShowDetail } from '@/components/ShowDetail'
import { resolveEntityPage } from '@/lib/entity-route'
import '../shows.css'

// Permanent show page (P5-09). Addressed by a readable slug (MAINT-15): title and Eastern date. A UUID or an earlier
// slug (after a rename or date change) redirects to the current slug. Signed-out requests are redirected to sign in by
// proxy.ts like every other private route; the data is read through the member's session by GET /api/shows/[id].
export default async function ShowPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const id = await resolveEntityPage('show', (await params).id, await searchParams)
  return <ShowDetail showId={id} />
}
