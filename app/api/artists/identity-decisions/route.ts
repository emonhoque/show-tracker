import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'

// WP-02 (B-91, MIG-053): the administrator's review list of members' "this is a different artist" choices. Whoever may
// manage artists, checked on the server; the read runs on their own session through a SECURITY DEFINER function that asks
// again, so a decision record is never readable by a member by any route. Who made the choice is named to full administrators only.
const statusParam = z.enum(['open', 'confirmed_separate', 'linked', 'consolidated', 'dismissed'])

export async function GET(request: NextRequest) {
  try {
    const session = await permissionSession('artists.manage')
    if (!session.ok) return session.response
    const status = statusParam.safeParse(new URL(request.url).searchParams.get('status') ?? 'open')
    if (!status.success) return adminReply({ error: 'Unknown status' }, 400)
    const { data, error } = await session.supabase.rpc('list_artist_identity_decisions', { p_status: status.data, p_limit: 100 })
    if (error) {
      console.error('Error listing identity decisions:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not load the decisions' }, 500)
    }
    return adminReply({ decisions: Array.isArray(data) ? data : [] })
  } catch (error) {
    console.error('Error in GET /api/artists/identity-decisions:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
