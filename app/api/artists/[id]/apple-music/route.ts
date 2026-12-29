import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { appleLinkSchema, setArtistAppleMusic } from '@/lib/artist-apple-music'

// MAINT-20 (20C): link, change or unlink one artist's Apple Music profile. Whoever may manage artists, checked here on the server
// and again inside the database function. It never changes the name, Spotify identity, artwork, release tracking or the
// internal ID. The request carries the Apple Music identifier the administrator saw, so a changed artist is refused, and
// a chosen or pasted identifier is verified against Apple's fixed lookup endpoint before it is stored.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid artist ID' }, 400)
    const body = appleLinkSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)

    const result = await setArtistAppleMusic(session.supabase, id.data, body.data)
    if (!result.ok) {
      const { status, ...rest } = result
      const response = adminReply(rest, status)
      if (status === 429 && result.retry_after) response.headers.set('Retry-After', String(result.retry_after))
      return response
    }
    const { ok: _ok, ...payload } = result
    void _ok
    return adminReply(payload)
  } catch (error) {
    console.error('Error in POST /api/artists/[id]/apple-music:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
