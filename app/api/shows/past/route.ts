import { NextRequest, NextResponse } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { shapeShows, SHOW_WITH_PEOPLE, type ShowRow } from '@/lib/show-read'
import { parsePagination } from '@/lib/api-schemas'
import { z } from 'zod'
import { NOT_POSTPONED, pastShowMonths, pastShowPage } from '@/lib/past-shows.server'
import { logStatisticsError, memberDirectory } from '@/lib/statistics-read'
import { PAST_RSVP_FILTERS } from '@/lib/show-list-filters'
import { readShowListTiming } from '@/lib/show-list-timing.server'

const sortModes = z.enum(['soonest', 'latest'])

/** Most extra past dates returned for series that appear on the page. Beyond this the grouped view falls back to the page alone. */
const SERIES_COMPLETION_LIMIT = 300

export const GET = memberGet(async ({ supabase, user }, request: NextRequest) => {
  try {
    const { searchParams } = new URL(request.url)
    const sort = sortModes.safeParse(searchParams.get('sort') ?? 'latest')
    if (!sort.success) return NextResponse.json({ error: 'Invalid show sort' }, { status: 400 })
    const pagination = parsePagination(searchParams, { defaultLimit: 20, maxLimit: 100 })
    if (!pagination.success) {
      return NextResponse.json({ error: pagination.error }, { status: 400 })
    }
    const { page, limit } = pagination.data
    const offset = (page - 1) * limit

    // A search or an answer filter is applied to the whole past list before it is paged (FT-0345), by the same rule the
    // page uses. Without either, the list is read as it always was.
    const search = (searchParams.get('search') ?? '').trim().slice(0, 100)
    const rsvpParam = searchParams.get('rsvp') ?? 'all'
    const rsvp = PAST_RSVP_FILTERS.find((value) => value === rsvpParam)
    if (!rsvp) return NextResponse.json({ error: 'Invalid answer filter' }, { status: 400 })
    const narrowed = search !== '' || rsvp !== 'all'
    const instant = new Date()
    const now = instant.toISOString()
    const timing = await readShowListTiming(supabase, instant)
    const ongoingIds = [...timing.ongoing.keys()]

    void memberDirectory(supabase)
    // `months=1` with the first page: what every month of the same list holds, in the same answer instead of a request of its
    // own, and read at the same time as the page. Without it the list still loads; the headings only lose their counts.
    const monthsRead = searchParams.get('months') === '1' && page === 1
      ? pastShowMonths(supabase, user.id, { search, rsvp, now, ongoing: timing.ongoing }).catch((error) => { logStatisticsError('past months', error); return null })
      : null

    let narrowedPage: { ids: string[]; total: number } | null = null
    if (narrowed) {
      try {
        // One database call answers the page and the total (MIG-098); a database without it reads every match, as before.
        narrowedPage = await pastShowPage(supabase, user.id, { search, rsvp, sort: sort.data, now, offset, limit }, timing)
      } catch (error) {
        console.error('Database error:', error)
        return NextResponse.json({ error: 'Could not load past shows' }, { status: 500 })
      }
    }
    const pageIds = narrowedPage?.ids ?? null

    // Sort across the full past list before paginating.
    const past = () => {
      const query = supabase.from('shows').select(SHOW_WITH_PEOPLE, { count: 'exact' }).lt('date_time', now).or(NOT_POSTPONED)
      return ongoingIds.length ? query.not('id', 'in', `(${ongoingIds.join(',')})`) : query
    }
    const { data: read, error: showsError, count: readCount } = pageIds && pageIds.length === 0
      ? { data: [], error: null, count: 0 }
      : await (pageIds
        ? supabase.from('shows').select(SHOW_WITH_PEOPLE, { count: 'exact' }).in('id', pageIds)
        : past()
          .order('date_time', { ascending: sort.data === 'soonest' })
          .order('id', { ascending: true })
          .range(offset, offset + limit - 1))
    const count = narrowedPage ? narrowedPage.total : readCount
    // Rows read by id come back in no promised order: put them in the list's order.
    const shows = pageIds && read ? [...read as unknown as ShowRow[]].sort((a, b) => pageIds.indexOf(a.id) - pageIds.indexOf(b.id)) : read

    if (showsError) {
      console.error('Database error:', showsError)
      return NextResponse.json(
        { error: 'Could not load past shows' },
        { status: 500 }
      )
    }

    const rows = (shows ?? []) as unknown as ShowRow[]
    const shaping = shapeShows(supabase, rows, user.id)
    shaping.catch(() => {}) // awaited below; a failure while the rest of the series is read is not unhandled

    // Grouped view only (`group=1`): the rest of the past dates of any series that appears on this page, in ONE query,
    // so a series card can show its complete past history. They are returned apart from `shows`, so the ungrouped
    // list, its page boundaries and its offsets are exactly what they were. Capped; past the cap the client shows
    // this page's dates only (`seriesShowsTruncated`) rather than a silently incomplete group.
    let extraRows: ShowRow[] = []
    let seriesShowsTruncated = false
    if (searchParams.get('group') === '1') {
      const seriesIds = [...new Set(rows.map((show) => show.series_id).filter((value): value is string => Boolean(value)))]
      if (seriesIds.length > 0) {
        const { data: extra, error: extraError } = await supabase
          .from('shows')
          .select(SHOW_WITH_PEOPLE)
          .in('series_id', seriesIds)
          .lt('date_time', now)
          .or(NOT_POSTPONED)
          .not('id', 'in', `(${[...rows.map((show) => show.id), ...ongoingIds].join(',')})`)
          .order('date_time', { ascending: sort.data === 'soonest' })
          .order('id', { ascending: true })
          .limit(SERIES_COMPLETION_LIMIT + 1)
        if (extraError) {
          console.error('Database error:', extraError)
          seriesShowsTruncated = true
        } else {
          seriesShowsTruncated = (extra?.length ?? 0) > SERIES_COMPLETION_LIMIT
          extraRows = seriesShowsTruncated ? [] : (extra ?? []) as unknown as ShowRow[]
        }
      }
    }

    const [processedShows, seriesShows] = await Promise.all([shaping, shapeShows(supabase, extraRows, user.id)])

    const totalPages = Math.ceil((count || 0) / limit)
    const months = await monthsRead

    const response = NextResponse.json({
      shows: processedShows,
      ...(searchParams.get('group') === '1' ? { seriesShows, seriesShowsTruncated } : {}),
      ...(months ? { months } : {}),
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
})
