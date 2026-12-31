import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { showLocalToUTC } from '@/lib/time'
import { showProviderSchema } from '@/lib/ticket-schemas'
import { showSeriesIdSchema } from '@/lib/series-schemas'
import { parseShowLineup, readVenueTimeZone, resolveShowVenue, saveShow } from '@/lib/show-entities'
import { parseSaveDetails } from '@/lib/show-editor/details.server'
import { readJsonObject } from '@/lib/request-input'
import {
  validateTitle,
  validateVenue,
  validateCity,
  validateUrl,
  validateNotes,
  validatePosterUrl,
  validateDate,
  validateTime
} from '@/lib/validation'
import { signInNotChecked } from '@/lib/auth/refusal'
import { createRequest } from '@/lib/create-once.server'

export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await readJsonObject(request)
    if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
    const { title, date_local, time_local, ticket_url, ticket_provider, google_photos_url, poster_url, notes } = body

    const extra = parseSaveDetails(body)
    if (!extra.ok) return NextResponse.json({ error: extra.error }, { status: extra.status })

    // Lineup and venue identities (Phase 6, DEC-137). A linked venue supplies the venue and city text.
    const lineup = parseShowLineup(body)
    if (!lineup.ok) return NextResponse.json({ error: lineup.error }, { status: 400 })
    const venueLink = await resolveShowVenue(supabase, body)
    if (!venueLink.ok) return NextResponse.json({ error: venueLink.error }, { status: venueLink.status })
    const venue = venueLink.present && venueLink.venueId ? venueLink.name : body.venue
    const city = venueLink.present && venueLink.venueId ? venueLink.city : body.city

    // Optional series (Phase 5C): assigned only when the member chose one; never inferred.
    const seriesValidation = showSeriesIdSchema.safeParse(body.series_id ?? null)
    if (!seriesValidation.success) return NextResponse.json({ error: 'Invalid group' }, { status: 400 })

    // Validate and sanitize all inputs
    const titleValidation = validateTitle(title)
    if (!titleValidation.isValid) {
      return NextResponse.json({ error: titleValidation.error }, { status: 400 })
    }

    const venueValidation = validateVenue(venue)
    if (!venueValidation.isValid) {
      return NextResponse.json({ error: venueValidation.error }, { status: 400 })
    }

    const cityValidation = validateCity(city)
    if (!cityValidation.isValid) {
      return NextResponse.json({ error: cityValidation.error }, { status: 400 })
    }

    const dateValidation = validateDate(date_local)
    if (!dateValidation.isValid) {
      return NextResponse.json({ error: dateValidation.error }, { status: 400 })
    }

    const timeValidation = validateTime(time_local)
    if (!timeValidation.isValid) {
      return NextResponse.json({ error: timeValidation.error }, { status: 400 })
    }

    const ticketUrlValidation = validateUrl(ticket_url || '')
    if (!ticketUrlValidation.isValid) {
      return NextResponse.json({ error: ticketUrlValidation.error }, { status: 400 })
    }


    // Optional official provider: empty means none; anything else must be a registered key. Independent of the URL.
    const providerValidation = showProviderSchema.safeParse(ticket_provider)
    if (!providerValidation.success) {
      return NextResponse.json({ error: 'Unknown ticketing provider' }, { status: 400 })
    }

    const googlePhotosUrlValidation = validateUrl(google_photos_url || '')
    if (!googlePhotosUrlValidation.isValid) {
      return NextResponse.json({ error: googlePhotosUrlValidation.error }, { status: 400 })
    }

    const posterUrlValidation = validatePosterUrl(poster_url || '')
    if (!posterUrlValidation.isValid) {
      return NextResponse.json({ error: posterUrlValidation.error }, { status: 400 })
    }

    const notesValidation = validateNotes(notes || '')
    if (!notesValidation.isValid) {
      return NextResponse.json({ error: notesValidation.error }, { status: 400 })
    }

    // Read the typed date and clock in the venue's own zone when it has one, otherwise in the show zone (FT-0321), and store the instant
    const venueZone = await readVenueTimeZone(supabase, venueLink.present ? venueLink.venueId : null)
    const utcDateTime = showLocalToUTC(dateValidation.sanitizedValue!, timeValidation.sanitizedValue!, venueZone)

    // The show and its lineup are created in one transaction (public.save_show, B-54): if any part is refused (a
    // deleted artist, venue or series, an invalid value), nothing is created.
    const saved = await saveShow(supabase, null, {
      title: titleValidation.sanitizedValue ?? null,
      date_time: utcDateTime.toISOString(),
      time_local: timeValidation.sanitizedValue ?? null,
      city: cityValidation.sanitizedValue ?? null,
      venue: venueValidation.sanitizedValue ?? null,
      ticket_url: ticketUrlValidation.sanitizedValue || null,
      ticket_provider: providerValidation.data,
      google_photos_url: googlePhotosUrlValidation.sanitizedValue || null,
      poster_url: posterUrlValidation.sanitizedValue || null,
      notes: notesValidation.sanitizedValue || null,
      series_id: seriesValidation.data || null,
      ...(venueLink.present ? { venue_id: venueLink.venueId } : {})
    }, lineup.lineup, null, undefined, extra.details(utcDateTime.toISOString(), venueZone), null, createRequest(request, user.id))

    if (!saved.ok) {
      return NextResponse.json(
        { error: saved.status === 500 ? 'Could not create show' : saved.error, ...(saved.reason ? { reason: saved.reason } : {}) },
        { status: saved.status }
      )
    }
    // Announcing is asked for after the show is saved (MIG-184): the database refuses anyone but an administrator, and the
    // show stays saved whatever the answer is.
    if (body.announce !== true) return NextResponse.json(saved.show)
    const { data: asked, error: announceError } = await supabase.rpc('request_show_announcement', { p_show_id: (saved.show as { id: string }).id })
    if (announceError) console.error('Show announcement not requested:', announceError.code)
    return NextResponse.json({ ...saved.show, announced: !announceError && ['requested', 'waiting'].includes((asked as { result: string }).result) })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
