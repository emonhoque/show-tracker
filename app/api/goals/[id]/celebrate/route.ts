import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// Claiming the one celebration of a reached goal (WS-J). The claim is a single conditional update (only while celebrated_at is still
// empty), so whichever session or device asks first gets `celebrate: true` and every later one gets `false`; the database also refuses to
// reset or move a claimed time. Nothing else about the goal can be changed.
export const POST = whileOn('goals', async function (_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid goal ID' }, { status: 400 })
    const { data, error } = await supabase.from('member_goals')
      .update({ celebrated_at: new Date().toISOString() }).eq('id', id.data).eq('user_id', user.id).is('celebrated_at', null).select('id')
    if (error) {
      console.error('Error claiming a goal celebration:', error)
      return NextResponse.json({ error: 'Could not save that' }, { status: 500 })
    }
    return NextResponse.json({ celebrate: (data?.length ?? 0) === 1 }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in POST /api/goals/[id]/celebrate:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
