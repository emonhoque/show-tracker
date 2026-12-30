import { NextRequest } from 'next/server'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { queryObject } from '@/lib/admin-directories'
import { RECYCLING_MESSAGES, recyclingAction, recyclingListQuery } from '@/lib/show-recycling'

// FT-0304 / FT-0310: the show recycling bin. For whoever may recycle shows, checked here and again inside every
// database function (MIG-164), which run on the person's own session. Deleting for good is for full administrators only.
//   GET                                  one page of recycled shows (q, offset, limit)
//   POST { action: 'preview', ids }      what the shows hold, before they are moved (also reports shows no longer available)
//   POST { action: 'recycle', ids, note? } move shows to the bin; one transaction, all or none (bulk deletion uses this too)
//   POST { action: 'restore', ids }      put recycled shows back exactly as they were
//   POST { action: 'purge', ids, confirm: 'DELETE' }  delete recycled shows for good; only a show already in the bin
// A show that changed since the person reviewed it answers 409 and nothing is changed.

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession('shows.recycle')
    if (!session.ok) return session.response
    const parsed = recyclingListQuery.safeParse(queryObject(new URL(request.url).searchParams))
    if (!parsed.success) return adminReply({ error: 'Invalid request' }, 400)
    const { data, error } = await session.supabase.rpc('admin_recycled_shows', { p: parsed.data })
    if (error) return failure(error, 'Could not load the recycling bin')
    return adminReply(data)
  } catch (error) {
    console.error('Error in GET /api/shows/recycling:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await permissionSession('shows.recycle')
    if (!session.ok) return session.response
    const body = recyclingAction.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)
    const action = body.data
    if (action.action === 'purge' && !session.access.administrator) return adminReply({ error: RECYCLING_MESSAGES.purge }, 403)

    if (action.action === 'preview') {
      const { data, error } = await session.supabase.rpc('admin_show_recycle_preview', { p_ids: action.ids })
      if (error) return failure(error, 'Could not load the shows')
      return adminReply(data)
    }

    const rpc = action.action === 'recycle'
      ? session.supabase.rpc('recycle_shows', { p_ids: action.ids, p_note: action.note ?? null })
      : action.action === 'restore'
        ? session.supabase.rpc('restore_recycled_shows', { p_ids: action.ids })
        : session.supabase.rpc('purge_recycled_shows', { p_ids: action.ids })
    const { data, error } = await rpc
    if (error) return failure(error, RECYCLING_MESSAGES.failed)
    const result = data as { status: string }
    if (result.status === 'stale') return adminReply({ error: RECYCLING_MESSAGES.stale, ...result }, 409)
    return adminReply(result)
  } catch (error) {
    console.error('Error in POST /api/shows/recycling:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}

function failure(error: { code?: string }, message: string) {
  if (error.code === '42501') return adminReply({ error: RECYCLING_MESSAGES.forbidden }, 403)
  if (error.code === '22023') return adminReply({ error: 'Invalid request' }, 400)
  console.error('Error in the recycling bin:', error.code ?? 'unexpected')
  return adminReply({ error: message }, 500)
}
