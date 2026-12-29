import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { VENUE_COLUMNS, VENUE_FULL_COLUMNS, entityWriteError, type VenueIdentity } from '@/lib/entities'
import { venuePatchSchema } from '@/lib/entity-schemas'
import { entityShowStats } from '@/lib/entity-stats'
import { rowRsvps, SHOW_WITH_MEMBER_DATA, shapeShows } from '@/lib/show-read'
import { lineupsByShow, memberDirectory, readAll, readLineups, readOverrides, rsvpsByShow } from '@/lib/statistics-read'
import { isAttended } from '@/lib/attendance'
import { artistsSeenHere } from '@/lib/artists-seen-here'
import { readVenueStamp } from '@/lib/passport.server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { readGuideAccess, venueAsShown } from '@/lib/venue-guide-access.server'

// One venue identity (DEC-137), always through the member's session. Editing is open to members. Deleting is decided by
// the database: RLS lets only administrators delete, and the shows foreign key (RESTRICT) refuses a venue any show
// uses, so this route only translates the outcome.

async function readId(params: Promise<{ id: string }>) {
  const parsed = uuidParam.safeParse((await params).id)
  return parsed.success ? parsed.data : null
}

/**
 * One venue. With ?view=page, the venue page payload (/venues/[uuid]): its shows with the member's own data, community and
 * personal statistics, and what is the viewer's alone: the artists they saw there and their Passport stamp (FT-0377). All of it
 * is read through the member's session. Its guide is in it only while the guides are shown (lib/venue-guide-access.server.ts).
 */
export const GET = memberGet(async ({ supabase, user }, request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  try {
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid venue ID' }, { status: 400 })
    const wantsPage = new URL(request.url).searchParams.get('view') === 'page'
    // Every show at the venue (MAINT-15 part B): complete pages, verified against the exact count, or a visible error. Read beside
    // the venue itself.
    if (wantsPage) void memberDirectory(supabase)
    const showsRead = !wantsPage ? null : readAll<Record<string, unknown> & { id: string }>((from, to) => supabase
      .from('shows')
      .select(SHOW_WITH_MEMBER_DATA, { count: 'exact' })
      .eq('show_ticket_private.user_id', user.id)
      .eq('venue_id', id)
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to), (row) => row.id)
    showsRead?.catch(() => {}) // reported below, once the venue itself is known to exist
    const [{ data: read, error }, guides] = await Promise.all([
      supabase.from('venues').select(wantsPage ? VENUE_FULL_COLUMNS : VENUE_COLUMNS).eq('id', id).maybeSingle<VenueIdentity>(),
      wantsPage ? readGuideAccess(supabase) : 'off' as const,
    ])
    if (error) {
      console.error('Error reading venue:', error)
      return NextResponse.json({ error: 'Could not load the venue' }, { status: 500 })
    }
    if (!read) return NextResponse.json({ error: 'Venue not found' }, { status: 404 })
    const data = venueAsShown(read, guides)
    if (!showsRead) return NextResponse.json({ venue: data })

    let rows: Array<Record<string, unknown> & { id: string }>
    try {
      rows = await showsRead
    } catch (showsError) {
      console.error('Error reading venue shows:', showsError)
      return NextResponse.json({ error: 'Could not load venue shows' }, { status: 500 })
    }
    const showRows = rows as unknown as Parameters<typeof shapeShows>[1]
    const rsvps = await rowRsvps(supabase, showRows)
    const byShow = rsvpsByShow(rsvps)
    const now = new Date()
    const stats = entityShowStats(showRows.map((show) => ({ ...show, rsvps: byShow.get(show.id) ?? [] })), user.id, now, true)
    const going = showRows.filter((show) => (byShow.get(show.id) ?? []).some((rsvp) => rsvp.user_id === user.id && rsvp.status === 'going'))
    const attended = going.filter((show) => isAttended(show.date_time, 'going', now))
    // The viewer's own extras run beside the rest and are read only when they were, or plan to be, here. The page works without
    // them: a failed one is logged and left out (`seenHere: null` says so on the page).
    const readSeenHere = async () => {
      const ids = attended.map((show) => show.id)
      const [lineups, overrides] = await Promise.all([readLineups(supabase, ids), readOverrides(supabase, ids)])
      // The overrides hold other members' selections too: only the viewer's own go any further.
      const mine = new Map(ids.flatMap((showId) => { const own = overrides.get(showId)?.get(user.id); return own ? [[showId, own] as const] : [] }))
      return { lineups: lineupsByShow(lineups), mine }
    }
    const optional = async <T,>(what: string, wanted: boolean, read: () => Promise<T>): Promise<T | null> => {
      if (!wanted) return null
      try { return await read() } catch (extraError) { console.error(`Error reading ${what}:`, extraError); return null }
    }
    const [shows, seen, stamp] = await Promise.all([
      shapeShows(supabase, showRows, user.id, rsvps),
      optional('artists seen at the venue', attended.length > 0, readSeenHere),
      optional('the venue stamp', going.length > 0, () => readVenueStamp(supabase, user.id, data, now)),
    ])
    const attendedIds = new Set(attended.map((show) => show.id))
    const seenHere = attended.length === 0 ? [] : seen && artistsSeenHere(shows.filter((show) => attendedIds.has(show.id)), seen.lineups, seen.mine)
    return NextResponse.json({ venue: data, stats, shows, seenHere, stamp }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/venues/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid venue ID' }, { status: 400 })
    const parsed = venuePatchSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 })
    }
    const { data, error } = await supabase.from('venues').update(parsed.data).eq('id', id).select(VENUE_COLUMNS)
    if (error) {
      const mapped = entityWriteError(error)
      if (mapped.status === 500) console.error('Error updating venue:', error)
      return NextResponse.json({ error: mapped.message }, { status: mapped.status })
    }
    if (!data || data.length === 0) return NextResponse.json({ error: 'Venue not found' }, { status: 404 })
    return NextResponse.json({ venue: data[0] })
  } catch (error) {
    console.error('Error in PATCH /api/venues/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid venue ID' }, { status: 400 })

    const { data: venue } = await supabase.from('venues').select('id').eq('id', id).maybeSingle()
    if (!venue) return NextResponse.json({ error: 'Venue not found' }, { status: 404 })

    const { data, error } = await supabase.from('venues').delete().eq('id', id).select('id')
    if (error) {
      if (error.code === '23503' || error.code === '23001') return NextResponse.json({ error: 'A show uses this venue, perhaps one in the recycling bin, so it cannot be deleted.' }, { status: 409 })
      const mapped = entityWriteError(error)
      if (mapped.status === 500) console.error('Error deleting venue:', error)
      return NextResponse.json({ error: mapped.message }, { status: mapped.status })
    }
    // Row-level security hides the row from a member's delete: nothing removed means not permitted.
    if (!data || data.length === 0) return NextResponse.json({ error: 'Only administrators can delete a venue.' }, { status: 403 })
    return NextResponse.json({ message: 'Venue deleted' })
  } catch (error) {
    console.error('Error in DELETE /api/venues/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
