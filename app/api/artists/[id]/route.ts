import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/db'
import { getAuthenticatedUser } from '@/lib/supabase/server'

// Artists are a member-managed community pool (unlike shows, DEC-014 makes
// no admin-only restriction here) — any signed-in member may remove one.
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid artist ID' }, { status: 400 })
    const id = parsedId.data

    // Delete the artist
    const { error } = await supabase
      .from('artists')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Error deleting artist:', error)
      return NextResponse.json({ error: 'Failed to delete artist' }, { status: 500 })
    }

    return NextResponse.json({ message: 'Artist deleted successfully' })
  } catch (error) {
    console.error('Error in DELETE /api/artists/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
