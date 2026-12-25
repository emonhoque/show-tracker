import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { uuidParam } from '@/lib/api-schemas'
import { readJsonObject } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    const parsedShowId = uuidParam.safeParse(body.show_id)

    if (!parsedShowId.success) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      )
    }
    const show_id = parsedShowId.data

    // Allow RSVP removal for both past and future shows
    // (Users should be able to clear their "I went!" status for past shows)

    // Delete only the signed-in member's own RSVP (RLS enforces this too).
    const { error } = await supabase
      .from('rsvps')
      .delete()
      .eq('show_id', show_id)
      .eq('user_id', user.id)

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json(
        { error: 'Could not remove RSVP' },
        { status: 500 }
      )
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
