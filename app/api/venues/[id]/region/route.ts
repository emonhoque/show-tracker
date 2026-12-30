import { NextRequest } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { adminReply, permissionSession } from '@/lib/admin-session.server'

// Setting a venue's region and country (WS-J, FT-0202, MIG-094). For whoever may manage venues (MIG-162): the database function asks again. Both empty clears them (the venue is then "region not set").
const bodySchema = z.strictObject({
  region: z.union([z.string().trim().max(60), z.null()]),
  country: z.union([z.string().trim().regex(/^[A-Za-z]{2}$/, 'Choose a country.'), z.literal(''), z.null()]),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('venues.manage')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid venue ID' }, 400)
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)
    const { data, error } = await session.supabase.rpc('set_venue_region', { p_venue_id: id.data, p_region: body.data.region ?? '', p_country: body.data.country ?? '' })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to set the region of a venue.' }, 403)
      if (error.code === '22023') return adminReply({ error: 'Choose a country as well as a region.' }, 400)
      console.error('Error setting venue region:', error.code)
      return adminReply({ error: 'Could not save the region.' }, 500)
    }
    if (data?.status === 'not_found') return adminReply({ error: 'Venue not found' }, 404)
    return adminReply({ region: data?.region ?? null, country: data?.country ?? null })
  } catch (error) {
    console.error('Error in PUT /api/venues/[id]/region:', error)
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
