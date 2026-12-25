import { NextRequest, NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { calendarEnd, endAfterHours, showToCalendarEvent, serializeCalendar, validateShowForCalendar } from '@/lib/calendar'
import { ianaTimezoneParam, uuidParam } from '@/lib/api-schemas'
import { SHOW_TIME_ZONE } from '@/lib/show-calendar'
import type { VenuePlace } from '@/lib/place-label'
import { scheduledEnd, type TimedEntry } from '@/lib/show-lifecycle'

/**
 * One show as a calendar file. Without `duration` (hours, as older links send it) the entry ends when the timetable does, else
 * four hours after the start (DEC-908). `format=end` answers with that end alone, for the window that offers it.
 */
export const GET = memberGet(async ({ supabase }, request: NextRequest,
  { params }: { params: Promise<{ id: string }> }) => {
  try {
    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const id = parsedId.data

    // Get the show from database
    const { data: show, error } = await supabase
      .from('shows')
      .select('*, schedule:show_schedule_items(kind, starts_at, ends_at)')
      .eq('id', id)
      .single()

    if (error || !show) {
      return NextResponse.json(
        { error: 'Show not found' },
        { status: 404 }
      )
    }

    // Validate show data
    const validation = validateShowForCalendar(show)
    if (!validation.isValid) {
      return NextResponse.json(
        { error: `Invalid show data: ${validation.errors.join(', ')}` },
        { status: 400 }
      )
    }

    // Get query parameters
    const { searchParams } = new URL(request.url)
    const timetable: TimedEntry[] = show.schedule ?? []
    const ruleEnd = calendarEnd(show.date_time, timetable)
    if (searchParams.get('format') === 'end') {
      return NextResponse.json({ ends_at: ruleEnd.toISOString(), published: scheduledEnd(timetable) !== null }, { headers: { 'Cache-Control': 'no-store' } })
    }
    const requested = searchParams.get('duration')
    const duration = requested ? parseFloat(requested) : null
    const timezoneRaw = searchParams.get('timezone') || SHOW_TIME_ZONE

    // Validate duration
    if (duration !== null && !(duration > 0 && duration <= 24)) {
      return NextResponse.json(
        { error: 'Invalid duration. Must be between 0 and 24 hours.' },
        { status: 400 }
      )
    }

    const timezoneValidation = ianaTimezoneParam.safeParse(timezoneRaw)
    if (!timezoneValidation.success) {
      return NextResponse.json(
        { error: 'Invalid timezone' },
        { status: 400 }
      )
    }
    // The venue's own time zone, when an administrator has set one (FT-0321). Without it the file stays in UTC, which preserves the
    // show instant in every client; the `timezone` parameter of older links is validated above and has never changed the file.
    let venueZone: string | null = null
    // Its region and country write the place as the pages do (FT-0368); the venue name stays first.
    let venuePlace: VenuePlace | null = null
    if (show.venue_id) {
      const { data: venue } = await supabase.from('venues').select('time_zone, region, country').eq('id', show.venue_id).maybeSingle()
      venueZone = venue?.time_zone ?? null
      if (venue) venuePlace = { region: venue.region, country: venue.country }
    }
    const icsContent = serializeCalendar([showToCalendarEvent({ ...show, venue_place: venuePlace }, duration === null ? ruleEnd : endAfterHours(show.date_time, duration), venueZone)])

    // Create filename
    const dateStr = show.date_time.split('T')[0]
    const titleSlug = show.title.replace(/[^a-z0-9]/gi, '_').toLowerCase()
    const filename = `${titleSlug}_${dateStr}.ics`

    // Return ICS file
    return new NextResponse(icsContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      },
    })
  } catch (error) {
    console.error('Calendar export error:', error)
    return NextResponse.json(
      { error: 'Could not create calendar file' },
      { status: 500 }
    )
  }
})

// Handle OPTIONS for CORS if needed
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
    },
  })
}
