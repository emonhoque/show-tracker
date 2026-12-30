import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// One earlier listing (MIG-107): the member takes that night out of Seen. Own rows only, enforced by row-level security. There is no way to
// write or change one here; the database makes them when an artist is listed again.

export const DELETE = whileOn('bucket_list', async function (_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid entry ID' }, { status: 400 })
    const { error } = await supabase.from('artist_bucket_history').delete().eq('id', id.data).eq('user_id', user.id)
    if (error) { console.error('Error removing from Seen:', error); return NextResponse.json({ error: 'Could not remove the artist' }, { status: 500 }) }
    return NextResponse.json({ message: 'Removed' })
  } catch (error) {
    console.error('Error in DELETE /api/bucket-list/history/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})
