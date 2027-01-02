import { NextRequest } from 'next/server'
import { permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, jsonBody, reply } from '@/lib/companion/api.server'
import { memberGet } from '@/lib/supabase/member-get'
import { readShowCompanion } from '@/lib/companion/read.server'
import { dayOfDetailsInput } from '@/lib/companion/schedule-schemas'
import { whileOn } from '@/lib/feature-gate.server'
import { updateOrInsert } from '@/lib/supabase/update-or-insert'

/*
 * Concert Day Mode for one show (FT-0172).
 *
 * GET  the show with the member's RSVP and ticket, its lineup, published timetable, who plans which set, the day-of
 *      information, the venue address and the member's own checklist.
 * PUT  { details?, auto_tab? }  whoever may manage shows: the day-of information and whether the companion opens in the
 *      navigation by itself. What is left out stays as it is (save_show_companion and the table rules ask again, MIG-164).
 */

export const GET = whileOn('concert_day', memberGet(async ({ supabase, user }, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  try {
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
    const result = await readShowCompanion(supabase, user.id, showId.data)
    if (result.status === 'missing') return reply({ error: 'Show not found' }, 404)
    if (result.status === 'error') return reply({ error: 'Could not load the show' }, 500)
    return reply(result.data)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}))

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('shows.manage')
    if (!session.ok) return session.response
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
    const parsed = dayOfDetailsInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid details' }, 400)
    const { details, auto_tab } = parsed.data
    const { error } = details !== undefined && auto_tab !== undefined
      ? await session.supabase.rpc('save_show_companion', { p_show_id: showId.data, p_details: details, p_hidden: !auto_tab })
      : await updateOrInsert(session.supabase, 'show_companion', { show_id: showId.data }, details !== undefined ? { details } : { hidden: !auto_tab })
    if (error) return companionFailure(error, 'day-of information')
    return reply({ ok: true })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}
