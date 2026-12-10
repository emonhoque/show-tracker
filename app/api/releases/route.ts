import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { getArtistAlbums, isSpotifyConfigured } from '@/lib/spotify'
import { uuidParam, parsePagination, parseReleaseWindow } from '@/lib/api-schemas'
import { withReleaseCredits } from '@/lib/release-credits'
import { storeArtistReleases } from '@/lib/release-refresh'
import type { Release } from '@/lib/types'
import { readJsonObject } from '@/lib/request-input'

// Reading releases uses the member's session (GET). Refreshing them (POST) is a catalog write: releases and
// artists.last_checked are not member-writable, so after the session check the refresh keeps the secret-key client
// (retained elevation, E3, DEC-137). Only tracked identities with a Spotify ID are refreshed.
async function fetchReleasesForAllArtists(supabase: SupabaseClient) {
  try {
    if (!isSpotifyConfigured) {
      return NextResponse.json({ 
        error: 'Spotify is not configured',
        message: 'Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to use this feature.'
      }, { status: 503 })
    }

    // Get all active artists
    const { data: artists, error: artistsError } = await supabase
      .from('artists')
      .select('*')
      .eq('is_active', true)

    if (artistsError) {
      console.error('Error fetching artists:', artistsError)
      return NextResponse.json({ error: 'Could not load artists' }, { status: 500 })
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
          // New releases are recorded under this artist; existing ones (collaborations) keep their row and owner.
          const stored = await storeArtistReleases(supabase, artist.id, recentReleases)

          if (stored.error) {
            console.error(`Error inserting releases for ${artist.artist_name}:`, stored.error)
            results.push({
              artist: artist.artist_name,
              status: 'error',
              error: stored.error.message
            })
          } else {
            totalNewReleases += stored.inserted
            results.push({
              artist: artist.artist_name,
              status: 'success',
              newReleases: stored.inserted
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

    // The feed lists releases with at least one tracked artist: the one that recorded it or any credited artist matched
    // by exact Spotify ID (MAINT-15 part D, MIG-041), each release once. Stopping tracking keeps the stored releases (the
    // artist page still shows them) but takes them off this feed unless another credited artist is tracked (DEC-137).
    const { data: rows, error, count } = await supabase
      .rpc('release_feed', { p_since: cutoffDate.toISOString().split('T')[0] }, { count: 'exact' })
      .order('release_date', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + limit - 1)

    if (error) {
      console.error('Error fetching releases:', error)
      return NextResponse.json({ error: 'Could not load releases' }, { status: 500 })
    }

    const releases = await withReleaseCredits(supabase, (rows ?? []) as Release[])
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
        error: 'Spotify is not configured',
        message: 'Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to use this feature.'
      }, { status: 503 })
    }

    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })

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

    if (recentReleases.length === 0) {
      return NextResponse.json({ message: 'No recent releases found' })
    }

    // New releases are recorded under this artist; existing ones (collaborations) keep their row and owner.
    const stored = await storeArtistReleases(supabase, artistId, recentReleases)

    if (stored.error) {
      console.error('Error inserting releases:', stored.error)
      return NextResponse.json({ error: 'Could not save releases' }, { status: 500 })
    }

    // Update artist's last_checked timestamp
    await supabase
      .from('artists')
      .update({ last_checked: new Date().toISOString() })
      .eq('id', artistId)

    return NextResponse.json({
      message: `Found ${recentReleases.length} recent releases, ${stored.inserted} new`,
      newReleases: stored.inserted,
    })
  } catch (error) {
    console.error('Error in POST /api/releases:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
