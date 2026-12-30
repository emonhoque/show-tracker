import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { reply } from '@/lib/companion/api.server'
import { memberGet } from '@/lib/supabase/member-get'
import { readFestivalCompanion } from '@/lib/companion/read.server'
import { whileOn } from '@/lib/feature-gate.server'

/*
 * Festival Mode for one festival group (FT-0174): every day (a show) with the member's RSVP and ticket, each day's published
 * timetable and day-of information, who plans which set and the member's own festival checklist. A group that is not a
 * festival is not found.
 *
 * GET
 */
export const GET = whileOn('festival_mode', memberGet(async ({ supabase, user }, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  try {
    const seriesId = uuidParam.safeParse((await params).id)
    if (!seriesId.success) return reply({ error: 'Invalid festival ID' }, 400)
    const result = await readFestivalCompanion(supabase, user.id, seriesId.data)
    if (result.status === 'missing') return reply({ error: 'Festival not found' }, 404)
    if (result.status === 'error') return reply({ error: 'Could not load the festival' }, 500)
    return reply(result.data)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}))
