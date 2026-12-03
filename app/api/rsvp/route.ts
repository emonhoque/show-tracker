import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { isShowPast } from '@/lib/time'
import { validateRsvpStatus, normalizeNameForStorage } from '@/lib/validation'
import { evaluateAndUnlockBadges } from '@/lib/badges'

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await request.json()
    const { show_id, status } = body

    // Identity comes from the session, never from the request body (P1-25).
    if (!show_id || !status) {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      )
    }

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

    // Upsert RSVP as the signed-in member. `name` is intentionally omitted:
    // the authenticated role has no write grant on it (MIG-006) — V2 rows
    // are identified by user_id only, resolved to a display name on read.
    const { data, error } = await supabase
      .from('rsvps')
      .upsert(
        { show_id, user_id: user.id, status: statusValidation.sanitizedValue, updated_at: new Date().toISOString() },
        { onConflict: 'show_id,user_id' }
      )
      .select()
      .single()

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json(
        { error: 'Failed to save RSVP' },
        { status: 500 }
      )
    }

    // Fire-and-forget badge evaluation so it does not delay the response.
    // lib/badges.ts still keys evaluation by legacy display name, not
    // user_id — bridge via the member's own profile name until it's
    // converted (tracked in docs/v2/PROGRESS.md).
    const { data: profile } = await supabase
      .from('profiles')
      .select('display_name')
      .eq('id', user.id)
      .single()

    if (profile?.display_name) {
      const showYear = new Date(show.date_time).getUTCFullYear()
      evaluateAndUnlockBadges(normalizeNameForStorage(profile.display_name), [showYear]).catch(
        (err) => console.error('[badges] async eval failed:', err),
      )
    }

    return NextResponse.json(data)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
