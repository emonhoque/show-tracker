import { NextRequest, NextResponse } from 'next/server'
import { backfillAllUsers } from '@/lib/badges'
import { isAuthorizedCronRequest } from '@/lib/cron-auth'
import { logStatisticsError } from '@/lib/statistics-read'

/**
 * POST /api/badges/backfill
 * Recomputes badges for every user who has at least one "going" RSVP.
 * An operator job with no member session: the session proxy lets this exact path
 * through (lib/supabase/public-paths.ts), so the CRON_SECRET check below is its
 * only authorization. The response carries totals only, never member details.
 */
export async function POST(request: NextRequest) {
  try {
    if (!isAuthorizedCronRequest(request)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Privilege (E3, DEC-137): evaluating every member needs the service role; nothing privileged runs before the check above.
    const { processed, failed, totalNewBadges } = await backfillAllUsers()

    return NextResponse.json({ processed, failed, totalNewBadges }, { status: failed > 0 ? 500 : 200, headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    logStatisticsError('badge backfill', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    )
  }
}
