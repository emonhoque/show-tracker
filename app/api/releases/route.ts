import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { memberGet } from '@/lib/supabase/member-get'
import { getActiveMember } from '@/lib/active-member.server'
import { getArtistAlbums, isSpotifyConfigured } from '@/lib/spotify'
import { uuidParam, parsePagination, parseReleaseWindow } from '@/lib/api-schemas'
import { withReleaseCredits } from '@/lib/release-credits'
import { claimRefresh, refreshWaitSeconds, releaseClaim, storeArtistReleases, type RefreshClaimArtist } from '@/lib/release-refresh'
import type { Release } from '@/lib/types'
import { readJsonObject } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'

// Reading releases uses the member's session (GET). Refreshing them (POST) is a catalog write: releases and
// artists.last_checked are not member-writable, so after the session check the refresh keeps the secret-key client
// (retained elevation, E3, DEC-137). Only tracked identities with a Spotify ID are refreshed, each at most once per
// cooldown and by one request at a time (FT-0151, lib/release-refresh.ts).

/** This many artists failing in a row ends a full refresh: Spotify is down, and asking for the rest helps nobody. */
const MAX_CONSECUTIVE_FAILURES = 5
/**
 * A refresh stops asking Spotify after this long. The platform ends a request at 300 seconds, and a refresh it ended would
 * leave the artists it had not reached marked as checked; the rest of that time is for giving them back.
 */
const REFRESH_LIMIT_MS = 240_000

/** Nothing is due: every tracked artist was checked within the cooldown, or another request is checking it now. */
function refreshedRecently(artists: readonly RefreshClaimArtist[]) {
  const retryAfterSeconds = Math.max(1, Math.min(...artists.map((artist) => refreshWaitSeconds(artist) || 1)))
  return NextResponse.json(
    { error: 'Releases were refreshed recently', retryAfterSeconds },
    { status: 429, headers: { 'Retry-After': String(retryAfterSeconds) } },
  )
}

/**
 * Every tracked artist. The database service answers with at most its own row limit (1,000 by default), so this reads on
 * until a page comes back empty; a single read would leave the artists past the limit out of every full refresh.
 */
async function trackedArtists(supabase: SupabaseClient) {
  const artists = []
  for (;;) {
    const { data, error } = await supabase
      .from('artists')
      .select('*')
      .eq('is_active', true)
      .order('id')
      .range(artists.length, artists.length + 999)
    if (error) return { data: null, error }
    if (!data || data.length === 0) return { data: artists, error: null }
    artists.push(...data)
  }
}

async function fetchReleasesForAllArtists(supabase: SupabaseClient) {
  try {
    if (!isSpotifyConfigured) {
      return NextResponse.json({ 
        error: 'Spotify is not configured',
        message: 'Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to use this feature.'
      }, { status: 503 })
    }

    const { data: artists, error: artistsError } = await trackedArtists(supabase)

    if (artistsError) {
      console.error('Error fetching artists:', artistsError)
      return NextResponse.json({ error: 'Could not load artists' }, { status: 500 })
    }

    if (!artists || artists.length === 0) {
      return NextResponse.json({ message: 'No artists found' })
    }

    const claim = await claimRefresh(supabase, artists)
    if (claim.error) {
      console.error('Error claiming artists for a release refresh:', claim.error.message)
      return NextResponse.json({ error: 'Could not load artists' }, { status: 500 })
    }
    if (claim.claimed.length === 0) return refreshedRecently(artists)

    let totalNewReleases = 0
    const results = []
    let failuresInARow = 0
    let stoppedEarly = false
    const limit = AbortSignal.timeout(REFRESH_LIMIT_MS)

    // Check each claimed artist for new releases
    for (const [index, artist] of claim.claimed.entries()) {
      try {
        // Fetch latest albums from Spotify
        const spotifyReleases = await getArtistAlbums(artist.spotify_id, limit)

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

        failuresInARow = 0

        // Add a small delay to avoid rate limiting
        await new Promise(resolve => setTimeout(resolve, 100))

      } catch (error) {
        if (limit.aborted) {
          // Out of time: this artist and the ones after it were not checked, so none of them counts as checked or failed.
          console.error(`Release refresh stopped at its time limit after ${results.length} of ${claim.claimed.length} artists`)
          await Promise.all(claim.claimed.slice(index).map((other) => releaseClaim(supabase, other, claim.stamp)))
          stoppedEarly = true
          break
        }
        console.error(`Error checking releases for ${artist.artist_name}:`, error)
        results.push({
          artist: artist.artist_name,
          status: 'error',
          error: error instanceof Error ? error.message : 'Unknown error'
        })
        await releaseClaim(supabase, artist, claim.stamp)

        failuresInARow++
        const rateLimited = (error as { kind?: string }).kind === 'rate_limited'
        const remaining = claim.claimed.slice(index + 1)
        if (remaining.length > 0 && (rateLimited || failuresInARow >= MAX_CONSECUTIVE_FAILURES)) {
          await Promise.all(remaining.map((other) => releaseClaim(supabase, other, claim.stamp)))
          stoppedEarly = true
          break
        }
      }
    }

    return NextResponse.json({
      message: `Checked ${results.length} artists, found ${totalNewReleases} new releases`,
      totalArtists: results.length,
      skippedArtists: artists.length - results.length,
      stoppedEarly,
      totalNewReleases,
      results
    })

  } catch (error) {
    console.error('Error in fetchReleasesForAllArtists:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export const GET = memberGet(async ({ supabase }, request: NextRequest) => {
  try {
    const { searchParams } = new URL(request.url)
    // The Music page reads the whole window (lib/release-catalog.ts): a large page keeps that to one or two requests, each of which
    // builds and counts the feed once.
    const pagination = parsePagination(searchParams, { defaultLimit: 50, maxLimit: 500 })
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
})

export async function POST(request: NextRequest) {
  try {
    const { supabase: session, user } = await getActiveMember()
    if (!user) {
      return signInNotChecked(session) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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

    const claim = await claimRefresh(supabase, [artist])
    if (claim.error) {
      console.error('Error claiming an artist for a release refresh:', claim.error.message)
      return NextResponse.json({ error: 'Could not save releases' }, { status: 500 })
    }
    if (claim.claimed.length === 0) return refreshedRecently([artist])

    try {
      // Fetch latest albums from Spotify
      const spotifyReleases = await getArtistAlbums(artist.spotify_id, AbortSignal.timeout(REFRESH_LIMIT_MS))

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
        await releaseClaim(supabase, artist, claim.stamp)
        return NextResponse.json({ error: 'Could not save releases' }, { status: 500 })
      }

      return NextResponse.json({
        message: `Found ${recentReleases.length} recent releases, ${stored.inserted} new`,
        newReleases: stored.inserted,
      })
    } catch (error) {
      await releaseClaim(supabase, artist, claim.stamp)
      throw error
    }
  } catch (error) {
    console.error('Error in POST /api/releases:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
