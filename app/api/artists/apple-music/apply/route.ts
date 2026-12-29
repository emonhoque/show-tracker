import { NextRequest } from 'next/server'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { appleApplySchema, applyAppleMusicMatches } from '@/lib/artist-apple-music'

// MAINT-20 (20D): apply the matches an administrator approved in bulk matching. Whoever may manage artists. At most 50 artists a
// request. The database links only artists that are still unlinked and identifiers no other artist holds; each item comes
// back with its own result (linked, stale, conflict, invalid or not found), so nothing is reported as saved unless it was.
// It never replaces or unlinks, and it changes no other artist field.
export async function POST(request: NextRequest) {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const body = appleApplySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)

    const result = await applyAppleMusicMatches(session.supabase, body.data.items)
    if (!result.ok) return adminReply({ error: result.error }, result.status)
    return adminReply({ results: result.results })
  } catch (error) {
    console.error('Error in POST /api/artists/apple-music/apply:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
