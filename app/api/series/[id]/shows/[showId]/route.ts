import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

/** Removes one show from the series. The show itself, its RSVPs, tickets and expenses are untouched. */
export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string; showId: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const { id: rawId, showId: rawShowId } = await params
    const id = uuidParam.safeParse(rawId)
    const showId = uuidParam.safeParse(rawShowId)
    if (!id.success || !showId.success) return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })

    const { data, error } = await supabase
      .from('shows')
      .update({ series_id: null })
      .eq('id', showId.data)
      .eq('series_id', id.data)
      .select('id')
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not remove the show from the group' }, { status: 500 })
    }
    if ((data?.length ?? 0) === 0) return NextResponse.json({ error: 'That show is not in this group' }, { status: 404 })
    return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
