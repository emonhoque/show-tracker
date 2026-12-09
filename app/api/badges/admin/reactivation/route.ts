import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { requireAdmin } from '@/lib/admin'
import { uuidParam } from '@/lib/api-schemas'
import { logStatisticsError } from '@/lib/statistics-read'

// MAINT-19 acceptance correction (MIG-049): explicit reactivation of a revoked secret badge. Administrators only:
// requireAdmin() here, and the database function is executable by the secret key alone and also requires the audited
// actor (x-audit-actor, the signed-in administrator) to be an administrator. Reactivation restores no award: the badge
// becomes an ordinary active badge and the existing evaluation awards it to the members who qualify, from their whole
// attendance and merchandise history, the next time it evaluates them.

const reactivateSchema = z.object({
  id: uuidParam,
  reason: z.string().trim().min(3).max(300),
})

/**
 * POST /api/badges/admin/reactivation — reactivate a revoked secret badge.
 * Body: { id, reason }
 */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response
  const parsed = reactivateSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Give a reason of 3 to 300 characters.' }, { status: 400 })
  }
  const supabase = createSupabaseAdminClient({ auditActorId: admin.userId })

  const { data, error } = await supabase.rpc('reactivate_secret_badge', { p_id: parsed.data.id, p_reason: parsed.data.reason })
  if (error) {
    if (error.code === '42501') return NextResponse.json({ error: 'Administrator access is required.' }, { status: 403 })
    if (error.code === 'P0002') return NextResponse.json({ error: 'Badge not found' }, { status: 404 })
    if (error.code === '22023') return NextResponse.json({ error: 'Give a reason of 3 to 300 characters.' }, { status: 400 })
    logStatisticsError('reactivate secret badge', error)
    return NextResponse.json({ error: 'Could not reactivate the badge' }, { status: 500 })
  }

  const result = (data ?? {}) as { reactivated?: boolean }
  return NextResponse.json({ reactivated: result.reactivated === true })
}
