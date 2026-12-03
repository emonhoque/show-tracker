import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { fetchProfileDisplayNames, rsvpDisplayName } from '@/lib/rsvp-display'
import type { RSVPSummary } from '@/lib/types'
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

    const allRsvps = (shows || []).flatMap((show) => show.rsvps || [])
    const profileNames = await fetchProfileDisplayNames(supabase, allRsvps)

    // Process shows and organize RSVPs
    const processedShows = (shows || []).map(show => {
      const rsvps: RSVPSummary = {
        going: [],
        maybe: [],
        not_going: []
      }
      let myStatus: 'going' | 'maybe' | 'not_going' | null = null

      // Group RSVPs by status
      if (show.rsvps && Array.isArray(show.rsvps)) {
        show.rsvps.forEach((rsvp: { name: string | null; status: 'going' | 'maybe' | 'not_going'; user_id: string | null }) => {
          const name = rsvpDisplayName(rsvp, profileNames)
          if (rsvp.status === 'going') {
            rsvps.going.push(name)
          } else if (rsvp.status === 'maybe') {
            rsvps.maybe.push(name)
          } else if (rsvp.status === 'not_going') {
            rsvps.not_going.push(name)
          }
          if (rsvp.user_id === user.id) {
            myStatus = rsvp.status
          }
        })
      }

      // Remove rsvps from the show object and add processed rsvps
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { rsvps: _rsvps, ...showWithoutRsvps } = show
      return {
        ...showWithoutRsvps,
        rsvps,
        myStatus
      }
    })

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
