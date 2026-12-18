import { NextRequest } from 'next/server'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { DELIVERY_PAGE_SIZE, deliveryQuerySchema, parseDeliveries } from '@/lib/discord-admin'
import { discordFailure, firstIssue } from '@/lib/discord-admin.server'

// FT-0317: GET /api/admin/discord/deliveries?kind=&status=&page= is the Discord delivery history, read only: the shows, presale
// and release ledgers in one shape, newest first, 25 to a page, filtered by kind and status. It reads
// admin_discord_deliveries on the administrator's own session. There is no retry, cancel or send-now (deferred, FT-0317).

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const params = request.nextUrl.searchParams
    // A repeated parameter is ambiguous: refuse it rather than pick one.
    if (new Set(params.keys()).size !== [...params.keys()].length) return adminReply({ error: 'That filter is not valid.' }, 400)
    const query = deliveryQuerySchema.safeParse(Object.fromEntries(params))
    if (!query.success) return adminReply({ error: firstIssue(query.error) }, 400)
    const { kind, status, page } = query.data
    const { data, error } = await session.supabase.rpc('admin_discord_deliveries', {
      ...(kind ? { p_kind: kind } : {}), ...(status ? { p_status: status } : {}),
      p_limit: DELIVERY_PAGE_SIZE, p_offset: (page - 1) * DELIVERY_PAGE_SIZE,
    })
    if (error) return discordFailure(error, 'reading the Discord deliveries')
    return adminReply(parseDeliveries(data, page))
  } catch (error) {
    console.error('Error in GET /api/admin/discord/deliveries:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
