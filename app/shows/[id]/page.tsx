import { notFound } from 'next/navigation'
import { ShowDetail } from '@/components/ShowDetail'
import { uuidParam } from '@/lib/api-schemas'
import '../shows.css'

// Permanent show page (P5-09). The identifier is the show's UUID, so renaming a show never changes its link.
// Signed-out requests are redirected to sign in by proxy.ts like every other private route; the data is read
// through the member's session by GET /api/shows/[id].
export default async function ShowPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = uuidParam.safeParse((await params).id)
  if (!parsed.success) notFound()
  return <ShowDetail showId={parsed.data} />
}
