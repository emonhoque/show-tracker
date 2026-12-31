import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { costsAlreadySaved } from '@/lib/costs'
import { BATCH_REFUSED, expenseBatchSchema } from '@/lib/expense-schema'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// Expenses are independent of RSVP and attendance (B-43): a member can record, read, edit and delete
// their own expenses for any show, with any RSVP or none. `user_id` is always the session user.

export const GET = whileOn('spending', memberGet(async ({ supabase, user }, request: NextRequest,
  { params }: { params: Promise<{ id: string }> }) => {
  try {
    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const id = parsedId.data

    const { data: costs, error } = await supabase
      .from('show_costs')
      .select('*')
      .eq('show_id', id)
      .eq('user_id', user.id)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })

    if (error) {
      console.error('Error fetching costs:', error)
      return NextResponse.json({ error: 'Could not load expenses' }, { status: 500 })
    }

    const response = NextResponse.json(costs || [])
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}))

// MAINT-19A: the expense editor saves every addition, edit and removal for one show at once. The database function
// (MIG-047) runs in the member's own session, under the same owner-only grants and policies, and applies everything
// or nothing. `expected` is the list the editor loaded; if the member's expenses changed since, nothing is saved.
export const PUT = whileOn('spending', async function (
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const parsed = expenseBatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: BATCH_REFUSED }, { status: 400 })
    }
    const { expected, inserts, updates, deletes } = parsed.data

    const { data, error } = await supabase.rpc('save_show_costs', {
      p_show_id: parsedId.data,
      p_expected: expected,
      p_changes: { inserts, updates, deletes },
    })

    if (error) {
      if (error.code === 'PT409') {
        const { data: now } = await supabase.from('show_costs').select('*').eq('show_id', parsedId.data).eq('user_id', user.id)
          .order('created_at', { ascending: true }).order('id', { ascending: true })
        if (now && costsAlreadySaved(parsed.data, now)) return NextResponse.json(now, { headers: { 'Cache-Control': 'private, no-store' } })
        return NextResponse.json({
          error: 'Your expenses for this show changed somewhere else since you started editing. Reload them, then make your changes again.',
          stale: true,
        }, { status: 409 })
      }
      if (error.code === 'P0002') return NextResponse.json({ error: 'Show not found' }, { status: 404 })
      if (error.code === '42501') return NextResponse.json({ error: 'Not authorized to record expenses' }, { status: 403 })
      if (error.code === '22023') {
        return NextResponse.json({ error: 'Some changes could not be saved. Check each amount, then try again.' }, { status: 400 })
      }
      console.error('Error saving expenses:', error)
      return NextResponse.json({ error: 'Could not save your expenses' }, { status: 500 })
    }

    const response = NextResponse.json(Array.isArray(data) ? data : [])
    response.headers.set('Cache-Control', 'private, no-store')
    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
