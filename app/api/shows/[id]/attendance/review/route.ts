import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { recordReview } from '@/lib/attendance-selection'
import { logStatisticsError } from '@/lib/statistics-read'
import { getActiveMember } from '@/lib/active-member.server'
import { signInNotChecked } from '@/lib/auth/refusal'

/*
 * The signed-in member's post-show review of one show (V2.1 Task 6, FT-0074). Optional and never required: it records only
 * that the member went through the sets ("confirmed", usually together with a selection save) or chose "Not now"
 * ("dismissed"), so the prompt stops. It never changes attendance, the RSVP or a selection. The member is the session.
 *
 * POST { status: 'confirmed' | 'dismissed' }  -> { status }
 */
const bodySchema = z.strictObject({ status: z.enum(['confirmed', 'dismissed']) })

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const body = bodySchema.safeParse(await request.json().catch(() => null))
    if (!body.success) return NextResponse.json({ error: 'Invalid review' }, { status: 400 })

    const headers = { 'Cache-Control': 'private, no-store' }
    const result = await recordReview(supabase, showId.data, body.data.status)
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status, headers })
    return NextResponse.json({ status: body.data.status }, { headers })
  } catch (error) {
    logStatisticsError('attendance review', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
