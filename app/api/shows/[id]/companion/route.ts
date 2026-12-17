import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, companionSession, jsonBody, reply } from '@/lib/companion/api.server'
import { readShowCompanion } from '@/lib/companion/read.server'
import { dayOfDetailsInput } from '@/lib/companion/schedule'

/*
 * Concert Day Mode for one show (FT-0172).
 *
 * GET  the show with the member's RSVP and ticket, its lineup, published timetable, who plans which set, the day-of
 *      information, the venue address and the member's own checklist.
 * PUT  { details, auto_tab }  administrators: the day-of information and whether the companion opens in the navigation
 *      by itself (save_show_companion checks the administrator inside; RLS decides the write).
 */

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await companionSession()
    if (!session) return reply({ error: 'Unauthorized' }, 401)
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
    const result = await readShowCompanion(session.supabase, session.userId, showId.data)
    if (result.status === 'missing') return reply({ error: 'Show not found' }, 404)
    if (result.status === 'error') return reply({ error: 'Could not load the show' }, 500)
    return reply(result.data)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await companionSession()
    if (!session) return reply({ error: 'Unauthorized' }, 401)
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
    const parsed = dayOfDetailsInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid details' }, 400)
    const { error } = await session.supabase.rpc('save_show_companion', {
      p_show_id: showId.data, p_details: parsed.data.details, p_hidden: !parsed.data.auto_tab,
    })
    if (error) return companionFailure(error, 'day-of information')
    return reply({ ok: true })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}
