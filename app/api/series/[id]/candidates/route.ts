import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { VENUE_PLACE_EMBED } from '@/lib/place-label'
import { getAuthenticatedUser } from '@/lib/supabase/server'

const LIMIT = 30

/** Shows that belong to no series yet, newest first, optionally narrowed by title/venue/city text. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    // Strip characters that are syntax in a PostgREST filter list or an ilike pattern.
    const q = (new URL(request.url).searchParams.get('q') ?? '').replace(/[^\p{L}\p{N} '’.-]/gu, ' ').trim().slice(0, 60)

    let query = supabase.from('shows').select(`id, title, date_time, venue, city, poster_url, ${VENUE_PLACE_EMBED}`).is('series_id', null)
    if (q) query = query.or(`title.ilike.%${q}%,venue.ilike.%${q}%,city.ilike.%${q}%`)
    const { data, error } = await query.order('date_time', { ascending: false }).order('id', { ascending: true }).limit(LIMIT)
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not search shows' }, { status: 500 })
    }
    return NextResponse.json({ shows: data ?? [] }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
