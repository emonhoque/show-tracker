import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { GOAL_KINDS, PERIOD_KINDS, periodProblem } from '@/lib/goals'
import { readGoalStart } from '@/lib/goals.server'

// Where a goal would start (FT-0201): how far the member's own attendance already takes it, for the preview in the goal form. Reads on the
// member's session, stores nothing, and counts by the same rule as a saved goal.

const query = z.object({
  kind: z.enum(GOAL_KINDS), artist_id: uuidParam.optional(),
  period_kind: z.enum(PERIOD_KINDS), period_start: z.string().optional(), period_end: z.string().optional(),
}).refine((goal) => (goal.kind === 'artist') === Boolean(goal.artist_id))
  .refine((goal) => periodProblem({ period_kind: goal.period_kind, period_start: goal.period_start ?? null, period_end: goal.period_end ?? null }) === null)

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = query.safeParse(Object.fromEntries(request.nextUrl.searchParams))
    if (!parsed.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
    const { kind, artist_id, period_kind, period_start, period_end } = parsed.data
    const current = await readGoalStart(supabase, user.id, { kind, artist_id: artist_id ?? null, period_kind, period_start: period_start ?? null, period_end: period_end ?? null }, new Date())
    return NextResponse.json({ current }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/goals/start:', error)
    return NextResponse.json({ error: 'Could not count that' }, { status: 500 })
  }
}
