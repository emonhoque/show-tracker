import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { backfillAllUsers } from '@/lib/badges'
import { logStatisticsError } from '@/lib/statistics-read'

/**
 * POST /api/badges/backfill
 * Recomputes badges for every user who has at least one "going" RSVP.
 * Protected by the same CRON_SECRET used for other server-side jobs.
 */
export async function POST(request: NextRequest) {
  try {
    // Simple auth: require CRON_SECRET header or query param
    const secret =
      request.headers.get('authorization')?.replace('Bearer ', '') ??
      request.nextUrl.searchParams.get('secret')

    const expected = Buffer.from(process.env.CRON_SECRET ?? '')
    const provided = Buffer.from(secret ?? '')
    if (!expected.length || expected.length !== provided.length || !timingSafeEqual(expected, provided)) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const result = await backfillAllUsers()

    return NextResponse.json(result, { status: result.failed > 0 ? 500 : 200, headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    logStatisticsError('badge backfill', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 },
    )
  }
}
