import { NextRequest, NextResponse } from 'next/server'
import { getActiveMember } from '@/lib/active-member.server'
import { isShowPast } from '@/lib/time'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { showYear } from '@/lib/show-calendar'
import { validateRsvpStatus } from '@/lib/validation'
import { afterAnswer } from '@/lib/after-answer'
import { evaluateAndUnlockBadges } from '@/lib/badges'
import { uuidParam } from '@/lib/api-schemas'
import { readJsonObject } from '@/lib/request-input'
import { signInNotChecked } from '@/lib/auth/refusal'
import { badgesAreLookedFor } from '@/lib/feature-access.server'

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getActiveMember()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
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
      .select('date_time, lifecycle_status, place:venues(time_zone)')
      .eq('id', show_id)
      .single<{ date_time: string; lifecycle_status: LifecycleStatus | null; place: { time_zone: string | null } | null }>()

    if (showError || !show) {
      return NextResponse.json(
        { error: 'Show not found' },
        { status: 404 }
      )
    }

    // A cancelled show keeps the answers it has. A postponed one is still to come, whatever its old date (FT-0293).
    if (show.lifecycle_status === 'cancelled') return NextResponse.json({ error: 'This show was cancelled' }, { status: 409 })

    // For past shows, only allow "going" status (the "I went" control)
    if (isShowPast(show.date_time) && !show.lifecycle_status && statusValidation.sanitizedValue !== 'going') {
      return NextResponse.json(
        { error: 'Cannot RSVP to past shows' },
        { status: 409 }
      )
    }

    // One database call writes the RSVP and, for an explicit Not Going only, resets the member's own shared ticket
    // status to Unspecified and reopens the one-time ticket question (DEC-126, DEC-129, MIG-023, MIG-025). Both commit or neither does, so a failure can never leave a Not Going
    // RSVP with a stale ticket indicator, or a cleared ticket with an unsaved RSVP. The function is SECURITY INVOKER:
    // the member's own policies decide every write, and it never touches private ticket details or expenses.
    const { data: saved, error: saveError } = await supabase.rpc('set_my_rsvp', {
      p_show_id: show_id,
      p_status: statusValidation.sanitizedValue,
    })
    // The function repeats the show and past-show checks above (it is directly callable), so a show deleted or
    // started between the check and the write still gets the same responses. SQLSTATE: P0002 show not found or not
    // readable, 55000 past show, 22023 invalid status.
    if (saveError?.code === 'P0002') {
      return NextResponse.json({ error: 'Show not found' }, { status: 404 })
    }
    if (saveError?.code === '55000') {
      return NextResponse.json({ error: 'Cannot RSVP to past shows' }, { status: 409 })
    }
    if (saveError?.code === '22023') {
      return NextResponse.json({ error: 'Invalid RSVP status' }, { status: 400 })
    }
    if (saveError || !saved) {
      console.error('Database error:', saveError)
      return NextResponse.json(
        { error: 'Could not save RSVP' },
        { status: 500 }
      )
    }

    // The badges are evaluated once the answer is sent. The qualification year is the show's calendar year at its venue.
    afterAnswer('Badge evaluation (rsvp)', async () => { if (await badgesAreLookedFor(supabase)) await evaluateAndUnlockBadges(user.id, [showYear(show.date_time, show.place?.time_zone)], new Date(), 'rsvp') })

    return NextResponse.json(saved)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
