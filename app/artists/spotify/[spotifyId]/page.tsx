import type { Metadata } from 'next'
import { notFound, redirect } from 'next/navigation'
import { SpotifyArtistDetail } from '@/components/SpotifyArtistDetail'
import { artistPath, isSpotifyArtistId } from '@/lib/entities'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import '../../../shows/shows.css'
import '../../../music/music.css'

export const metadata: Metadata = { title: 'Artist' }

// A credited artist with no artist record yet (MAINT-15, DEC-272). Once a record has this Spotify ID, this address
// forwards to its profile, so an artist never has two pages. Signed-out requests are redirected by proxy.ts.
export default async function SpotifyArtistPage({ params }: { params: Promise<{ spotifyId: string }> }) {
  const { spotifyId } = await params
  if (!isSpotifyArtistId(spotifyId)) notFound()
  const { supabase, user } = await getAuthenticatedUser()
  if (user) {
    // A failed read is not fatal: the page's own request reports it, or forwards.
    const { data } = await supabase.from('artists').select('id, slug').eq('spotify_id', spotifyId).maybeSingle()
    if (data) redirect(artistPath(data))
  }
  return <SpotifyArtistDetail key={spotifyId} spotifyId={spotifyId} />
}
