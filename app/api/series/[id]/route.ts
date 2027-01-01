import { NextRequest, NextResponse } from 'next/server'
import { adminReply, permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { readFestivalBranding } from '@/lib/companion/branding.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { SERIES_COLUMNS } from '@/lib/series'
import { seriesPatchSchema } from '@/lib/series-schemas'
import { SHOW_WITH_MEMBER_DATA, shapeShows } from '@/lib/show-read'
import { markOngoingShows, readShowListTiming } from '@/lib/show-list-timing.server'
import { memberDirectory, readAll } from '@/lib/statistics-read'
import { signInNotChecked } from '@/lib/auth/refusal'

const PRIVATE = { 'Cache-Control': 'private, no-store' }
type Ctx = { params: Promise<{ id: string }> }

/** A series with all of its dates in chronological order, each with the member's own RSVP and ticket data. */
export const GET = memberGet(async ({ supabase, user }, _request: NextRequest, { params }: Ctx) => {
  try {
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    // The group, its shows and a festival's own color (FT-0174) are independent reads, so they run together. The color is
    // decoration: a failed read leaves the page plain instead of failing it.
    void memberDirectory(supabase)
    const showsRead = readAll<Record<string, unknown> & { id: string }>((from, to) => supabase
      .from('shows')
      .select(SHOW_WITH_MEMBER_DATA, { count: 'exact' })
      .eq('show_ticket_private.user_id', user.id)
      .eq('series_id', id.data)
      .order('date_time', { ascending: true })
      .order('id', { ascending: true })
      .range(from, to), (row) => row.id)
    showsRead.catch(() => {}) // reported below, once the group itself is known to exist
    const [{ data: series, error }, brandingRead] = await Promise.all([
      supabase.from('show_series').select(SERIES_COLUMNS).eq('id', id.data).maybeSingle(),
      readFestivalBranding(supabase, id.data),
    ])
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not load the group' }, { status: 500 })
    }
    if (!series) return NextResponse.json({ error: 'Group not found' }, { status: 404 })

    // Every show of the group (MAINT-15 part B): complete pages, verified against the exact count, or a visible error.
    let rows: Array<Record<string, unknown> & { id: string }>
    let timing: Awaited<ReturnType<typeof readShowListTiming>>
    try {
      ;[rows, timing] = await Promise.all([showsRead, readShowListTiming(supabase, new Date(), id.data)])
    } catch (showsError) {
      console.error('Database error:', showsError)
      return NextResponse.json({ error: 'Could not load shows in this group' }, { status: 500 })
    }
    const shows = await shapeShows(supabase, rows as unknown as Parameters<typeof shapeShows>[1], user.id)
    const branding = series.type === 'festival' ? brandingRead.data ?? null : null
    // `viewerId` is the caller's own id, so the page can write "You" for them.
    return NextResponse.json({ series, shows: markOngoingShows(shows, timing.ongoing), branding, viewerId: user.id }, { headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

export async function PATCH(request: NextRequest, { params }: Ctx) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }
    const parsed = seriesPatchSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid group' }, { status: 400 })

    const { data, error } = await supabase.from('show_series').update(parsed.data).eq('id', id.data).select(SERIES_COLUMNS).maybeSingle()
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not update the group' }, { status: 500 })
    }
    if (!data) return NextResponse.json({ error: 'Group not found' }, { status: 404 })
    return NextResponse.json({ series: data }, { headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

const NOT_DELETED: Record<string, [number, string]> = {
  not_found: [404, 'Group not found'],
  recycled_show: [409, 'A show in the recycling bin still belongs to this group. Restore or delete it first.'],
  festival: [409, 'Members can record expenses for a whole festival, and those would go with it. Only a full administrator can delete it.'],
}

/**
 * For whoever may delete groups: public.delete_group (MIG-163) asks for the permission again, on the person's own session. The shows stay;
 * the foreign key sets their series to none, so attendance, expenses, badges and show counts are untouched.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    const session = await permissionSession('groups.delete')
    if (!session.ok) return session.response
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return adminReply({ error: 'Invalid group ID' }, 400)
    const { data: status, error } = await session.supabase.rpc('delete_group', { p_id: id.data })
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'You don’t have permission to delete groups.' }, 403)
      console.error('Database error:', error.code ?? 'unexpected')
      return adminReply({ error: 'Could not delete the group' }, 500)
    }
    if (status === 'deleted') return adminReply({ success: true })
    const [code, message] = NOT_DELETED[status as string] ?? [500, 'Could not delete the group']
    return adminReply({ error: message }, code)
  } catch (error) {
    console.error('API error:', error)
    return adminReply({ error: 'Internal server error' }, 500)
  }
}
