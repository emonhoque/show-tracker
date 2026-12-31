import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { entityWriteError } from '@/lib/entities'
import { SERIES_COLUMNS } from '@/lib/series'
import { seriesCreateSchema } from '@/lib/series-schemas'
import { goesAhead, type LifecycleStatus } from '@/lib/show-lifecycle'
import type { SeriesRef } from '@/lib/types'
import { signInNotChecked } from '@/lib/auth/refusal'
import { createRequest, madeBefore, once } from '@/lib/create-once.server'

const PRIVATE = { 'Cache-Control': 'private, no-store' }

type SeriesRow = SeriesRef & { shows: { date_time: string; lifecycle_status: LifecycleStatus | null; zone: { time_zone: string | null } | null }[] | null }

/** Every series, with how many dates it has and its first/last date, for the Tour or festival field. Empty series are included. */
export const GET = memberGet(async ({ supabase }) => {
  try {
    const { data, error } = await supabase
      .from('show_series')
      .select(`${SERIES_COLUMNS}, shows(date_time, lifecycle_status, zone:venues(time_zone))`)
      .order('name', { ascending: true })
      .order('id', { ascending: true })
    if (error) {
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not load groups' }, { status: 500 })
    }

    const series = ((data ?? []) as unknown as SeriesRow[]).map(({ shows, ...row }) => {
      const listed = (shows ?? []).sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time))
      // The dates that take place say when the group is; only a group without any is described by the others.
      const held = listed.filter(goesAhead), dates = held.length > 0 ? held : listed
      const [first, last] = [dates[0], dates.at(-1)]
      return {
        ...row, show_count: listed.length, postponed: listed.some((show) => show.lifecycle_status === 'postponed'), first_date: first?.date_time ?? null, last_date: last?.date_time ?? null,
        first_zone: first?.zone?.time_zone ?? null, last_zone: last?.zone?.time_zone ?? null,
      }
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

    const create = createRequest(request, user.id)
    let { data: series, error } = await once(supabase.from('show_series').insert(parsed.data).select(SERIES_COLUMNS).single(), create)
    const made = madeBefore('show_series', error, create)
    if (made) ({ data: series, error } = await supabase.from('show_series').select(SERIES_COLUMNS).eq('id', made).single())
    if (error || !series) {
      const mapped = entityWriteError(error)
      if (mapped.status === 429 || mapped.status === 503) return NextResponse.json({ error: mapped.message }, { status: mapped.status })
      console.error('Database error:', error)
      return NextResponse.json({ error: 'Could not create the group' }, { status: 500 })
    }
    return NextResponse.json({ series }, { status: 201, headers: PRIVATE })
  } catch (error) {
    console.error('API error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
