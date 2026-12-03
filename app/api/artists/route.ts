import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/db'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { getArtist, mapSpotifyArtistToArtist, isSpotifyConfigured } from '@/lib/spotify'
import { spotifyIdParam } from '@/lib/api-schemas'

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
      return NextResponse.json({ error: 'Failed to fetch artists' }, { status: 500 })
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
      return NextResponse.json({
        error: 'Spotify API not configured',
        message: 'Please add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to your environment variables to use this feature.'
      }, { status: 503 })
    }

    const body = await request.json()
    const parsedSpotifyId = spotifyIdParam.safeParse(body.spotifyId)

    if (!parsedSpotifyId.success) {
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

    // Check if artist already exists
    const { data: existingArtist } = await supabase
      .from('artists')
      .select('*')
      .eq('spotify_id', spotifyId)
      .single()

    if (existingArtist) {
      return NextResponse.json(existingArtist)
    }

    // Fetch artist data from Spotify
    const spotifyArtist = await getArtist(spotifyId)
    
    if (!spotifyArtist) {
      return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
    }

    // Map and insert artist
    const artistData = mapSpotifyArtistToArtist(spotifyArtist, createdBy)
    
    const { data: newArtist, error } = await supabase
      .from('artists')
      .insert(artistData)
      .select()
      .single()

    if (error) {
      console.error('Error creating artist:', error)
      return NextResponse.json({ error: 'Failed to create artist' }, { status: 500 })
    }

    return NextResponse.json(newArtist)
  } catch (error) {
    console.error('Error in POST /api/artists:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
