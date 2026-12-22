import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { readProfileOverview } from '@/lib/profile-overview.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'

const querySchema = z.object({ sections: z.literal('1').optional() })

/**
 * GET /api/profile/overview: the signed-in member's lifetime figures and, with `sections=1`, one fact for each row of the phone
 * Profile (FT-0374). The member is the session's; there is no parameter for anyone else's.
 */
export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const query = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!query.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const overview = await readProfileOverview(supabase, user.id, new Date(), query.data.sections === '1')
    return NextResponse.json(overview, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/profile/overview:', error instanceof Error ? error.message : 'unknown error')
    return NextResponse.json({ error: 'Could not load your profile' }, { status: 500 })
  }
}
