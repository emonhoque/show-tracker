import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getArtist, mapSpotifyArtistToArtist, isSpotifyConfigured } from '@/lib/spotify'
import { spotifyIdParam } from '@/lib/api-schemas'
import { isSpotifyArtistId } from '@/lib/entities'

// The Music page's tracked artists (DEC-137): identity and tracking are separate. Every artist identity is readable by
// members; this route lists and starts tracking. Tracking writes `is_active`, which members cannot set on an existing
// identity, and on a new tracked identity the database's auto-follow trigger inserts the Discord follow placeholder,
// which members cannot read or write. So starting to track keeps the secret-key client after the session check
// (retained elevation, E3). Listing uses the member's session.

export async function GET() {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { data: artists, error } = await supabase
      .from('artists')
      .select('*')
      .eq('is_active', true)
      .order('created_at', { ascending: false })

    if (error) {
      console.error('Error fetching artists:', error)
      return NextResponse.json({ error: 'Could not load artists' }, { status: 500 })
    }

    return NextResponse.json(artists)
  } catch (error) {
    console.error('Error in GET /api/artists:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase: userClient, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    if (!isSpotifyConfigured) {
      console.error('Artist add unavailable: Spotify credentials are not configured')
      return NextResponse.json({ error: 'Adding artists is unavailable right now' }, { status: 503 })
    }

    const body = await request.json().catch(() => null)
    const parsedSpotifyId = spotifyIdParam.safeParse(body?.spotifyId)

    if (!parsedSpotifyId.success || !isSpotifyArtistId(parsedSpotifyId.data)) {
      return NextResponse.json({ error: 'A valid Spotify ID is required' }, { status: 400 })
    }
    const spotifyId = parsedSpotifyId.data

    // Identity comes from the session, never from the request body.
    const { data: profile } = await userClient
      .from('profiles')
      .select('display_name')
      .eq('id', user.id)
      .single()
    const createdBy = profile?.display_name || null

    const catalog = createSupabaseAdminClient({ auditActorId: user.id })

    // An identity with this Spotify ID may already exist (from a lineup, or tracked before): track that identity,
    // never a second one, so its shows, releases and history stay together.
    const { data: existingArtist, error: existingError } = await catalog
      .from('artists')
      .select('*')
      .eq('spotify_id', spotifyId)
      .maybeSingle()
    if (existingError) {
      console.error('Error reading artist identity:', existingError)
      return NextResponse.json({ error: 'Could not add artist' }, { status: 500 })
    }

    if (existingArtist) {
      if (existingArtist.is_active) return NextResponse.json(existingArtist)
      const { data: tracked, error: trackError } = await catalog
        .from('artists')
        .update({ is_active: true })
        .eq('id', existingArtist.id)
        .select()
        .single()
      if (trackError || !tracked) {
        console.error('Error tracking artist:', trackError)
        return NextResponse.json({ error: 'Could not add artist' }, { status: 500 })
      }
      // The auto-follow trigger fires on insert only. Starting to track an existing identity adds the same
      // placeholder the trigger would, unless the identity already has a Discord follow (kept when tracking stopped).
      const { count } = await catalog
        .from('discord_artist_follows')
        .select('id', { count: 'exact', head: true })
        .eq('artist_id', tracked.id)
      if (!count) {
        const { error: followError } = await catalog
          .from('discord_artist_follows')
          .insert({ artist_id: tracked.id, notify_types: ['album', 'single'], is_paused: false })
        if (followError) console.error('Error adding the Discord follow placeholder:', followError)
      }
      return NextResponse.json(tracked)
    }

    // Fetch artist data from Spotify
    const spotifyArtist = await getArtist(spotifyId)

    if (!spotifyArtist) {
      return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
    }

    const { data: newArtist, error } = await catalog
      .from('artists')
      .insert(mapSpotifyArtistToArtist(spotifyArtist, createdBy ?? undefined))
      .select()
      .single()

    if (error) {
      console.error('Error creating artist:', error)
      return NextResponse.json({ error: 'Could not create artist' }, { status: 500 })
    }

    return NextResponse.json(newArtist)
  } catch (error) {
    console.error('Error in POST /api/artists:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
