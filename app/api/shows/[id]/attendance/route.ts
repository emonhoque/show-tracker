import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { readAttendanceSheet, saveSelection, selectionSaveSchema } from '@/lib/attendance-selection'
import { logStatisticsError } from '@/lib/statistics-read'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { getActiveMember } from '@/lib/active-member.server'

/*
 * The signed-in member's own artist attendance for one show (MAINT-09). The member is the session; the show id is the
 * only key a client supplies, and the body schema refuses unknown fields, so no request can name another member.
 *
 * GET  the lineup with what the member saw
 * PUT  { custom, entryIds, lineupRevision, stateVersion, acknowledged, review? }  save; 409 { reason } when something moved.
 *      review: 'confirmed' also records the post-show review (V2.1 Task 6).
 */

const noStore = { headers: { 'Cache-Control': 'private, no-store' } }

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })

    const sheet = await readAttendanceSheet(supabase, user.id, showId.data)
    if (!sheet) return NextResponse.json({ error: 'Show not found' }, { status: 404 })
    return NextResponse.json(sheet, noStore)
  } catch (error) {
    logStatisticsError('attendance read', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const input = selectionSaveSchema.safeParse(await request.json().catch(() => null))
    if (!input.success) return NextResponse.json({ error: 'Invalid selection' }, { status: 400 })

    const result = await saveSelection(supabase, user.id, showId.data, input.data)
    if (!result.ok) {
      return NextResponse.json({ error: result.error, reason: result.reason, badges: result.badges, confirmation: result.confirmation }, { status: result.status, ...noStore })
    }
    // `review` is present only when the request asked for one, so a plain save answers exactly as it always has.
    return NextResponse.json(result.review ? { stateVersion: result.stateVersion, review: result.review } : { stateVersion: result.stateVersion }, noStore)
  } catch (error) {
    logStatisticsError('attendance save', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
