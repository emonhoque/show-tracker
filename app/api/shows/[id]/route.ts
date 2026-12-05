import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { bostonToUTC } from '@/lib/time'
import { showProviderSchema } from '@/lib/tickets'
import { readShow } from '@/lib/show-read'
import { showSeriesIdSchema } from '@/lib/series'
import { discordService, type ShowData } from '@/lib/discord'
import {
  validateTitle,
  validateVenue,
  validateCity,
  validateUrl,
  validateNotes,
  validateDate,
  validateTime
} from '@/lib/validation'

/** One show with the member's own RSVP, the community attendance and the member's private ticket record. */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })

    const result = await readShow(supabase, user.id, parsedId.data)
    if (result.status === 'missing') return NextResponse.json({ error: 'Show not found' }, { status: 404 })
    if (result.status === 'error') return NextResponse.json({ error: 'Failed to fetch show' }, { status: 500 })

    // Carries the caller's own RSVP and private ticket record.
    return NextResponse.json(result.show, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const id = parsedId.data

    // Admin-only (DEC-014): deleting a show cascades to every member's RSVPs
    // and private expense records. app_admins has no authenticated grant, so
    // this check runs against the admin client, after the session above —
    // the delete itself still goes through the user-scoped client so RLS
    // (shows_delete_admins) independently confirms admin status.
    const admin = createSupabaseAdminClient()
    const { data: adminRow } = await admin
      .from('app_admins')
      .select('user_id')
      .eq('user_id', user.id)
      .maybeSingle()

    if (!adminRow) {
      return NextResponse.json(
        { error: 'Only administrators can delete shows' },
        { status: 403 }
      )
    }

    // Delete the show (RSVPs will be deleted automatically due to CASCADE)
    const { error } = await supabase
      .from('shows')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('Database error:', error)
      return NextResponse.json(
        { error: 'Failed to delete show' },
        { status: 500 }
      )
    }

    return NextResponse.json({ message: 'Show deleted successfully' })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const parsedId = uuidParam.safeParse((await params).id)
    if (!parsedId.success) return NextResponse.json({ error: 'Invalid show ID' }, { status: 400 })
    const id = parsedId.data
    const body = await request.json()
    const { title, date_local, time_local, city, venue, ticket_url, ticket_provider, google_photos_url, poster_url, notes, show_artists } = body

    // The series is changed only when the request names it (Edit Show always does). A request without the key leaves
    // the show's series exactly as it is, so no other caller can detach a show by omission.
    const seriesValidation = showSeriesIdSchema.safeParse(body.series_id ?? null)
    if (!seriesValidation.success) return NextResponse.json({ error: 'Invalid series' }, { status: 400 })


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

    const posterUrlValidation = validateUrl(poster_url || '')
    if (!posterUrlValidation.isValid) {
      return NextResponse.json({ error: posterUrlValidation.error }, { status: 400 })
    }

    const notesValidation = validateNotes(notes || '')
    if (!notesValidation.isValid) {
      return NextResponse.json({ error: notesValidation.error }, { status: 400 })
    }

    // Convert Boston local date and time to UTC
    const utcDateTime = bostonToUTC(dateValidation.sanitizedValue!, timeValidation.sanitizedValue!)

    // Update the show with sanitized values
    const { data, error } = await supabase
      .from('shows')
      .update({
        title: titleValidation.sanitizedValue,
        date_time: utcDateTime.toISOString(),
        time_local: timeValidation.sanitizedValue,
        city: cityValidation.sanitizedValue,
        venue: venueValidation.sanitizedValue,
        ticket_url: ticketUrlValidation.sanitizedValue || null,
          ticket_provider: providerValidation.data,
        google_photos_url: googlePhotosUrlValidation.sanitizedValue || null,
        poster_url: posterUrlValidation.sanitizedValue || null,
        notes: notesValidation.sanitizedValue || null,
        show_artists: show_artists || [],
        ...(Object.hasOwn(body, 'series_id') ? { series_id: seriesValidation.data || null } : {})
      })
      .eq('id', id)
      .select()
      .single()

    if (error?.code === '23503') return NextResponse.json({ error: 'That series no longer exists' }, { status: 400 })
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json(
        { error: 'Failed to update show' },
        { status: 500 }
      )
    }

    if (!data) {
      return NextResponse.json(
        { error: 'Show not found' },
        { status: 404 }
      )
    }

    // Send Discord notification asynchronously (don't block the response)
    const showData: ShowData = {
      id: data.id,
      title: data.title,
      date_time: data.date_time,
      venue: data.venue,
      city: data.city
    }
    
    // Send notification asynchronously - don't await to avoid blocking the response
    discordService.sendNotificationAsync('updated-show', showData)

    return NextResponse.json(data)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
