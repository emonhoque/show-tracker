import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { unlinkArtistSpotify, unlinkRequestSchema } from '@/lib/artist-link-removal'

// Remove an artist's Spotify link and nothing else. Whoever may manage artists (checked here on the server, and again by the database function that
// does it on their own session). The artist, its shows, lineups, attendance, follows, stored releases and artwork stay; release tracking stops because it
// cannot exist without a Spotify profile. The request carries the Spotify ID the person saw, so a changed artist is refused.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid artist ID' }, 400)
    const body = unlinkRequestSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)

    const result = await unlinkArtistSpotify(session.supabase, id.data, body.data)
    if (!result.ok) {
      const { status, ...rest } = result
      return adminReply(rest, status)
    }
    const { ok: _ok, ...payload } = result
    void _ok
    return adminReply(payload)
  } catch (error) {
    console.error('Error in POST /api/artists/[id]/spotify/unlink:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
