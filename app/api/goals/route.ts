import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { GOAL_KINDS, GOAL_MAX, GOAL_TARGET_MAX, PERIOD_KINDS, periodProblem } from '@/lib/goals'
import { readGoals } from '@/lib/goals.server'

// Personal concert goals (WS-J, FT-0201): the member's own, private goals. Everything runs on the member's session, so row-level
// security (own rows only, no administrator exception) is the gate; there is no elevated client here. Progress is computed per read.

const createSchema = z.strictObject({
  kind: z.enum(GOAL_KINDS),
  target: z.number().int().min(1).max(GOAL_TARGET_MAX),
  artist_id: uuidParam.nullish(),
  period_kind: z.enum(PERIOD_KINDS),
  period_start: z.string().nullish(),
  period_end: z.string().nullish(),
}).superRefine((goal, context) => {
  if ((goal.kind === 'artist') !== Boolean(goal.artist_id)) context.addIssue({ code: 'custom', message: goal.kind === 'artist' ? 'Choose an artist.' : 'Only an artist goal names an artist.' })
  const problem = periodProblem({ period_kind: goal.period_kind, period_start: goal.period_start ?? null, period_end: goal.period_end ?? null })
  if (problem) context.addIssue({ code: 'custom', message: problem })
})

export async function GET() {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const goals = await readGoals(supabase, user.id, new Date())
    return NextResponse.json({ goals, max: GOAL_MAX }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/goals:', error)
    return NextResponse.json({ error: 'Could not load your goals' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const parsed = createSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    const { count } = await supabase.from('member_goals').select('id', { count: 'exact', head: true }).eq('user_id', user.id)
    if ((count ?? 0) >= GOAL_MAX) return NextResponse.json({ error: `You can keep at most ${GOAL_MAX} goals.` }, { status: 409 })
    const { kind, target, artist_id, period_kind, period_start, period_end } = parsed.data
    const { data, error } = await supabase.from('member_goals')
      .insert({ kind, target, artist_id: artist_id ?? null, period_kind, period_start: period_start ?? null, period_end: period_end ?? null })
      .select('id').single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'You already have this goal for that period.' }, { status: 409 })
      if (error.code === '23503') return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
      if (error.code === '23514') return NextResponse.json({ error: 'That goal is not valid.' }, { status: 400 })
      console.error('Error adding a goal:', error)
      return NextResponse.json({ error: 'Could not add the goal' }, { status: 500 })
    }
    return NextResponse.json({ id: data.id }, { status: 201 })
  } catch (error) {
    console.error('Error in POST /api/goals:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
