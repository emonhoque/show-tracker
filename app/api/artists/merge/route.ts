import { NextRequest } from 'next/server'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { queryObject } from '@/lib/admin-directories'
import { MERGE_MESSAGES, artistMergeBody, artistMergePreviewQuery } from '@/lib/artist-merge'

// FT-0138: manual artist consolidation. Whoever may merge artists, checked here and again inside both database functions
// (MIG 20261222110000), which run on that person's own session.
//   GET ?source_id&target_id   the dependency preview: what moves, what overlaps, what blocks, and a digest of what was shown
//   POST { source_id, target_id, digest, resolution }  merge the source INTO the target in one transaction
// The merge is refused (nothing changes) when the preview is stale, a show lists both artists, a secret achievement is tied to a
// profile that would be dropped, or two different profiles have no explicit choice. It is never run automatically.

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession('artists.merge')
    if (!session.ok) return session.response
    const query = artistMergePreviewQuery.safeParse(queryObject(new URL(request.url).searchParams))
    if (!query.success) return adminReply({ error: 'Choose two artists to merge.' }, 400)
    if (query.data.source_id === query.data.target_id) return adminReply({ error: 'Choose two different artists.' }, 400)
    const { data, error } = await session.supabase.rpc('admin_artist_merge_preview', { p_source: query.data.source_id, p_target: query.data.target_id })
    if (error) return failure(error)
    const plan = data as { status: string }
    if (plan.status === 'not_found') return adminReply({ error: MERGE_MESSAGES.notFound }, 404)
    if (plan.status !== 'ready') return adminReply({ error: 'Choose two different artists.' }, 400)
    return adminReply(plan)
  } catch (error) {
    console.error('Error in GET /api/artists/merge:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await permissionSession('artists.merge')
    if (!session.ok) return session.response
    const body = artistMergeBody.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose two artists to merge.' }, 400)
    if (body.data.source_id === body.data.target_id) return adminReply({ error: 'Choose two different artists.' }, 400)
    const { data, error } = await session.supabase.rpc('admin_merge_artists', {
      p_source: body.data.source_id, p_target: body.data.target_id, p_expected: body.data.digest, p_resolution: body.data.resolution,
    })
    if (error) return failure(error)
    const result = data as { status: string; reason?: string; field?: string }
    switch (result.status) {
      case 'merged': return adminReply(result)
      case 'not_found': return adminReply({ error: MERGE_MESSAGES.notFound }, 404)
      case 'stale': return adminReply({ error: MERGE_MESSAGES.stale, status: 'stale' }, 409)
      case 'unresolved': return adminReply({ error: MERGE_MESSAGES.unresolved, status: 'unresolved', field: result.field }, 409)
      case 'blocked': return adminReply({
        error: result.reason === 'secret_achievement' ? MERGE_MESSAGES.secretAchievement : result.reason === 'profile_needed' ? MERGE_MESSAGES.profileNeeded : MERGE_MESSAGES.sharedShows, status: 'blocked', reason: result.reason,
      }, 409)
      default: return adminReply({ error: 'Choose two different artists.' }, 400)
    }
  } catch (error) {
    console.error('Error in POST /api/artists/merge:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

function failure(error: { code?: string }) {
  if (error.code === '42501') return adminReply({ error: MERGE_MESSAGES.forbidden }, 403)
  if (error.code === '22023') return adminReply({ error: 'Invalid request' }, 400)
  console.error('Error merging artists:', error.code ?? 'unexpected')
  return adminReply({ error: MERGE_MESSAGES.failed }, 500)
}
