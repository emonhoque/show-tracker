import { NextRequest } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { ARTIST_IDENTITY_COLUMNS } from '@/lib/entities'

// FT-0383: mark an artist as having no Spotify (MIG-141), Apple Music or SoundCloud profile, or take the mark back. Whoever may manage artists, checked here
// and again inside the database function, which refuses to mark an artist that has a link for that service.
const bodySchema = z.strictObject({ platform: z.enum(['spotify', 'apple', 'soundcloud']), absent: z.boolean() })

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid artist ID' }, 400)
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Invalid request' }, 400)

    const { data, error } = await session.supabase.rpc('set_artist_platform_absent', {
      p_artist_id: id.data, p_platform: body.data.platform, p_absent: body.data.absent,
    })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to mark an artist.' }, 403)
      console.error('Error marking an artist:', error.code ?? 'unknown')
      return adminReply({ error: 'Could not save that. Try again.' }, 500)
    }
    const status = (data as { status?: string } | null)?.status
    if (status === 'not_found') return adminReply({ error: 'Artist not found.' }, 404)
    if (status === 'linked') return adminReply({ error: 'This artist has a link for that service now. Reload and check it.' }, 409)
    if (status !== 'saved') return adminReply({ error: 'Could not save that. Try again.' }, 500)

    const { data: artist, error: readError } = await session.supabase.from('artists').select(ARTIST_IDENTITY_COLUMNS).eq('id', id.data).maybeSingle()
    if (readError || !artist) return adminReply({ error: 'The mark was saved but the artist could not be read back. Reload the page.' }, 500)
    return adminReply({ artist })
  } catch (error) {
    console.error('Error in POST /api/artists/[id]/not-on:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
