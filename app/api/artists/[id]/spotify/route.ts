import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { linkArtistToSpotify, linkRequestSchema } from '@/lib/artist-spotify'

// MAINT-18 (18C, decision 8): link an existing artist to a Spotify profile, or refresh a linked artist's Spotify
// details. Administrators only, checked here on the server. It never changes the name, disambiguation, the internal ID
// or release tracking, and never replaces an uploaded image unless the request says so.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid artist ID' }, 400)
    const body = linkRequestSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)

    const result = await linkArtistToSpotify(session.supabase, id.data, body.data)
    if (!result.ok) {
      const { status, ...rest } = result
      return adminReply(rest, status)
    }
    const { ok: _ok, ...payload } = result
    void _ok
    return adminReply(payload)
  } catch (error) {
    console.error('Error in POST /api/artists/[id]/spotify:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
