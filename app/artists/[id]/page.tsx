import { ArtistDetail } from '@/components/ArtistDetail'
import { resolveEntityPage } from '@/lib/entity-route'
import '../../shows/shows.css'
import '../../music/music.css'

// Artist page (Phase 6, DEC-137). Addressed by a readable slug (MAINT-15); a UUID or an earlier slug redirects to the
// current slug. Signed-out requests are redirected to sign in by proxy.ts; the data is read through the member's
// session by GET /api/artists/[id], keyed by the UUID.
export default async function ArtistPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const id = await resolveEntityPage('artist', (await params).id, await searchParams)
  return <ArtistDetail artistId={id} />
}
