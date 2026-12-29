import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { logStatisticsError } from '@/lib/statistics-read'

// MAINT-19 acceptance correction (MIG-049): explicit reactivation of a revoked secret badge, for full administrators and whoever holds badges.revoke, on
// their own session (MIG-157). Reactivation restores no award: the badge becomes an ordinary active badge and the existing evaluation awards it to the
// members who qualify, from their whole attendance and merchandise history, the next time it evaluates them.

const reactivateSchema = z.object({
  id: uuidParam,
  reason: z.string().trim().min(3).max(300),
})

/** POST /api/badges/admin/reactivation: reactivate a revoked secret badge. Body: { id, reason } */
export async function POST(request: NextRequest) {
  const allowed = await permissionSession('badges.revoke')
  if (!allowed.ok) return allowed.response
  const parsed = reactivateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return adminReply({ error: 'Give a reason of 3 to 300 characters.' }, 400)

  const { data, error } = await allowed.supabase.rpc('reactivate_secret_badge', { p_id: parsed.data.id, p_reason: parsed.data.reason })
  if (error) {
    if (error.code === '42501') return adminReply({ error: 'You no longer have the permission for this.' }, 403)
    if (error.code === 'P0002') return adminReply({ error: 'Badge not found' }, 404)
    if (error.code === '22023') return adminReply({ error: 'Give a reason of 3 to 300 characters.' }, 400)
    logStatisticsError('reactivate secret badge', error)
    return adminReply({ error: 'Could not reactivate the badge' }, 500)
  }
  return adminReply({ reactivated: (data as { reactivated?: boolean } | null)?.reactivated === true })
}
