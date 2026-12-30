import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { readMemberBadges } from '@/lib/member-profile-read'
import { logStatisticsError } from '@/lib/statistics-read'
import { memberGet } from '@/lib/supabase/member-get'
import { whileOn } from '@/lib/feature-gate.server'

/**
 * GET /api/members/[id]/badges: every badge the member has earned, for "Show all" on their community profile. The same projection, read as
 * the signed-in member, and the same entries as the profile itself: nothing locked, no progress and no retired or money badge.
 */
export const GET = whileOn('badges', memberGet(async ({ supabase }, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const id = uuidParam.safeParse((await params).id)
  if (!id.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  try {
    return NextResponse.json({ badges: await readMemberBadges(supabase, id.data) }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    logStatisticsError('member badge list', error)
    return NextResponse.json({ error: 'Could not load these badges' }, { status: 500 })
  }
}))
