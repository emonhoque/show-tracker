import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { artistSpotifyProfile, linkArtistToSpotify, linkRequestSchema } from '@/lib/artist-spotify'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

// An artist's Spotify profile. Any signed-in member may see which Spotify profile an artist is linked to (GET), and may link
// an artist or replace its profile (POST; V2.1 acceptance, MIG-081). The write runs on the member's OWN session, so row level
// security, the column grants and the database guard decide, and the audit trigger on `artists` records who changed it.
// The checks that protect everyone are server-side: a profile already used by another artist is refused (and that artist is
// named), a stale view of the artist is refused, and nothing here changes the name, the note, the internal ID or release
// tracking, or replaces an uploaded image unless the request says so.
const reply = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return reply({ error: 'Invalid artist ID' }, 400)
    const result = await artistSpotifyProfile(supabase, id.data)
    if (!result.ok) {
      const { status, ...rest } = result
      return reply(rest, status)
    }
    const { ok: _ok, ...payload } = result
    void _ok
    return reply(payload)
  } catch (error) {
    console.error('Error in GET /api/artists/[id]/spotify:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Internal server error' }, 500)
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? reply({ error: 'Unauthorized' }, 401)
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return reply({ error: 'Invalid artist ID' }, 400)
    const body = linkRequestSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return reply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)

    const result = await linkArtistToSpotify(supabase, id.data, body.data)
    if (!result.ok) {
      const { status, ...rest } = result
      return reply(rest, status)
    }
    const { ok: _ok, ...payload } = result
    void _ok
    return reply(payload)
  } catch (error) {
    console.error('Error in POST /api/artists/[id]/spotify:', (error as { code?: string })?.code ?? 'unexpected')
    return reply({ error: 'Internal server error' }, 500)
  }
}
