import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { isCalendarTimeZone } from '@/lib/calendar-time-zone'
import { signInNotChecked } from '@/lib/auth/refusal'

// Setting a venue's time zone (FT-0321, MIG-090). Administrators only: the database function checks it, this route only
// validates the request and translates the answer. An empty zone clears it (the venue is then "unknown"). A venue that has shows changes its
// clock only together with their start times, in ../dates (MIG-127).
const bodySchema = z.strictObject({
  time_zone: z.union([z.string().max(64).refine(isCalendarTimeZone, 'That is not a time zone name.'), z.null()]),
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid venue ID' }, { status: 400 })
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return NextResponse.json({ error: body.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    const { data, error } = await supabase.rpc('set_venue_time_zone', { p_venue_id: id.data, p_time_zone: body.data.time_zone ?? '' })
    if (error) {
      if (error.code === '42501') return NextResponse.json({ error: 'Only an administrator can set a venue time zone.' }, { status: 403 })
      if (error.code === 'PT409') return NextResponse.json({ error: error.message, code: 'has_shows' }, { status: 409 })
      console.error('Error setting venue time zone:', error.code)
      return NextResponse.json({ error: 'Could not save the time zone.' }, { status: 500 })
    }
    if (data?.status === 'not_found') return NextResponse.json({ error: 'Venue not found' }, { status: 404 })
    return NextResponse.json({ time_zone: data?.time_zone ?? null })
  } catch (error) {
    console.error('Error in PUT /api/venues/[id]/time-zone:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
