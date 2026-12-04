import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchRsvpMemberIdentities, summarizeRsvps, type RawRsvpRow } from '@/lib/rsvp-display'
import { parsePagination } from '@/lib/api-schemas'
import { z } from 'zod'

const sortModes = z.enum(['soonest', 'latest'])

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
    const profiles = await fetchRsvpMemberIdentities(supabase, rows.flatMap((show) => show.rsvps ?? []))
    const processedShows = rows.map(({ rsvps, ...show }) => ({
      ...show,
      ...summarizeRsvps((rsvps ?? []) as RawRsvpRow[], profiles, user.id),
    }))

    const totalPages = Math.ceil((count || 0) / limit)

    const response = NextResponse.json({
      shows: processedShows,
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
