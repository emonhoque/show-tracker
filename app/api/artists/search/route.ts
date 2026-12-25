import { NextRequest, NextResponse } from 'next/server'
import { searchArtists, isSpotifyConfigured } from '@/lib/spotify'
import { searchQueryParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { lookalikesFor, readUnlinkedArtists } from '@/lib/unlinked-lookalikes'
import { signInNotChecked } from '@/lib/auth/refusal'

/**
 * Spotify artist search for members (Add Show, tracking) and, from MAINT-18, the shared Spotify picker. Additive
 * behaviour: an optional `limit` (1 to 10, default 10), a `show_tracker` association for each result (the artist
 * identity already holding that Spotify ID, or null), a `possible_existing` hint (B-91: unlinked artists with a similar name), and a distinct 429 with `retry_after` so callers can pause.
 */
export async function GET(request: NextRequest) {
  try {
    // Members only: the route spends the application's Spotify quota. (The proxy also requires a session.)
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const parsedQuery = searchQueryParam.safeParse(searchParams.get('q'))

    if (!parsedQuery.success) {
      return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })
    }
    const query = parsedQuery.data
    const rawLimit = searchParams.get('limit')
    const limit = rawLimit === null ? 10 : Number(rawLimit)
    if (!Number.isInteger(limit) || limit < 1 || limit > 10) {
      return NextResponse.json({ error: 'Limit must be a whole number from 1 to 10' }, { status: 400 })
    }

    // Check if Spotify is configured
    if (!isSpotifyConfigured) {
      console.error('Artist search unavailable: Spotify credentials are not configured')
      return NextResponse.json({ error: 'Artist search is unavailable right now' }, { status: 503 })
    }

    // Search for artists using the existing function
    const artists = (await searchArtists(query, limit, AbortSignal.timeout(8000))) ?? []

    // Which results already belong to a Show Tracker artist. A failed lookup only hides the hint.
    const held = new Map<string, { id: string; artist_name: string; is_active: boolean | null }>()
    const ids = artists.map((artist) => artist.id).filter((id): id is string => typeof id === 'string')
    if (ids.length) {
      const { data, error } = await supabase.from('artists').select('id, artist_name, is_active, spotify_id').in('spotify_id', ids)
      if (error) console.error('Error reading Spotify associations:', error.code ?? 'unexpected')
      for (const row of (data ?? []) as Array<{ id: string; artist_name: string; is_active: boolean | null; spotify_id: string }>) {
        held.set(row.spotify_id, { id: row.id, artist_name: row.artist_name, is_active: row.is_active })
      }
    }

    // B-91 hint: an unlinked artist with a similar name, for results that no artist holds yet. Informational only.
    const open = artists.filter((artist) => !held.has(artist.id))
    const unlinked = open.length ? await readUnlinkedArtists(supabase) : []

    return NextResponse.json({
      artists: artists.map((artist) => ({ ...artist, show_tracker: held.get(artist.id) ?? null, possible_existing: held.has(artist.id) ? [] : lookalikesFor(unlinked, artist.name) })),
    })
  } catch (error) {
    const { status, retryAfter } = error as { status?: number; retryAfter?: number }
    if (status === 429) {
      return NextResponse.json({ error: 'Spotify is busy. Try again in a moment.', retry_after: retryAfter ?? null }, {
        status: 429,
        headers: retryAfter ? { 'Retry-After': String(retryAfter) } : undefined,
      })
    }
    console.error('Search error:', error)
    // Upstream error text can name services or configuration, so it stays in the server log.
    return NextResponse.json({ error: 'Artist search failed' }, { status: 500 })
  }
}
