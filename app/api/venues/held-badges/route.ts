import { NextRequest } from 'next/server'
import { z } from 'zod'
import { DEFINITIONS } from '@/lib/achievements/catalogue'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import type { HeldBadge } from '@/lib/venue-dates/held'

// Badges that a corrected show date made possible and that wait for an answer (FT-0404, MIG-127). Administrators only.

export const dynamic = 'force-dynamic'

const answerSchema = z.strictObject({ id: z.uuid(), award: z.boolean() })
type Row = Omit<HeldBadge, 'badge'> & { badge_key: string }

export async function GET() {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const { data, error } = await session.supabase.rpc('admin_badge_holds')
    if (error) throw error
    return adminReply({
      badges: (data as Row[]).map(({ id, member, badge_key, scope_year, awarded, shows }): HeldBadge =>
        ({ id, member, badge: DEFINITIONS[badge_key]?.name ?? 'A secret badge', scope_year, awarded, shows })),
    })
  } catch (error) {
    console.error('Error in GET /api/venues/held-badges:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Could not load the held badges.' }, 500)
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = answerSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Invalid request' }, 400)
    const { data, error } = await session.supabase.rpc('decide_badge_hold', { p_id: body.data.id, p_award: body.data.award })
    if (error) throw error
    if (data !== 'decided') return adminReply({ error: 'This badge was answered already.' }, 409)
    return adminReply({ awarded: body.data.award })
  } catch (error) {
    console.error('Error in PUT /api/venues/held-badges:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Your answer could not be saved.' }, 500)
  }
}
