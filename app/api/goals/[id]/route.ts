import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'

// Removing one of the member's own goals (WS-J). Row-level security limits the delete to the member's own rows.
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid goal ID' }, { status: 400 })
    const { data, error } = await supabase.from('member_goals').delete().eq('id', id.data).eq('user_id', user.id).select('id')
    if (error) {
      console.error('Error removing a goal:', error)
      return NextResponse.json({ error: 'Could not remove the goal' }, { status: 500 })
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Goal not found' }, { status: 404 })
    return NextResponse.json({ message: 'Removed' })
  } catch (error) {
    console.error('Error in DELETE /api/goals/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
