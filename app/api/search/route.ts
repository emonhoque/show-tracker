import { NextRequest, NextResponse } from 'next/server'
import type { MemberSession } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { VENUE_PLACE_EMBED, type VenuePlace } from '@/lib/place-label'
import { globalSearchQuery, searchGroups, type SearchRows } from '@/lib/global-search'

// Global search (Phase 8A.1). Runs on the member's own session: public.global_search is SECURITY INVOKER, so RLS and
// the table grants decide what can be found. No privileged client.

const PRIVATE = { 'Cache-Control': 'private, no-store' }

type Session = MemberSession['supabase']
type FoundPlace = VenuePlace & { time_zone?: string | null }

/**
 * The region, country and time zone behind the found shows and venues, which public.global_search does not return, so a place reads as it does
 * on its page (FT-0368). Two small reads for the whole answer; a failure leaves the stored city text.
 */
async function readPlaces(supabase: Session, rows: SearchRows): Promise<Map<string, FoundPlace>> {
  const places = new Map<string, FoundPlace>()
  try {
    const showIds = rows.shows.map((row) => row.id)
    const venueIds = rows.venues.map((row) => row.id)
    const [shows, venues] = await Promise.all([
      showIds.length ? supabase.from('shows').select(`id, ${VENUE_PLACE_EMBED}, zone:venues(time_zone)`).in('id', showIds) : null,
      venueIds.length ? supabase.from('venues').select('id, region, country').in('id', venueIds) : null,
    ])
    for (const row of (shows?.data ?? []) as unknown as Array<{ id: string; venue_place: VenuePlace | null; zone: { time_zone: string | null } | null }>) if (row.venue_place) places.set(row.id, { ...row.venue_place, ...row.zone })
    for (const row of (venues?.data ?? []) as Array<{ id: string } & VenuePlace>) places.set(row.id, { region: row.region, country: row.country })
  } catch { /* the stored text is shown */ }
  return places
}

export const GET = memberGet(async ({ supabase }, request: NextRequest) => {
  try {
    const parsed = globalSearchQuery.safeParse(new URL(request.url).searchParams.get('q'))
    if (!parsed.success) {
      return NextResponse.json({ error: 'Search with 2 to 60 characters.' }, { status: 400, headers: PRIVATE })
    }

    const { data, error } = await supabase.rpc('global_search', { p_query: parsed.data })
    if (error || !data) {
      // Backend messages and exception objects may contain the search text.
      console.error('Global search RPC failed:', error?.code)
      return NextResponse.json({ error: 'Search failed' }, { status: 500, headers: PRIVATE })
    }
    const rows = data as SearchRows
    return NextResponse.json({ groups: searchGroups(rows, await readPlaces(supabase, rows)) }, { headers: PRIVATE })
  } catch {
    console.error('Unexpected failure in GET /api/search')
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: PRIVATE })
  }
})
