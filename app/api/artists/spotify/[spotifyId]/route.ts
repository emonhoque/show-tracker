import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { isSpotifyArtistId, isSpotifyImageUrl } from '@/lib/entities'
import { storedCredits } from '@/lib/release-catalog'
import { ARTIST_RELEASES_MAX } from '@/lib/artist-releases'
import { withReleaseCredits } from '@/lib/release-credits'
import { lookalikesFor, readUnlinkedArtists } from '@/lib/unlinked-lookalikes'
import type { Release, SpotifyArtist } from '@/lib/types'
import { signInNotChecked } from '@/lib/auth/refusal'

// A credited artist with no artist record (MAINT-15, DEC-272): the identity is the exact Spotify ID, never a name.
// Read-only: opening the view creates, tracks and changes nothing. Everything stored is read through the member's
// session; Spotify supplies the name, artwork and genres, and a stored credit supplies the name when it cannot.

const SPOTIFY_TIMEOUT_MS = 5000

export async function GET(_request: NextRequest, { params }: { params: Promise<{ spotifyId: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { spotifyId } = await params
    if (!isSpotifyArtistId(spotifyId)) return NextResponse.json({ error: 'Invalid Spotify artist ID' }, { status: 400 })
    const headers = { 'Cache-Control': 'private, no-store' }

    // A record with this Spotify ID is the artist: its profile is the only page for it.
    const { data: record, error: recordError } = await supabase
      .from('artists').select('id, slug').eq('spotify_id', spotifyId).maybeSingle()
    if (recordError) {
      console.error('Error reading artist by Spotify ID:', recordError)
      return NextResponse.json({ error: 'Could not load artist' }, { status: 500 })
    }
    if (record) return NextResponse.json({ record }, { headers })

    const creditedReleases = () => supabase.from('releases').select('*')
      .contains('artists', JSON.stringify([{ id: spotifyId }]))
      .order('release_date', { ascending: false })
      .order('id', { ascending: true })
    // The latest stored releases crediting this ID by count, newest first, whatever their age (same rule as the profile).
    const recent = await creditedReleases().limit(ARTIST_RELEASES_MAX)
    if (recent.error) console.error('Error reading credited releases:', recent.error)
    const releases = (recent.error ? [] : recent.data ?? []) as Release[]

    let details: SpotifyArtist | null = null
    let unknownToSpotify = false
    if (isSpotifyConfigured) {
      try {
        details = await getArtist(spotifyId, AbortSignal.timeout(SPOTIFY_TIMEOUT_MS))
      } catch (error) {
        const status = (error as { status?: number }).status
        unknownToSpotify = status === 400 || status === 404
        console.error('Spotify artist details unavailable:', status ?? (error as Error).name)
      }
    }

    let name = details?.name?.trim() || null
    if (!name) {
      // The name Spotify credited on a stored release, however old, matched by the same ID.
      const source = releases.length > 0 ? releases : ((await creditedReleases().limit(1)).data ?? []) as Release[]
      name = source.flatMap((release) => storedCredits(release.artists)).find((credit) => credit.spotifyId === spotifyId)?.name ?? null
    }
    if (!name) {
      return unknownToSpotify
        ? NextResponse.json({ error: 'Artist not found' }, { status: 404 })
        : NextResponse.json({ error: 'Spotify is unavailable right now' }, { status: 503 })
    }

    const image = details?.images?.[0]?.url
    return NextResponse.json({
      artist: {
        spotifyId,
        name,
        imageUrl: isSpotifyImageUrl(image) ? image : null,
        genres: (details?.genres ?? []).slice(0, 3),
      },
      detailsUnavailable: !details,
      // B-91 hint: an unlinked artist with a similar name. Informational only; tracking is never blocked.
      possibleExisting: lookalikesFor(await readUnlinkedArtists(supabase), name),
      releases: await withReleaseCredits(supabase, releases),
      releasesUnavailable: Boolean(recent.error),
    }, { headers })
  } catch (error) {
    console.error('Error in GET /api/artists/spotify/[spotifyId]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
