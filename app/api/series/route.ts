import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { SERIES_COLUMNS } from '@/lib/series'
import { seriesCreateSchema } from '@/lib/series-schemas'
import type { SeriesRef } from '@/lib/types'
import { signInNotChecked } from '@/lib/auth/refusal'

const PRIVATE = { 'Cache-Control': 'private, no-store' }

type SeriesRow = SeriesRef & { shows: { date_time: string }[] | null }

/** Every series, with how many dates it has and its first/last date, for the Tour or festival field. Empty series are included. */
export const GET = memberGet(async ({ supabase }) => {
  try {
    const { data, error } = await supabase
      .from('show_series')
      .select(`${SERIES_COLUMNS}, shows(date_time)`)
      .order('name', { ascending: true })
      .order('id', { ascending: true })
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not load groups' }, { status: 500 })
    }

    const series = ((data ?? []) as unknown as SeriesRow[]).map(({ shows, ...row }) => {
      const times = (shows ?? []).map((show) => show.date_time).sort()
      return { ...row, show_count: times.length, first_date: times[0] ?? null, last_date: times.at(-1) ?? null }
    })
    return NextResponse.json({ series }, { headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
})

/**
 * Creates an empty series. Placing a show in it is the show's own save (Add/Edit Show send `series_id`) or the
 * series page's "Add existing shows": a separate write, so a failure there never hides that the series exists.
 */
export async function POST(request: NextRequest) {
  try {
    const { supabase, user } = await getAuthenticatedUser()
    if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
    }
    const parsed = seriesCreateSchema.safeParse(body)
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid group' }, { status: 400 })

    const { data: series, error } = await supabase.from('show_series').insert(parsed.data).select(SERIES_COLUMNS).single()
    if (error || !series) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not create the group' }, { status: 500 })
    }
    return NextResponse.json({ series }, { status: 201, headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
