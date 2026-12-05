import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { isShowPast } from '@/lib/time'
import { showYear } from '@/lib/show-calendar'
import { validateRsvpStatus } from '@/lib/validation'
import { evaluateAndUnlockBadges } from '@/lib/badges'
import { uuidParam } from '@/lib/api-schemas'

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { status } = body
    const parsedShowId = uuidParam.safeParse(body.show_id)

    // Identity comes from the session, never from the request body (P1-25).
    if (!parsedShowId.success || !status) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      )
    }
    const show_id = parsedShowId.data

    const statusValidation = validateRsvpStatus(status)
    if (!statusValidation.isValid) {
      return NextResponse.json({ error: statusValidation.error }, { status: 400 })
    }

    // Check if the show is in the past
    const { data: show, error: showError } = await supabase
      .from('shows')
      .select('date_time')
      .eq('id', show_id)
      .single()

    if (showError || !show) {
      return NextResponse.json(
        { error: 'Show not found' },
        { status: 404 }
      )
    }

    // For past shows, only allow "going" status (for "I was there!" functionality)
    if (isShowPast(show.date_time) && statusValidation.sanitizedValue !== 'going') {
      return NextResponse.json(
        { error: 'Cannot RSVP to past shows' },
        { status: 409 }
      )
    }

    const changes = { status: statusValidation.sanitizedValue, updated_at: new Date().toISOString() }
    // PostgREST's merge upsert would also UPDATE the immutable ownership columns.
    // Ignore a conflicting insert, then update only columns granted by MIG-006.
    let result = await supabase
      .from('rsvps')
      .upsert(
        { show_id, user_id: user.id, ...changes },
        { onConflict: 'show_id,user_id', ignoreDuplicates: true }
      )
      .select()
      .maybeSingle()

    if (!result.error && !result.data) {
      result = await supabase.from('rsvps').update(changes)
        .eq('show_id', show_id).eq('user_id', user.id).select().maybeSingle()
    }
    if (result.error) {
      console.error('Database error:', result.error)
      return NextResponse.json(
        { error: 'Failed to save RSVP' },
        { status: 500 }
      )
    }
    if (!result.data) {
      return NextResponse.json({ error: 'RSVP was removed concurrently. Please retry.' }, { status: 409 })
    }

    // Fire-and-forget badge evaluation so it does not delay the response. The qualification year is
    // the show's Eastern calendar year (B-42), not its UTC year.
    evaluateAndUnlockBadges(user.id, [showYear(show.date_time)]).catch(
      (err) => console.error('[badges] async eval failed:', err),
    )

    return NextResponse.json(result.data)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
