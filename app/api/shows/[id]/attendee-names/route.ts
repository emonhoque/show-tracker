import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { readAttendeeNames } from '@/lib/attendee-names.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'

/*
 * The names a show image may print for who is going or who went (FT-0305). The member is the session; the show id is the only
 * key a client supplies. The database leaves out every member who opted out of name sharing, so an opted-out name is never
 * sent here, and the response is rebuilt field by field: first names (more of the name only where first names match) and a
 * count, never an identifier, a choice or a status.
 */

const noStore = { 'Cache-Control': 'private, no-store' }

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const showId = uuidParam.safeParse((await params).id)
  if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })

  const selection = await readAttendeeNames(supabase, showId.data)
  if (!selection) {
    console.error('Error reading attendee names for a show image')
    return NextResponse.json({ error: 'The names could not be loaded.' }, { status: 503, headers: noStore })
  }
  return NextResponse.json({ names: selection.names, more: selection.more }, { headers: noStore })
}
