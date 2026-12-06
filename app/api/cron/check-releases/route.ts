import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { refreshArtistReleases } from '@/lib/release-refresh'

function isAuthorizedCronRequest(request: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    // Fail closed: this route is exempt from session auth, so a missing
    // secret must never leave it open.
    console.error('CRON_SECRET is not configured; rejecting cron request')
    return false
  }
  const provided = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${cronSecret}`)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}

export async function GET(request: NextRequest) {
  try {
    if (!isAuthorizedCronRequest(request)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Retained elevation (E3, DEC-137): a scheduled job has no member session, and releases and last_checked are
    // catalog columns members cannot write. Created only after the cron secret is verified.
    const supabase = createSupabaseAdminClient()

    // Get all active artists
    const { data: artists, error: artistsError } = await supabase
      .from('artists')
      .select('*')
      .eq('is_active', true)

    if (artistsError) {
      console.error('Error fetching artists:', artistsError)
      return NextResponse.json({ error: 'Failed to fetch artists' }, { status: 500 })
    }

    if (!artists || artists.length === 0) {
      return NextResponse.json({ message: 'No artists to check' })
    }

    let totalNewReleases = 0
    const results = []

    // Check each artist for new releases
    for (const artist of artists) {
      console.log(`Checking releases for ${artist.artist_name}...`)
      const result = await refreshArtistReleases(supabase, artist)
      totalNewReleases += result.newReleases ?? 0
      results.push(result)

      // Add a small delay to avoid rate limiting
      await new Promise(resolve => setTimeout(resolve, 100))
    }

    return NextResponse.json({
      message: `Checked ${artists.length} artists, found ${totalNewReleases} new releases`,
      totalArtists: artists.length,
      totalNewReleases,
      results
    })

  } catch (error) {
    console.error('Error in cron job:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
