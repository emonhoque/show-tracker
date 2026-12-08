import { SeriesDetail } from '@/components/SeriesDetail'
import { resolveEntityPage } from '@/lib/entity-route'
import '../../shows/shows.css'

// Permanent event group page (P5-14). Addressed by a readable slug (MAINT-15); a UUID or an earlier slug redirects to
// the current slug. Signed-out requests are redirected to sign in by proxy.ts; the data is read through the member's
// session by GET /api/series/[id], keyed by the UUID.
export default async function SeriesPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const id = await resolveEntityPage('group', (await params).id, await searchParams)
  return <SeriesDetail seriesId={id} />
}
