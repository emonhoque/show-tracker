import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { previewSelection, selectionSchema } from '@/lib/attendance-selection'
import { logStatisticsError } from '@/lib/statistics-read'
import { getActiveMember } from '@/lib/active-member.server'
import { signInNotChecked } from '@/lib/auth/refusal'

/*
 * What saving an artist selection would take away: the signed-in member's own earned badges that only the current
 * selection supports (MAINT-09). Writes nothing and never names a badge the member does not already hold.
 *
 * POST { custom, entryIds, lineupRevision, stateVersion }  -> { badges }
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const input = selectionSchema.safeParse(await request.json().catch(() => null))
    if (!input.success) return NextResponse.json({ error: 'Invalid selection' }, { status: 400 })

    const headers = { 'Cache-Control': 'private, no-store' }
    const result = await previewSelection(supabase, user.id, showId.data, input.data)
    if (!result.ok) return NextResponse.json({ error: result.error, reason: result.reason }, { status: result.status, headers })
    return NextResponse.json({ badges: result.badges, confirmation: result.confirmation }, { headers })
  } catch (error) {
    logStatisticsError('attendance preview', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
