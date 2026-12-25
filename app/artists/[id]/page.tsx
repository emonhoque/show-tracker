import type { Metadata } from 'next'
import { DocumentTitle } from '@/components/DocumentTitle'
import { ArtistDetail } from '@/components/ArtistDetail'
import { resolveNamedEntityPage } from '@/lib/entity-route'
import { PageAnswers } from '@/lib/page-answers.server'
import { GET as readArtist } from '@/app/api/artists/[id]/route'
import '../../shows/shows.css'
import '../../music/music.css'

// The tab names the artist once the page is shown (DocumentTitle); the metadata title, which link prefetches
// resolve, stays generic and costs no query (DEC-395).
export const metadata: Metadata = { title: 'Artist' }

// The router keeps this page for a while, so opening it again needs no trip to the server first. It holds no data of its own: its answers
// are used once, and what is shown after that is this tab's copy, read again behind it (lib/page-answers.tsx).
export const unstable_dynamicStaleTime = 300

// Artist page (Phase 6, DEC-137). Addressed by a readable slug (MAINT-15); a UUID or an earlier slug redirects to the
// current slug. Signed-out requests are redirected to sign in by proxy.ts; the data is read through the member's
// session by GET /api/artists/[id], keyed by the UUID.
export default async function ArtistPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const { id, name } = await resolveNamedEntityPage('artist', (await params).id, await searchParams)
  return (
    <>
      {name && <DocumentTitle page="Artist" name={name} />}
      <PageAnswers reads={[{ url: `/api/artists/${id}`, handler: readArtist, params: { id } }]}>
        <ArtistDetail artistId={id} />
      </PageAnswers>
    </>
  )
}
