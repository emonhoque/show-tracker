import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { getArtistAlbums, mapSpotifyReleaseToRelease, isSpotifyConfigured } from '@/lib/spotify'
import { uuidParam, parsePagination, parseReleaseWindow } from '@/lib/api-schemas'

// Reading releases uses the member's session (GET). Refreshing them (POST) is a catalog write: releases and
// artists.last_checked are not member-writable, so after the session check the refresh keeps the secret-key client
// (retained elevation, E3, DEC-137). Only tracked identities with a Spotify ID are refreshed.
async function fetchReleasesForAllArtists(supabase: SupabaseClient) {
  try {
    if (!isSpotifyConfigured) {
      return NextResponse.json({ 
        error: 'Spotify API not configured',
        message: 'Please add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to your environment variables to use this feature.'
      }, { status: 503 })
    }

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
      return NextResponse.json({ message: 'No artists found' })
    }

    let totalNewReleases = 0
    const results = []

    // Check each artist for new releases
    for (const artist of artists) {
      try {
        
        // Fetch latest albums from Spotify
        const spotifyReleases = await getArtistAlbums(artist.spotify_id)

        // Filter for recent releases (last 6 months)
        const sixMonthsAgo = new Date()
        sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)

        const recentReleases = spotifyReleases.filter(release => {
          const releaseDate = new Date(release.release_date)
          return releaseDate >= sixMonthsAgo
        })

        if (recentReleases.length > 0) {
          // Map and insert releases
          const releasesToInsert = recentReleases.map(release => 
            mapSpotifyReleaseToRelease(release, artist.id)
          )

          const { data: newReleases, error: insertError } = await supabase
            .from('releases')
            .upsert(releasesToInsert, { 
              onConflict: 'spotify_id',
              ignoreDuplicates: false 
            })
            .select()

          if (insertError) {
            console.error(`Error inserting releases for ${artist.artist_name}:`, insertError)
            results.push({
              artist: artist.artist_name,
              status: 'error',
              error: insertError.message
            })
          } else {
            totalNewReleases += newReleases.length
            results.push({
              artist: artist.artist_name,
              status: 'success',
              newReleases: newReleases.length
            })
          }
        } else {
          results.push({
            artist: artist.artist_name,
            status: 'no_new_releases',
            newReleases: 0
          })
        }

        // Update artist's last_checked timestamp
        await supabase
          .from('artists')
          .update({ last_checked: new Date().toISOString() })
          .eq('id', artist.id)

        // Add a small delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 100))

      } catch (error) {
        console.error(`Error checking releases for ${artist.artist_name}:`, error)
        results.push({
          artist: artist.artist_name,
          status: 'error',
          error: error instanceof Error ? error.message : 'Unknown error'
        })
      }
    }

    return NextResponse.json({
      message: `Checked ${artists.length} artists, found ${totalNewReleases} new releases`,
      totalArtists: artists.length,
      totalNewReleases,
      results
    })

  } catch (error) {
    console.error('Error in fetchReleasesForAllArtists:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const pagination = parsePagination(searchParams, { defaultLimit: 50, maxLimit: 100 })
    if (!pagination.success) {
      return NextResponse.json({ error: pagination.error }, { status: 400 })
    }
    const window = parseReleaseWindow(searchParams)
    if (!window.success) {
      return NextResponse.json({ error: window.error }, { status: 400 })
    }
    const { page, limit } = pagination.data
    const { days, weeks } = window.data
    const offset = (page - 1) * limit

    // Get releases from the last N days or weeks
    const cutoffDate = new Date()
    if (weeks > 0) {
      cutoffDate.setDate(cutoffDate.getDate() - (weeks * 7))
    } else {
      cutoffDate.setDate(cutoffDate.getDate() - days)
    }

    // The feed lists releases of tracked artists only. Stopping tracking keeps the stored releases (the artist page still
    // shows them) but takes them off this feed, as removing an artist did before identities existed (DEC-137).
    const { data: rows, error, count } = await supabase
      .from('releases')
      .select('*, tracked:artists!releases_artist_id_fkey!inner(is_active)', { count: 'exact' })
      .eq('tracked.is_active', true)
      .gte('release_date', cutoffDate.toISOString().split('T')[0])
      .order('release_date', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + limit - 1)

    if (error) {
      console.error('Error fetching releases:', error)
      return NextResponse.json({ error: 'Failed to fetch releases' }, { status: 500 })
    }

    const releases = (rows ?? []).map((row) => {
      const release: Record<string, unknown> = { ...row }
      delete release.tracked
      return release
    })
    const totalPages = Math.ceil((count || 0) / limit)
    const hasNext = page < totalPages
    const hasPrev = page > 1

    return NextResponse.json({
      releases,
      pagination: {
        page,
        limit,
        total: count || 0,
        totalPages,
        hasNext,
        hasPrev
      }
    })
  } catch (error) {
    console.error('Error in GET /api/releases:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!isSpotifyConfigured) {
      return NextResponse.json({ 
        error: 'Spotify API not configured',
        message: 'Please add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to your environment variables to use this feature.'
      }, { status: 503 })
    }

    const body = await request.json()

    // If no artistId provided, fetch releases for all artists
    if (body.artistId === undefined || body.artistId === null) {
      return await fetchReleasesForAllArtists(createSupabaseAdminClient())
    }

    const parsedArtistId = uuidParam.safeParse(body.artistId)
    if (!parsedArtistId.success) {
      return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })
    }
    const artistId = parsedArtistId.data
    const supabase = createSupabaseAdminClient()

    // Get artist from database
    const { data: artist, error: artistError } = await supabase
      .from('artists')
      .select('*')
      .eq('id', artistId)
      .single()

    if (artistError || !artist) {
      return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
    }
    if (!artist.is_active || !artist.spotify_id) {
      return NextResponse.json({ error: 'This artist is not tracked' }, { status: 409 })
    }

    // Fetch latest albums from Spotify
    const spotifyReleases = await getArtistAlbums(artist.spotify_id)

    // Filter for recent releases (last 6 months)
    const sixMonthsAgo = new Date()
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)

    const recentReleases = spotifyReleases.filter(release => {
      const releaseDate = new Date(release.release_date)
      return releaseDate >= sixMonthsAgo
    })

    // Map and insert releases
    const releasesToInsert = recentReleases.map(release => 
      mapSpotifyReleaseToRelease(release, artistId)
    )

    if (releasesToInsert.length === 0) {
      return NextResponse.json({ message: 'No recent releases found' })
    }

    const { data: newReleases, error: insertError } = await supabase
      .from('releases')
      .upsert(releasesToInsert, { 
        onConflict: 'spotify_id',
        ignoreDuplicates: false 
      })
      .select()

    if (insertError) {
      console.error('Error inserting releases:', insertError)
      return NextResponse.json({ error: 'Failed to insert releases' }, { status: 500 })
    }

    // Update artist's last_checked timestamp
    await supabase
      .from('artists')
      .update({ last_checked: new Date().toISOString() })
      .eq('id', artistId)

    return NextResponse.json({ 
      message: `Found ${newReleases.length} recent releases`,
      releases: newReleases 
    })
  } catch (error) {
    console.error('Error in POST /api/releases:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
