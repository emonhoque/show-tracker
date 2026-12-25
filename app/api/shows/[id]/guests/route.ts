import { NextRequest, NextResponse } from 'next/server'
import { getActiveMember } from '@/lib/active-member.server'
import { guestCountBody, uuidParam } from '@/lib/api-schemas'
import { readJsonObject } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'

/**
 * The signed-in member's own guest count for one show (FT-0315): `{ guests: 0 to 5 }`, 0 clears it. A count only: no guest has a
 * name, account or RSVP, and a guest is never attendance. Identity is the session; the member is never named in the request. One
 * database call checks and writes (set_my_guests): the member must be Going, and the count can change until 24 hours after the
 * show starts. Stopping being Going clears the count in the database, whoever makes the change.
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const body = await readJsonObject(request)
    const parsed = guestCountBody.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: 'Choose between 0 and 5 guests' }, { status: 400 })

    const { data, error } = await supabase.rpc('set_my_guests', { p_show_id: showId.data, p_guests: parsed.data.guests })
    // SQLSTATE: P0002 show not found (or not a member), 22023 count out of range, 55000 not Going or past the 24 hour window.
    if (error?.code === 'P0002') return NextResponse.json({ error: 'Show not found' }, { status: 404 })
    if (error?.code === '22023') return NextResponse.json({ error: 'Choose between 0 and 5 guests' }, { status: 400 })
    if (error?.code === '55000') return NextResponse.json({ error: 'Mark yourself as going to add guests. Guest counts also stop changing a day after the show starts.' }, { status: 409 })
    if (error || typeof data !== 'number') {
      console.error('Guest count save failed:', error?.code ?? 'unknown')
      return NextResponse.json({ error: 'Could not save guests' }, { status: 500 })
    }
    return NextResponse.json({ guests: data }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
