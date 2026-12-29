import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { applePreviewSchema, previewAppleMusicArtist } from '@/lib/artist-link-preview'

// Who a pasted Apple Music link or artist number names, shown before anything is saved. Whoever may manage artists, like linking. Nothing
// is written. Only the number and a two-letter country read out of the pasted text go to Apple's fixed lookup (through the shared
// request budget): the pasted text itself is never requested.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid artist ID' }, 400)
    const body = applePreviewSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Paste an Apple Music artist link or ID.' }, 400)

    const result = await previewAppleMusicArtist(session.supabase, id.data, body.data.input)
    if (!result.ok) {
      const { status, ...rest } = result
      const response = adminReply(rest, status)
      if (status === 429 && result.retry_after) response.headers.set('Retry-After', String(result.retry_after))
      return response
    }
    return adminReply({ preview: result.preview, storefront: result.storefront })
  } catch (error) {
    console.error('Error in POST /api/artists/[id]/apple-music/preview:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
