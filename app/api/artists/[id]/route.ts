import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { ARTIST_IDENTITY_COLUMNS, artistPatchSchema, entityWriteError, spotifyArtistUrl } from '@/lib/entities'
import { billingBreakdown, entityShowStats } from '@/lib/entity-stats'
import { SHOW_WITH_MEMBER_DATA, shapeShows } from '@/lib/show-read'

/** The artist page shows releases from this many weeks back (the Music page window, P6-11). */
const ARTIST_RELEASE_WEEKS = 13
/** Bounded read: an artist page lists at most this many shows. */
const MAX_SHOWS = 500

// One artist identity (DEC-137). Members edit identities through their own session (RLS and column grants decide);
// deleting is administrator-only and only for an identity nothing references, decided by public.delete_unused_artist
// in the database, never by this route.

async function readId(params: Promise<{ id: string }>) {
  const parsed = uuidParam.safeParse((await params).id)
  return parsed.success ? parsed.data : null
}

/**
 * The artist page (/artists/[uuid]): the identity, its shows with the member's own data, community and personal
 * statistics over those shows, billing counts and the recent releases. Everything is read through the member's session.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })

    const { data: artist, error } = await supabase.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', id).maybeSingle()
    if (error) {
      console.error('Error reading artist:', error)
      return NextResponse.json({ error: 'Failed to fetch artist' }, { status: 500 })
    }
    if (!artist) return NextResponse.json({ error: 'Artist not found' }, { status: 404 })

    const { data: lineup, error: lineupError } = await supabase
      .from('show_lineup').select('show_id, billing').eq('artist_id', id).limit(MAX_SHOWS * 2)
    if (lineupError) {
      console.error('Error reading lineups:', lineupError)
      return NextResponse.json({ error: 'Failed to fetch artist shows' }, { status: 500 })
    }
    const showIds = [...new Set((lineup ?? []).map((row) => row.show_id as string))].slice(0, MAX_SHOWS)

    let rows: Array<Record<string, unknown>> = []
    if (showIds.length > 0) {
      const { data, error: showsError } = await supabase
        .from('shows')
        .select(SHOW_WITH_MEMBER_DATA)
        .eq('show_ticket_private.user_id', user.id)
        .in('id', showIds)
        .order('date_time', { ascending: true })
        .order('id', { ascending: true })
      if (showsError) {
        console.error('Error reading artist shows:', showsError)
        return NextResponse.json({ error: 'Failed to fetch artist shows' }, { status: 500 })
      }
      rows = (data ?? []) as unknown as Array<Record<string, unknown>>
    }

    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - ARTIST_RELEASE_WEEKS * 7)
    const { data: releases, error: releasesError } = await supabase
      .from('releases')
      .select('*')
      .eq('artist_id', id)
      .gte('release_date', cutoff.toISOString().slice(0, 10))
      .order('release_date', { ascending: false })
      .order('id', { ascending: true })
      .limit(50)
    if (releasesError) console.error('Error reading artist releases:', releasesError)

    const stats = entityShowStats(rows as unknown as Parameters<typeof entityShowStats>[0], user.id)
    const shows = await shapeShows(supabase, rows as unknown as Parameters<typeof shapeShows>[1], user.id)
    return NextResponse.json({
      artist,
      stats,
      billing: billingBreakdown((lineup ?? []).filter((row) => showIds.includes(row.show_id as string)) as Array<{ show_id: string; billing: string | null }>),
      shows,
      releases: releases ?? [],
      releasesUnavailable: Boolean(releasesError),
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/artists/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })

    const parsed = artistPatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    const patch: Record<string, string | null> = { ...parsed.data }

    if ('spotify_id' in parsed.data) {
      const spotifyId = parsed.data.spotify_id ?? null
      patch.spotify_url = spotifyId ? spotifyArtistUrl(spotifyId) : null
      if (spotifyId && isSpotifyConfigured) {
        // Link only to an artist Spotify confirms exists.
        const found = await getArtist(spotifyId).catch(() => null)
        if (!found) return NextResponse.json({ error: 'Spotify has no artist with that ID.' }, { status: 400 })
      }
    }

    const { data, error } = await supabase
      .from('artists')
      .update(patch)
      .eq('id', id)
      .select(ARTIST_IDENTITY_COLUMNS)
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Another artist already uses that Spotify profile.' }, { status: 409 })
      if (error.code === '23514') return NextResponse.json({ error: 'A tracked artist needs a Spotify profile. Stop tracking it first.' }, { status: 400 })
      const mapped = entityWriteError(error)
      if (mapped.status === 500) console.error('Error updating artist:', error)
      return NextResponse.json({ error: mapped.message }, { status: mapped.status })
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
    return NextResponse.json({ artist: data[0] })
  } catch (error) {
    console.error('Error in PATCH /api/artists/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })

    const { error } = await supabase.rpc('delete_unused_artist', { p_artist_id: id })
    if (error) {
      const mapped = entityWriteError(error)
      if (mapped.status === 500) console.error('Error deleting artist:', error)
      return NextResponse.json({ error: mapped.message }, { status: mapped.status })
    }
    return NextResponse.json({ message: 'Artist deleted' })
  } catch (error) {
    console.error('Error in DELETE /api/artists/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
