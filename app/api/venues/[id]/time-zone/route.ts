import { NextRequest } from 'next/server'
import { z } from 'zod'
import { adminReply, adminSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'

// Setting the time zone of a venue without shows (FT-0321, MIG-090). Administrators only, checked here and by the database function. An empty
// zone clears it (the venue is then "unknown"). A venue that has shows is always answered in ../dates: its clock changes only together with their
// start times (MIG-127), and also naming the clock it is read on already is confirmed there, after the server checked that nothing changes (DEC-969).
const bodySchema = z.strictObject({
  time_zone: z.union([z.string().max(64).refine(isCalendarTimeZone, 'That is not a time zone name.'), z.null()]),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await adminSession()
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid venue ID' }, 400)
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return adminReply({ error: body.error.issues[0]?.message ?? 'Invalid request' }, 400)
    const shows = await session.supabase.from('shows').select('id').eq('venue_id', id.data).limit(1)
    if (shows.error) throw shows.error
    if (shows.data.length > 0) return adminReply({ error: 'This venue has shows. Their start times are checked with its time zone.', code: 'has_shows' }, 409)
    const { data, error } = await session.supabase.rpc('set_venue_time_zone', { p_venue_id: id.data, p_time_zone: body.data.time_zone ?? '' })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only an administrator can set a venue time zone.' }, 403)
      if (error.code === 'PT409') return adminReply({ error: error.message, code: 'has_shows' }, 409)
      console.error('Error setting venue time zone:', error.code)
      return adminReply({ error: 'Could not save the time zone.' }, 500)
    }
    if (data?.status === 'not_found') return adminReply({ error: 'Venue not found' }, 404)
    return adminReply({ time_zone: data?.time_zone ?? null })
  } catch (error) {
    console.error('Error in PUT /api/venues/[id]/time-zone:', error)
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
