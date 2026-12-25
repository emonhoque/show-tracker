import { NextRequest, NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { getActiveMember } from '@/lib/active-member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import {
  choiceRequiredBody, choiceRequiredStatus, createSpotifyIdentity, identityDecisionSchema, isAdministrator,
} from '@/lib/artist-identity-guard'
import { getArtist, isSpotifyConfigured } from '@/lib/spotify'
import { spotifyReadFailure } from '@/lib/artist-spotify'
import { showsBilledOn } from '@/lib/artist-identity-match'
import { searchQueryParam } from '@/lib/api-schemas'
import {
  ARTIST_IDENTITY_COLUMNS, entityWriteError, isSpotifyImageUrl, spotifyArtistUrl,
} from '@/lib/entities'
import { artistCreateSchema } from '@/lib/entity-schemas'
import { signInNotChecked } from '@/lib/auth/refusal'

// Artist identities for the show editor's selector (DEC-137). Reads run on the member's session: members read every
// identity. Creating an identity WITHOUT a Spotify profile also runs on the member's session (RLS requires is_active
// false). Creating one WITH a Spotify profile goes through the identity guard (WP-02, B-91): the database no longer lets
// a member write a Spotify id, so after the session check the creation uses the secret-key client, and a same-name artist
// without a Spotify profile makes the server answer 409 `choice_required` first. Creating never starts tracking.

/** `%`, `_` and `\` are literal in a member's search, not LIKE wildcards. */
const likePattern = (query: string) => `%${query.replace(/[\\%_]/g, (c) => '\\' + c)}%`

export const GET = memberGet(async ({ supabase }, request: NextRequest) => {
  try {
    const parsed = searchQueryParam.safeParse(new URL(request.url).searchParams.get('q'))
    if (!parsed.success) return NextResponse.json({ error: 'Query parameter is required' }, { status: 400 })

    const { data, error } = await supabase
      .from('artists')
      .select(`${ARTIST_IDENTITY_COLUMNS}, show_lineup(show_id)`)
      .ilike('artist_name', likePattern(parsed.data))
      .order('artist_name', { ascending: true })
      .limit(20)
    if (error) {
      console.error('Error searching artist identities:', error)
      return NextResponse.json({ error: 'Search failed' }, { status: 500 })
    }
    const artists = ((data ?? []) as unknown as Array<Record<string, unknown>>).map(({ show_lineup, ...artist }) => ({
      ...artist,
      lineup_count: Array.isArray(show_lineup) ? showsBilledOn(show_lineup) : 0,
    }))
    return NextResponse.json({ artists })
  } catch (error) {
    console.error('Error in GET /api/artists/identities:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

const identityCreateSchema = artistCreateSchema.extend({ decision: identityDecisionSchema.optional() })

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = identityCreateSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    const { artist_name, disambiguation, spotify_id, image_url, decision } = parsed.data

    if (spotify_id) {
      // One identity per Spotify artist: return the existing identity rather than creating a duplicate. Never asks.
      const { data: existing, error: existingError } = await supabase
        .from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('spotify_id', spotify_id).maybeSingle()
      if (existingError) {
        console.error('Error reading artist identity:', existingError)
        return NextResponse.json({ error: 'Could not create the artist' }, { status: 500 })
      }
      if (existing) return NextResponse.json({ artist: existing, existing: true })
      let spotifyImage: string | null = null
      if (isSpotifyConfigured) {
        let found
        try { found = await getArtist(spotify_id) } catch (error) {
          // "No such artist" is not "Spotify cannot be reached" (DR-504).
          const failure = spotifyReadFailure(error)
          return NextResponse.json({ error: failure.error }, { status: failure.status })
        }
        const image = found.images?.[0]?.url
        spotifyImage = isSpotifyImageUrl(image) ? image : null
      }

      const catalog = createSupabaseAdminClient({ auditActorId: user.id })
      const role = (await isAdministrator(catalog, user.id)) ? 'administrator' : 'member'
      const result = await createSpotifyIdentity<Record<string, unknown>>({
        userClient: supabase, catalog, userId: user.id, role, decision, select: ARTIST_IDENTITY_COLUMNS,
        row: { artist_name, disambiguation, spotify_id, spotify_url: spotifyArtistUrl(spotify_id), image_url: image_url ?? spotifyImage, is_active: false },
      })
      if (result.kind === 'choice_required') return NextResponse.json(choiceRequiredBody(result.candidates, role), { status: choiceRequiredStatus })
      if (result.kind === 'forbidden') return NextResponse.json({ error: 'Only administrators can link an artist to a Spotify profile.' }, { status: 403 })
      if (result.kind === 'failed') {
        if (result.error.code === '23505') return NextResponse.json({ error: 'Another artist already uses that Spotify profile.' }, { status: 409 })
        const mapped = entityWriteError(result.error)
        if (mapped.status === 500) console.error('Error creating artist identity:', result.error)
        return NextResponse.json({ error: mapped.message }, { status: mapped.status })
      }
      if (result.kind === 'linked') return NextResponse.json({ artist: result.artist, existing: true, linked: true })
      return NextResponse.json({ artist: result.artist, existing: false }, { status: 201 })
    }

    const { data, error } = await supabase
      .from('artists')
      .insert({ artist_name, disambiguation, spotify_id: null, spotify_url: null, image_url, is_active: false })
      .select(ARTIST_IDENTITY_COLUMNS)
      .single()
    if (error) {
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
