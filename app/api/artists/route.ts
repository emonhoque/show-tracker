import { NextRequest, NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { getActiveMember } from '@/lib/active-member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getArtist, mapSpotifyArtistToArtist, isSpotifyConfigured } from '@/lib/spotify'
import { spotifyIdParam } from '@/lib/api-schemas'
import { entityWriteError, isSpotifyArtistId } from '@/lib/entities'
import { spotifyReadFailure } from '@/lib/artist-spotify'
import {
  choiceRequiredBody, choiceRequiredStatus, createSpotifyIdentity, identityDecisionSchema, isAdministrator, startTracking,
} from '@/lib/artist-identity-guard'
import { signInNotChecked } from '@/lib/auth/refusal'

// The Music page's tracked artists (DEC-137): identity and tracking are separate. Every artist identity is readable by
// members; this route lists and starts tracking. Tracking writes `is_active`, which members cannot set on an existing
// identity. So starting to track keeps the secret-key client after the session check (retained elevation, E3). Listing
// uses the member's session.
//
// WP-02 (B-91): creating a NEW identity from a Spotify profile goes through the identity guard. A same-name artist with
// no Spotify profile makes the server answer 409 `choice_required` and create nothing; the person chooses "different
// artist" (recorded, reviewed by an administrator) or, for an administrator only, links the profile to that artist.

export const GET = memberGet(async ({ supabase }) => {
  try {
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
})

export async function POST(request: NextRequest) {
  try {
    const { supabase: userClient, user } = await getActiveMember()
    if (!user) {
      return signInNotChecked(userClient) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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
    // never a second one, so its shows, releases and history stay together. Exact reuse never asks.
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
      const { artist: tracked, error: trackError } = await startTracking(catalog, existingArtist.id)
      if (trackError || !tracked) {
        console.error('Error tracking artist:', trackError)
        return NextResponse.json({ error: 'Could not add artist' }, { status: 500 })
      }
      return NextResponse.json(tracked)
    }

    // Fetch artist data from Spotify. "No such artist" is not "Spotify cannot be reached".
    let spotifyArtist
    try { spotifyArtist = await getArtist(spotifyId) } catch (error) {
      const failure = spotifyReadFailure(error)
      return NextResponse.json({ error: failure.error }, { status: failure.status })
    }

    // The choice the person made in the dialog, if any. A malformed decision is a bad request, never ignored.
    const parsedDecision = body?.decision === undefined ? { success: true as const, data: undefined } : identityDecisionSchema.safeParse(body.decision)
    if (!parsedDecision.success) return NextResponse.json({ error: 'Invalid choice' }, { status: 400 })

    const role = (await isAdministrator(catalog, user.id)) ? 'administrator' : 'member'
    const mapped = mapSpotifyArtistToArtist(spotifyArtist, createdBy ?? undefined)
    const result = await createSpotifyIdentity<Record<string, unknown>>({
      userClient, catalog, userId: user.id, role, decision: parsedDecision.data, select: '*',
      row: { ...mapped, spotify_id: mapped.spotify_id, spotify_url: mapped.spotify_url },
    })

    if (result.kind === 'choice_required') return NextResponse.json(choiceRequiredBody(result.candidates, role), { status: choiceRequiredStatus })
    if (result.kind === 'forbidden') return NextResponse.json({ error: 'Only administrators can link an artist to a Spotify profile.' }, { status: 403 })
    if (result.kind === 'failed') {
      const mapped = entityWriteError(result.error)
      if (mapped.status === 429 || mapped.status === 503) return NextResponse.json({ error: mapped.message }, { status: mapped.status })
      console.error('Error creating artist:', result.error)
      return NextResponse.json({ error: 'Could not create artist' }, { status: 500 })
    }
    if (result.kind === 'linked') {
      // The existing manual artist now carries the Spotify profile; this request also tracks it.
      const { artist: tracked, error: trackError } = await startTracking(catalog, result.artist.id as string)
      if (trackError || !tracked) {
        console.error('Error tracking linked artist:', trackError)
        return NextResponse.json({ error: 'Could not add artist' }, { status: 500 })
      }
      return NextResponse.json(tracked)
    }
    return NextResponse.json(result.artist)
  } catch (error) {
    console.error('Error in POST /api/artists:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
