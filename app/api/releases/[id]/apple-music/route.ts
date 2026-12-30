import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { releaseLinkSchema, setReleaseAppleMusic } from '@/lib/release-apple-music.server'

// MAINT-21 (21E): link, change or unlink one release's Apple Music release, or switch automatic searching for it.
// Whoever may manage releases, checked here and again inside the database functions, which also compare against the link the
// person saw (a changed release is refused, never overwritten) and record the change in the audit log. A chosen or
// pasted identifier is verified against Apple's fixed lookup endpoint first; a failure changes nothing. Spotify fields,
// artwork and the release's identity are never touched.
// The release's directory row and the directory counts, read back after a change.
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('releases.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid release ID' }, 400)
    const { data, error } = await session.supabase.rpc('admin_release_apple_music', { p_filter: { release_id: id.data, limit: 1 } })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to manage releases.' }, 403)
      console.error('Error reading the release:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not read the release. Try again.' }, 500)
    }
    const result = data as { releases?: unknown[]; counts?: unknown } | null
    if (!result?.releases?.[0]) return adminReply({ error: 'Release not found.' }, 404)
    return adminReply({ release: result.releases[0], counts: result.counts })
  } catch (error) {
    console.error('Error in GET /api/releases/[id]/apple-music:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('releases.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid release ID' }, 400)
    const body = releaseLinkSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Invalid request' }, 400)

    const result = await setReleaseAppleMusic(session.supabase, id.data, body.data)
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
    console.error('Error in POST /api/releases/[id]/apple-music:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
