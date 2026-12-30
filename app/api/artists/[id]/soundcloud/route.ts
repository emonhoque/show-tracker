import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { setArtistSoundCloud, soundcloudLinkSchema } from '@/lib/artist-soundcloud'

// FT-0124: link, change or unlink one artist's SoundCloud profile. Whoever may manage artists, checked here on the server and again
// inside the database function. It never changes the name, Spotify or Apple Music identity, artwork, release tracking or the
// internal ID. The request carries the link the administrator saw, so a changed artist is refused. SoundCloud is never requested.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid artist ID' }, 400)
    const body = soundcloudLinkSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)

    const result = await setArtistSoundCloud(session.supabase, id.data, body.data)
    if (!result.ok) {
      const { status, ...rest } = result
      return adminReply(rest, status)
    }
    const { ok: _ok, ...payload } = result
    void _ok
    return adminReply(payload)
  } catch (error) {
    console.error('Error in POST /api/artists/[id]/soundcloud:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
