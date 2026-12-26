import { NextResponse, type NextRequest } from 'next/server'
import { memberGet } from '@/lib/supabase/member-get'
import { requestedYear } from '@/lib/member-spending'
import { readMyShows } from '@/lib/my-shows.server'
import { logStatisticsError } from '@/lib/statistics-read'

// GET /api/my-shows?year=<year>|all: the signed-in member's own shows for My Shows (FT-0385), on their own session. It never reads or
// answers an expense; those stay with /api/costs/shows and /api/shows/[id]/costs.
export const GET = memberGet(async ({ supabase, user }, request: NextRequest) => {
  const now = new Date()
  const param = new URL(request.url).searchParams.get('year')
  const year = param === 'all' ? param : requestedYear(param, now)
  if (year === null) return NextResponse.json({ error: 'Invalid year' }, { status: 400 })
  try {
    return NextResponse.json(await readMyShows(supabase, user.id, year, now), { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    logStatisticsError('my shows', error)
    return NextResponse.json({ error: 'Could not load your shows' }, { status: 500 })
  }
})
