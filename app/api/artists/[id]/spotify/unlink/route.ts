import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { unlinkArtistSpotify, unlinkRequestSchema } from '@/lib/artist-link-removal'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

// Remove an artist's Spotify link and nothing else. Administrators only (checked here on the server; the database also refuses a
// member clearing a Spotify identity). The artist, its shows, lineups, attendance, follows, stored releases and artwork stay;
// release tracking stops because it cannot exist without a Spotify profile. The request carries the Spotify ID the administrator
// saw, so a changed artist is refused. The write uses the secret-key client for the one column an administrator's session cannot
// write (is_active), with the administrator named as the actor in the audit log.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid artist ID' }, 400)
    const body = unlinkRequestSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)

    const result = await unlinkArtistSpotify(session.supabase, createSupabaseAdminClient({ auditActorId: session.userId }), id.data, body.data)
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
