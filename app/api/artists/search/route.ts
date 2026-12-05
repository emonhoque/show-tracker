import { NextRequest, NextResponse } from 'next/server'
import { searchArtists, isSpotifyConfigured } from '@/lib/spotify'
import { searchQueryParam } from '@/lib/api-schemas'

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url)
    const parsedQuery = searchQueryParam.safeParse(searchParams.get('q'))

    if (!parsedQuery.success) {
      return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })
    }
    const query = parsedQuery.data

    // Check if Spotify is configured
    if (!isSpotifyConfigured) {
      console.error('Artist search unavailable: Spotify credentials are not configured')
      return NextResponse.json({ error: 'Artist search is unavailable right now' }, { status: 503 })
    }

    // Search for artists using the existing function
    const artists = await searchArtists(query, 10)
    
    return NextResponse.json({
      artists: artists || []
    })
  } catch (error) {
    console.error('Search error:', error)
    // Upstream error text can name services or configuration, so it stays in the server log.
    return NextResponse.json({ error: 'Artist search failed' }, { status: 500 })
  }
}