import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { readWallPage } from '@/lib/member-profile-read'
import { logStatisticsError } from '@/lib/statistics-read'
import { getAuthenticatedUser } from '@/lib/supabase/server'

const querySchema = z.object({
  year: z.coerce.number().int().min(1900).max(2200).optional(),
  with: z.literal('me').optional(),
  offset: z.coerce.number().int().min(0).max(100000).default(0),
}).refine((query) => (query.year === undefined) !== (query.with === undefined), 'Choose a year or shared shows')

/**
 * GET /api/members/[id]/shows: a page of the shows a member attended, in one year (`year`) or with the viewer (`with=me`), for the
 * poster wall of their community profile. Who the viewer is comes from the session; everything is read as that member, so the
 * database decides what they may see. Only show-level fields and whether the viewer was there too are returned.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const id = uuidParam.safeParse((await params).id)
  const query = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams))
  if (!id.success || !query.success) return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  try {
    const page = await readWallPage(supabase, id.data, user.id, query.data.year === undefined ? { together: true } : { year: query.data.year }, query.data.offset)
    return NextResponse.json(page, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    logStatisticsError('member shows', error)
    return NextResponse.json({ error: 'Could not load these shows' }, { status: 500 })
  }
}
