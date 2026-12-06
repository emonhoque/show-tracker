import { notFound } from 'next/navigation'
import { ArtistDetail } from '@/components/ArtistDetail'
import { uuidParam } from '@/lib/api-schemas'
import '../../shows/shows.css'
import '../../music/music.css'

// Artist page (Phase 6, DEC-137). Keyed by the artist identity's UUID, so a rename never changes the link. Signed-out
// requests are redirected to sign in by proxy.ts; the data is read through the member's session by GET /api/artists/[id].
export default async function ArtistPage({ params }: { params: Promise<{ id: string }> }) {
  const parsed = uuidParam.safeParse((await params).id)
  if (!parsed.success) notFound()
  return <ArtistDetail artistId={parsed.data} />
}
