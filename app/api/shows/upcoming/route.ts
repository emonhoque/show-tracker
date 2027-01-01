import { NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { SHOW_WITH_MEMBER_DATA, shapeShows } from '@/lib/show-read'
import { memberDirectory, readAll } from '@/lib/statistics-read'
import { markOngoingShows, readShowListTiming } from '@/lib/show-list-timing.server'

export const GET = memberGet(async ({ supabase, user }) => {
  try {
    void memberDirectory(supabase)
    const now = new Date()
    const { ongoing } = await readShowListTiming(supabase, now)
    const upcoming = [`date_time.gte.${now.toISOString()}`, 'lifecycle_status.eq.postponed']
    if (ongoing.size > 0) upcoming.push(`id.in.(${[...ongoing.keys()].join(',')})`)
    // Read in verified pages of 500 (exact counts): a server row limit, a changed total or an overlapping page fails the read
    // instead of silently dropping shows. Order is by start, then id, so the pages are stable.
    let shows: Awaited<ReturnType<typeof readAll<Record<string, unknown> & { id: string }>>>
    try {
      shows = await readAll<Record<string, unknown> & { id: string }>(
        (from, to) => supabase
          .from('shows')
          .select(SHOW_WITH_MEMBER_DATA, { count: 'exact' })
          // The private relation is owner-only by RLS; the filter states the same intent.
          .eq('show_ticket_private.user_id', user.id)
          .or(upcoming.join(','))
          .order('date_time', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: (Record<string, unknown> & { id: string })[] | null; error: { message: string } | null; count: number | null }>,
        (row) => row.id,
      )
    } catch (showsError) {
      console.error('Database error:', showsError)
      return NextResponse.json(
        { error: 'Could not load upcoming shows' },
        { status: 500 }
      )
    }

    const processedShows = await shapeShows(supabase, shows as unknown as Parameters<typeof shapeShows>[1], user.id)

    const response = NextResponse.json(markOngoingShows(processedShows, ongoing))

    // No caching for upcoming shows to ensure real-time updates
    response.headers.set('Cache-Control', 'private, no-store')

    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
})
