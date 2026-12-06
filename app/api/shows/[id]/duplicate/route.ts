import { uuidParam } from '@/lib/api-schemas'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { discordService, type ShowData } from '@/lib/discord'
import { lineupEntryFromShowArtist } from '@/lib/entities'
import { saveShow } from '@/lib/show-entities'

export async function POST(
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

    // Get the original show
    const { data: originalShow, error: fetchError } = await supabase
      .from('shows')
      .select('*')
      .eq('id', id)
      .single()

    if (fetchError) {
      console.error('Error fetching original show:', fetchError)
      return NextResponse.json(
        { error: 'Show not found' },
        { status: 404 }
      )
    }

    if (!originalShow) {
      return NextResponse.json(
        { error: 'Show not found' },
        { status: 404 }
      )
    }

    // Same artists, billing and order as the original, linked to the same identities (Phase 6, DEC-137). Entries without
    // a billed name cannot be saved and are left out; legacy positions become Support (lineupEntryFromShowArtist).
    const sourceLineup = Array.isArray(originalShow.show_artists) ? originalShow.show_artists : []
    const entries = sourceLineup
      .filter((entry: unknown): entry is { artist: string; position: string } =>
        !!entry && typeof (entry as { artist?: unknown }).artist === 'string' && (entry as { artist: string }).artist.trim() !== '' &&
        typeof (entry as { position?: unknown }).position === 'string')
      .map(lineupEntryFromShowArtist)
      .slice(0, 50)

    // The copy and its lineup are created in one transaction (public.save_show, B-54); nothing is created on failure.
    const saved = await saveShow(supabase, null, {
      title: originalShow.title,
      date_time: originalShow.date_time,
      time_local: originalShow.time_local,
      city: originalShow.city,
      venue: originalShow.venue,
      ticket_url: originalShow.ticket_url,
      // The official provider is show data and is copied. Personal ticket records never are: they belong to
      // members and key on the show id, so the duplicate starts with no status and no resolved question.
      ticket_provider: originalShow.ticket_provider ?? null,
      google_photos_url: originalShow.google_photos_url,
      poster_url: originalShow.poster_url,
      notes: originalShow.notes,
      // The venue identity is copied; membership of a group of dates is not.
      venue_id: originalShow.venue_id ?? null,
    }, entries)

    if (!saved.ok) {
      return NextResponse.json(
        { error: saved.status === 500 ? 'Could not duplicate show' : saved.error },
        { status: saved.status }
      )
    }
    const duplicate = saved.show

    // Send Discord notification asynchronously (don't block the response)
    if (duplicate) {
      const showData: ShowData = {
        id: duplicate.id,
        title: duplicate.title,
        date_time: duplicate.date_time,
        venue: duplicate.venue,
        city: duplicate.city
      }
      
      // Send notification asynchronously - don't await to avoid blocking the response
      discordService.sendNotificationAsync('new-show', showData)
    }

    return NextResponse.json(duplicate)
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
