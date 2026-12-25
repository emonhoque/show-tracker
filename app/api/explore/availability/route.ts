import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'

// V2.2 release decision: an administrator turns Explore Show Tracker on or off. The switch is recorded in the audit log by the database
// function, which checks the administrator again; the server also refuses members here, so no hidden control is the only gate.
export const dynamic = 'force-dynamic'

const patchSchema = z.strictObject({ enabled: z.boolean() })

export async function PATCH(request: NextRequest) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const body = patchSchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose on or off.' }, 400)
    const { data, error } = await session.supabase.rpc('set_feature_enabled', { p_feature: 'explore', p_enabled: body.data.enabled })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can change this.' }, 403)
      console.error('Error changing Explore availability:', error.code ?? 'unexpected')
      return adminReply({ error: 'Something went wrong. Try again.' }, 500)
    }
    return adminReply(data)
  } catch (error) {
    console.error('Error in PATCH /api/explore/availability:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
