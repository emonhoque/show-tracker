import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getActiveMember } from '@/lib/active-member.server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { chooseSchema, chooseSetOfTheNight, clearSetOfTheNight, readSetOfTheNight } from '@/lib/set-of-the-night.server'
import { memberGet } from '@/lib/supabase/member-get'
import { whileOn } from '@/lib/feature-gate.server'

/*
 * Set of the Night of one show (FT-0391). The member is the session; the show id is the only key a client supplies, and the
 * body schema refuses unknown fields, so no request can name another member. The database checks every choice (a past show the member
 * went to, a set of the current lineup they saw) and decides whose picks anyone may see.
 *
 * GET     the sets the member may choose, their own pick, and every member's current pick of this show
 * PUT     { entryIds }  choose or change the member's pick; 403/409 { error, reason } when it cannot be that set
 * DELETE  remove the member's own pick
 *
 * Each answer is the board as it stands afterwards. No notification is sent.
 */

const noStore = { 'Cache-Control': 'private, no-store' }

export const GET = whileOn('set_of_the_night', memberGet(async ({ supabase, user }, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const showId = uuidParam.safeParse((await params).id)
  if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400, headers: noStore })
  try {
    const board = await readSetOfTheNight(supabase, user.id, showId.data)
    if (!board) return NextResponse.json({ error: 'Show not found' }, { status: 404, headers: noStore })
    return NextResponse.json(board, { headers: noStore })
  } catch (error) {
    console.error('Set of the Night read failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Could not load the Sets of the Night' }, { status: 500, headers: noStore })
  }
}))

async function write(request: NextRequest, params: Promise<{ id: string }>, choose: boolean) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore })
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400, headers: noStore })
    let result
    if (choose) {
      const input = chooseSchema.safeParse(await request.json().catch(() => null))
      if (!input.success) return NextResponse.json({ error: 'Choose one set.' }, { status: 400, headers: noStore })
      result = await chooseSetOfTheNight(supabase, showId.data, input.data.entryIds)
    } else {
      result = await clearSetOfTheNight(supabase, showId.data)
    }
    if (!result.ok) return NextResponse.json({ error: result.error, reason: result.reason }, { status: result.status, headers: noStore })
    const board = await readSetOfTheNight(supabase, user.id, showId.data)
    if (!board) return NextResponse.json({ error: 'Show not found' }, { status: 404, headers: noStore })
    return NextResponse.json(board, { headers: noStore })
  } catch (error) {
    console.error('Set of the Night write failed:', error instanceof Error ? error.message : 'unknown')
    return NextResponse.json({ error: 'Could not save your Set of the Night' }, { status: 500, headers: noStore })
  }
}

export const PUT = whileOn('set_of_the_night', async function (request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return write(request, params, true)
})

export const DELETE = whileOn('set_of_the_night', async function (request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return write(request, params, false)
})
