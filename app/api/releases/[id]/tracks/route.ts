import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { isSpotifyConfigured } from '@/lib/spotify'
import { readTracklist } from '@/lib/release-tracks'
import { signInNotChecked } from '@/lib/auth/refusal'

// The tracklist of one stored release (P6-11, DEC-137). The release is read through the member's session, and only its
// stored Spotify album ID is sent to Spotify, so a member cannot make the server fetch an arbitrary album or URL.
// Tracks come from Spotify only; nothing is invented, and an upstream failure is reported as unavailable.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = uuidParam.safeParse((await params).id)
    if (!parsed.success) return NextResponse.json({ error: 'Invalid release ID' }, { status: 400 })

    const { data: release, error } = await supabase
      .from('releases').select('id, spotify_id').eq('id', parsed.data).maybeSingle()
    if (error) {
      console.error('Error reading release:', error)
      return NextResponse.json({ error: 'Could not load the release' }, { status: 500 })
    }
    if (!release) return NextResponse.json({ error: 'Release not found' }, { status: 404 })
    if (typeof release.spotify_id !== 'string' || !/^[A-Za-z0-9]{22}$/.test(release.spotify_id)) {
      return NextResponse.json({ error: 'This release has no Spotify tracklist.' }, { status: 404 })
    }
    if (!isSpotifyConfigured) return NextResponse.json({ error: 'Tracklists are unavailable right now.' }, { status: 503 })

    try {
      const tracklist = await readTracklist(release.spotify_id)
      return NextResponse.json(tracklist, { headers: { 'Cache-Control': 'private, max-age=3600' } })
    } catch {
      return NextResponse.json({ error: 'Spotify did not return the tracklist. Try again later.' }, { status: 502 })
    }
  } catch (error) {
    console.error('Error in GET /api/releases/[id]/tracks:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
