import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { VENUE_COLUMNS, entityWriteError } from '@/lib/entities'
import { venuePatchSchema } from '@/lib/entity-schemas'
import { entityShowStats } from '@/lib/entity-stats'
import { SHOW_WITH_MEMBER_DATA, shapeShows } from '@/lib/show-read'
import { readAll, readShowRsvps, rsvpsByShow } from '@/lib/statistics-read'

// One venue identity (DEC-137), always through the member's session. Editing is open to members. Deleting is decided by
// the database: RLS lets only administrators delete, and the shows foreign key (RESTRICT) refuses a venue any show
// uses, so this route only translates the outcome.

async function readId(params: Promise<{ id: string }>) {
  const parsed = uuidParam.safeParse((await params).id)
  return parsed.success ? parsed.data : null
}

/**
 * One venue. With ?view=page, the venue page payload (/venues/[uuid]): its shows with the member's own data and
 * community and personal statistics, all read through the member's session.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid venue ID' }, { status: 400 })
    const { data, error } = await supabase.from('venues').select(VENUE_COLUMNS).eq('id', id).maybeSingle()
    if (error) {
      console.error('Error reading venue:', error)
      return NextResponse.json({ error: 'Could not load the venue' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Venue not found' }, { status: 404 })
    if (new URL(request.url).searchParams.get('view') !== 'page') return NextResponse.json({ venue: data })

    // Every show at the venue (MAINT-15 part B): complete pages, verified against the exact count, or a visible error.
    let rows: Array<Record<string, unknown> & { id: string }>
    try {
      rows = await readAll<Record<string, unknown> & { id: string }>((from, to) => supabase
        .from('shows')
        .select(SHOW_WITH_MEMBER_DATA, { count: 'exact' })
        .eq('show_ticket_private.user_id', user.id)
        .eq('venue_id', id)
        .order('date_time', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to), (row) => row.id)
    } catch (showsError) {
      console.error('Error reading venue shows:', showsError)
      return NextResponse.json({ error: 'Could not load venue shows' }, { status: 500 })
    }
    const showRows = rows as unknown as Parameters<typeof shapeShows>[1]
    const rsvps = await readShowRsvps(supabase, showRows.map((show) => show.id))
    const byShow = rsvpsByShow(rsvps)
    const stats = entityShowStats(showRows.map((show) => ({ ...show, rsvps: byShow.get(show.id) ?? [] })), user.id)
    const shows = await shapeShows(supabase, showRows, user.id, rsvps)
    return NextResponse.json({ venue: data, stats, shows }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    console.error('Error in GET /api/venues/[id]:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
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
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = await readId(params)
    if (!id) return NextResponse.json({ error: 'Invalid venue ID' }, { status: 400 })

    const { data: venue } = await supabase.from('venues').select('id').eq('id', id).maybeSingle()
    if (!venue) return NextResponse.json({ error: 'Venue not found' }, { status: 404 })

    const { data, error } = await supabase.from('venues').delete().eq('id', id).select('id')
    if (error) {
      if (error.code === '23503') return NextResponse.json({ error: 'Shows use this venue, so it cannot be deleted.' }, { status: 409 })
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
