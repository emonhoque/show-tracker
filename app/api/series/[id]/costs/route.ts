import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { costsAlreadySaved } from '@/lib/costs'
import { BATCH_REFUSED, expenseBatchSchema } from '@/lib/expense-schema'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// Festival-wide expenses (FT-0097, DEC-573, MIG-089): the signed-in member's own expenses for a whole festival (a pass, lodging,
// travel), next to the expenses of its single days. Owner-only by the database (RLS), exactly like show expenses: `user_id` is
// always the session user, no route returns another member's rows, and there is no aggregate across members. The editor saves
// one batch through public.save_festival_costs, the same contract as PUT /api/shows/[id]/costs.
type Ctx = { params: Promise<{ id: string }> }
const PRIVATE = { 'Cache-Control': 'private, no-store' }

export const GET = whileOn('spending', memberGet(async ({ supabase, user }, _request: NextRequest, { params }: Ctx) => {
  try {
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    const { data: costs, error } = await supabase
      .from('festival_costs')
      .select('*')
      .eq('series_id', id.data)
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
    if (error) {
      console.error('Error fetching festival costs:', error)
      return NextResponse.json({ error: 'Could not load expenses' }, { status: 500 })
    }
    return NextResponse.json(costs ?? [], { headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}))

export const PUT = whileOn('spending', async function (request: NextRequest, { params }: Ctx) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })
    const parsed = expenseBatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: BATCH_REFUSED }, { status: 400 })
    }
    const { expected, inserts, updates, deletes } = parsed.data

    const { data, error } = await supabase.rpc('save_festival_costs', {
      p_series_id: id.data,
      p_expected: expected,
      p_changes: { inserts, updates, deletes },
    })
    if (error) {
      if (error.code === 'PT409') {
        const { data: now } = await supabase.from('festival_costs').select('*').eq('series_id', id.data).eq('user_id', user.id)
          .order('created_at', { ascending: true }).order('id', { ascending: true })
        if (now && costsAlreadySaved(parsed.data, now)) return NextResponse.json(now, { headers: PRIVATE })
        return NextResponse.json({
          error: 'Your festival expenses changed somewhere else since you started editing. Reload them, then make your changes again.',
          stale: true,
        }, { status: 409 })
      }
      if (error.code === 'P0002') return NextResponse.json({ error: 'Group not found' }, { status: 404 })
      if (error.code === '42501') return NextResponse.json({ error: 'Not authorized to record expenses' }, { status: 403 })
      if (error.code === '22023') {
        const festival = (error as { hint?: string }).hint === 'not_festival'
        return NextResponse.json({
          error: festival ? 'Festival-wide expenses can only be recorded on a festival.' : 'Some changes could not be saved. Check each amount, then try again.',
        }, { status: 400 })
      }
      console.error('Error saving festival expenses:', error)
      return NextResponse.json({ error: 'Could not save your expenses' }, { status: 500 })
    }
    return NextResponse.json(Array.isArray(data) ? data : [], { headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
