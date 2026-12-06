import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { searchQueryParam } from '@/lib/api-schemas'
import {
  ARTIST_IDENTITY_COLUMNS, artistCreateSchema, entityWriteError, isSpotifyImageUrl, spotifyArtistUrl,
} from '@/lib/entities'

// Artist identities for the show editor's selector (DEC-137). Everything runs on the member's session: members read
// every identity and create untracked ones (RLS requires is_active false). Creating never starts tracking.

/** `%`, `_` and `\` are literal in a member's search, not LIKE wildcards. */
const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, (c) => '\\' + c)}%`

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = searchQueryParam.safeParse(new URL(request.url).searchParams.get('q'))
    if (!parsed.success) return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })

    const { data, error } = await supabase
      .from('artists')
      .select(`${ARTIST_IDENTITY_COLUMNS}, show_lineup(count)`)
      .ilike('artist_name', likePattern(parsed.data))
      .order('artist_name', { ascending: true })
      .limit(20)
    if (error) {
      console.error('Error searching artist identities:', error)
      return NextResponse.json({ error: 'Search failed' }, { status: 500 })
    }
    const artists = ((data ?? []) as unknown as Array<Record<string, unknown>>).map(({ show_lineup, ...artist }) => ({
      ...artist,
      lineup_count: Array.isArray(show_lineup) ? Number((show_lineup[0] as { count?: number } | undefined)?.count ?? 0) : 0,
    }))
    return NextResponse.json({ artists })
  } catch (error) {
    console.error('Error in GET /api/artists/identities:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = artistCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    const { artist_name, disambiguation, spotify_id, image_url } = parsed.data

    let spotifyImage: string | null = null
    if (spotify_id) {
      // One identity per Spotify artist: return the existing identity rather than creating a duplicate.
      const { data: existing, error: existingError } = await supabase
        .from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('spotify_id', spotify_id).maybeSingle()
      if (existingError) {
        console.error('Error reading artist identity:', existingError)
        return NextResponse.json({ error: 'Could not create the artist' }, { status: 500 })
      }
      if (existing) return NextResponse.json({ artist: existing, existing: true })
      if (isSpotifyConfigured) {
        const found = await getArtist(spotify_id).catch(() => null)
        if (!found) return NextResponse.json({ error: 'Spotify has no artist with that ID.' }, { status: 400 })
        const image = found.images?.[0]?.url
        spotifyImage = isSpotifyImageUrl(image) ? image : null
      }
    }

    const { data, error } = await supabase
      .from('artists')
      .insert({
        artist_name,
        disambiguation,
        spotify_id,
        spotify_url: spotify_id ? spotifyArtistUrl(spotify_id) : null,
        image_url: image_url ?? spotifyImage,
        is_active: false,
      })
      .select(ARTIST_IDENTITY_COLUMNS)
      .single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Another artist already uses that Spotify profile.' }, { status: 409 })
      const mapped = entityWriteError(error)
      if (mapped.status === 500) console.error('Error creating artist identity:', error)
      return NextResponse.json({ error: mapped.message }, { status: mapped.status })
    }
    return NextResponse.json({ artist: data, existing: false }, { status: 201 })
  } catch (error) {
    console.error('Error in POST /api/artists/identities:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
