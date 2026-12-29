import { NextRequest, NextResponse } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { readFestivalBranding } from '@/lib/companion/branding.server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { SERIES_COLUMNS } from '@/lib/series'
import { seriesPatchSchema } from '@/lib/series-schemas'
import { SHOW_WITH_MEMBER_DATA, shapeShows } from '@/lib/show-read'
import { memberDirectory, readAll } from '@/lib/statistics-read'
import type { SupabaseClient } from '@supabase/supabase-js'
import { signInNotChecked } from '@/lib/auth/refusal'

const PRIVATE = { 'Cache-Control': 'private, no-store' }
type Ctx = { params: Promise<{ id: string }> }

async function seriesExists(supabase: SupabaseClient, id: string) {
  const { data } = await supabase.from('show_series').select('id').eq('id', id).maybeSingle()
  return Boolean(data)
}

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
    try {
      rows = await showsRead
    } catch (showsError) {
      console.error('Database error:', showsError)
      return NextResponse.json({ error: 'Could not load shows in this group' }, { status: 500 })
    }
    const shows = await shapeShows(supabase, rows as unknown as Parameters<typeof shapeShows>[1], user.id)
    const branding = series.type === 'festival' ? brandingRead.data ?? null : null
    // `viewerId` is the caller's own id, so the page can write "You" for them.
    return NextResponse.json({ series, shows, branding, viewerId: user.id }, { headers: PRIVATE })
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

/**
 * Admin-only, decided by the database (RLS), not by this route and not through the service role. The shows stay;
 * the foreign key sets their series to none, so attendance, expenses, badges and show counts are untouched.
 */
export async function DELETE(_request: NextRequest, { params }: Ctx) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const id = uuidParam.safeParse((await params).id)
    if (!id.success) return NextResponse.json({ error: 'Invalid group ID' }, { status: 400 })

    const { data, error } = await supabase.from('show_series').delete().eq('id', id.data).select('id')
    if (error) {
      if (error.code === '23503' || error.code === '23001') return NextResponse.json({ error: 'A show in the recycling bin still belongs to this group. Restore or delete it first.' }, { status: 409 })
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not delete the group' }, { status: 500 })
    }
    if ((data?.length ?? 0) === 0) {
      // Nothing deleted: it is gone already, or RLS withheld the delete from a non-admin.
      if (await seriesExists(supabase, id.data)) return NextResponse.json({ error: 'Only admins can delete a group' }, { status: 403 })
      return NextResponse.json({ error: 'Group not found' }, { status: 404 })
    }
    return NextResponse.json({ success: true }, { headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
