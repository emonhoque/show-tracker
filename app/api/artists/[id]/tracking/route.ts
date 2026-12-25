import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getActiveMember } from '@/lib/active-member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { signInNotChecked } from '@/lib/auth/refusal'

// Stop tracking an artist (the Music page's former "Remove", DEC-137). The identity, its lineups and its stored releases
// are all kept; only `is_active` is cleared, so the release refresh skips the artist, its releases are no longer
// announced and they leave the Music page as they age out of the window. `is_active` is a catalog column members cannot write,
// so after the session check this keeps the secret-key client for that single column (retained elevation, E3).
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })

    const { data, error } = await createSupabaseAdminClient({ auditActorId: user.id })
      .from('artists')
      .update({ is_active: false })
      .eq('id', parsedId.data)
      .select('id')
    if (error) {
      console.error('Error stopping tracking:', error)
      return NextResponse.json({ error: 'Could not stop tracking' }, { status: 500 })
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Artist not found' }, { status: 404 })
    return NextResponse.json({ message: 'Stopped tracking' })
  } catch (error) {
    console.error('Error in DELETE /api/artists/[id]/tracking:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
