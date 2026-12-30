import { NextRequest } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'

// Choosing a venue's Passport stamp design (FT-0382, MIG-117). For whoever may manage venues (MIG-162): the database function asks again. A design another venue has is swapped with that venue, which the request names.
const bodySchema = z.strictObject({ design: z.number().int().min(1).max(32767), swap_with: uuidParam.nullable() })

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('venues.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid venue ID' }, 400)
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: 'Choose one of the stamps.' }, 400)
    const { data, error } = await session.supabase.rpc('set_venue_stamp', { p_venue_id: id.data, p_design: body.data.design, p_swap_with: body.data.swap_with })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to choose the stamp of a venue.' }, 403)
      if (error.code === '22023') return adminReply({ error: 'Choose one of the stamps.' }, 400)
      console.error('Error setting venue stamp:', error.code)
      return adminReply({ error: 'Could not save the stamp.' }, 500)
    }
    if (data?.status === 'not_found') return adminReply({ error: 'Venue not found' }, 404)
    if (data?.status === 'changed') return adminReply({ error: 'Someone else changed the stamps. Choose a stamp again.' }, 409)
    return adminReply({ stamp_design: data?.stamp_design ?? body.data.design })
  } catch (error) {
    console.error('Error in PUT /api/venues/[id]/stamp:', error)
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
