import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchRsvpMemberIdentities, summarizeRsvps, type RawRsvpRow } from '@/lib/rsvp-display'
import { parsePagination } from '@/lib/api-schemas'
import { SERIES_EMBED } from '@/lib/series'
import { z } from 'zod'

const sortModes = z.enum(['soonest', 'latest'])

/** Most extra past dates returned for series that appear on the page. Beyond this the grouped view falls back to the page alone. */
const SERIES_COMPLETION_LIMIT = 300

export async function GET(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const sort = sortModes.safeParse(searchParams.get('sort') ?? 'latest')
    if (!sort.success) return NextResponse.json({ error: 'Invalid show sort' }, { status: 400 })
    const pagination = parsePagination(searchParams, { defaultLimit: 20, maxLimit: 100 })
    if (!pagination.success) {
      return NextResponse.json({ error: pagination.error }, { status: 400 })
    }
    const { page, limit } = pagination.data
    const offset = (page - 1) * limit

    // Sort across the full past list before paginating.
    const { data: shows, error: showsError, count } = await supabase
      .from('shows')
      .select(`
        *,
        ${SERIES_EMBED},
        rsvps(name, status, user_id)
      `, { count: 'exact' })
      .lt('date_time', new Date().toISOString())
      .order('date_time', { ascending: sort.data === 'soonest' })
      .order('id', { ascending: true })
      .range(offset, offset + limit - 1)

    if (showsError) {
      console.error('Database error:', showsError)
      return NextResponse.json(
        { error: 'Failed to fetch past shows' },
        { status: 500 }
      )
    }

    const rows = shows ?? []

    // Grouped view only (`group=1`): the rest of the past dates of any series that appears on this page, in ONE query,
    // so a series card can show its complete past history. They are returned apart from `shows`, so the ungrouped
    // list, its page boundaries and its offsets are exactly what they were. Capped; past the cap the client shows
    // this page's dates only (`seriesShowsTruncated`) rather than a silently incomplete group.
    let extraRows: typeof rows = []
    let seriesShowsTruncated = false
    if (searchParams.get('group') === '1') {
      const seriesIds = [...new Set(rows.map((show) => show.series_id).filter((value): value is string => Boolean(value)))]
      if (seriesIds.length > 0) {
        const { data: extra, error: extraError } = await supabase
          .from('shows')
          .select(`*, ${SERIES_EMBED}, rsvps(name, status, user_id)`)
          .in('series_id', seriesIds)
          .lt('date_time', new Date().toISOString())
          .not('id', 'in', `(${rows.map((show) => show.id).join(',')})`)
          .order('date_time', { ascending: sort.data === 'soonest' })
          .order('id', { ascending: true })
          .limit(SERIES_COMPLETION_LIMIT + 1)
        if (extraError) {
          console.error('Database error:', extraError)
          seriesShowsTruncated = true
        } else {
          seriesShowsTruncated = (extra?.length ?? 0) > SERIES_COMPLETION_LIMIT
          extraRows = seriesShowsTruncated ? [] : (extra ?? [])
        }
      }
    }

    const profiles = await fetchRsvpMemberIdentities(supabase, [...rows, ...extraRows].flatMap((show) => show.rsvps ?? []))
    const shape = (list: typeof rows) => list.map(({ rsvps, ...show }) => ({
      ...show,
      ...summarizeRsvps((rsvps ?? []) as RawRsvpRow[], profiles, user.id),
    }))
    const processedShows = shape(rows)

    const totalPages = Math.ceil((count || 0) / limit)

    const response = NextResponse.json({
      shows: processedShows,
      ...(searchParams.get('group') === '1' ? { seriesShows: shape(extraRows), seriesShowsTruncated } : {}),
      pagination: {
        page,
        limit,
        total: count || 0,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1
      }
    })

    // The response now carries the caller's own myStatus — no longer safe to
    // cache publicly/shared (proxy.ts applies the same private,no-store
    // policy to every authenticated API response; set explicitly here too).
    response.headers.set('Cache-Control', 'private, no-store')

    return response
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
