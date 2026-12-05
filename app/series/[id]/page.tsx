import { notFound } from 'next/navigation'
import { SeriesDetail } from '@/components/SeriesDetail'
import { uuidParam } from '@/lib/api-schemas'
import '../../shows/shows.css'

// Permanent series page (P5-14). The identifier is the series' UUID, so renaming a series never changes its link.
// Signed-out requests are redirected to sign in by proxy.ts; the data is read through the member's session by
// GET /api/series/[id].
export default async function SeriesPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = uuidParam.safeParse((await params).id)
  if (!parsed.success) notFound()
  return <SeriesDetail seriesId={parsed.data} />
}
