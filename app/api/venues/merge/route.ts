import { NextRequest } from 'next/server'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { mergeBody } from '@/lib/admin-directories'

// MAINT-22 (22B, B6): controlled venue consolidation. For whoever may merge venues, checked here and inside public.merge_venues
// (MIG-162). The body names the source (removed), the destination (kept) and the number of shows the person saw in
// the preview; if that number changed meanwhile nothing happens (409). Everything happens in one transaction: the shows
// move (their own venue and city text is kept), the alternative names move, old links of the source open the
// destination, the source is deleted, and the audit log records one event. Never called automatically.

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  try {
    const session = await permissionSession('venues.merge')
    if (!session.ok) return session.response
    const body = mergeBody.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose two venues to merge.' }, 400)
    if (body.data.source_id === body.data.target_id) return adminReply({ error: 'Choose two different venues.' }, 400)
    const { data, error } = await session.supabase.rpc('merge_venues', {
      p_source: body.data.source_id, p_target: body.data.target_id, p_expected_shows: body.data.expected_shows,
    })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to merge venues.' }, 403)
      console.error('Error merging venues:', error.code ?? 'unexpected')
      return adminReply({ error: 'The venues could not be merged. Nothing was changed.' }, 500)
    }
    const result = data as { status: string; show_count?: number; source?: { region: string | null; country: string | null }; target?: { region: string | null; country: string | null } }
    if (result.status === 'not_found') return adminReply({ error: 'One of the venues no longer exists. Nothing was changed.' }, 404)
    if (result.status === 'stale') {
      return adminReply({ error: 'The venue’s shows changed since the preview. Review the merge again.', show_count: result.show_count }, 409)
    }
    if (result.status === 'region_conflict') {
      const label = (place?: { region: string | null; country: string | null }) => [place?.region, place?.country].filter(Boolean).join(', ') || 'not set'
      return adminReply({ error: `The two venues have different regions (${label(result.source)} and ${label(result.target)}). Edit the venue you are keeping so its region is right, then merge again. Nothing was changed.` }, 409)
    }
    if (result.status === 'zone_conflict') {
      return adminReply({ error: 'The two venues are on different clocks, so the merge would move the times of these shows. First give the venue you are removing the time zone of the one you keep, then merge again. Nothing was changed.' }, 409)
    }
    if (result.status !== 'merged') return adminReply({ error: 'Choose two different venues.' }, 400)
    return adminReply(result)
  } catch (error) {
    console.error('Error in POST /api/venues/merge:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
