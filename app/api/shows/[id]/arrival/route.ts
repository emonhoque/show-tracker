import { NextRequest } from 'next/server'
import { z } from 'zod'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, companionSession, jsonBody, reply } from '@/lib/companion/api.server'
import { whileOn } from '@/lib/feature-gate.server'

/*
 * "I'm Here" (Live Mode, FT-0320, MIG-087): a member tells the others they have arrived at this show. A festival day is its own
 * show, so each day's check-in is independent. It is a momentary signal, never attendance: no RSVP, statistic, badge, Recap or
 * ticket is read or changed here, and no location is sent or stored. The member writes only their own row (RLS), and the
 * policy refuses a check-in far from the show's time.
 *
 * PUT  { arrived }   true checks in, false undoes it. Both are idempotent: a double tap or a second tab asks for the state it is in.
 */
const input = z.strictObject({ arrived: z.boolean() })

export const PUT = whileOn('concert_day', async function (request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await companionSession()
    if (session.refused) return session.refused
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
    const parsed = input.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: 'Invalid request' }, 400)
    const { supabase, userId } = session
    if (parsed.data.arrived) {
      const { error } = await supabase.from('companion_arrivals').insert({ user_id: userId, show_id: showId.data })
      if (error && error.code !== '23505') {
        // The policy refuses a show that does not exist or is not on now: the same answer for both.
        if (error.code === '42501') return reply({ error: 'You can check in from the day before the show until it is over.' }, 409)
        return companionFailure(error, 'check-in')
      }
    } else {
      const { error } = await supabase.from('companion_arrivals').delete().eq('user_id', userId).eq('show_id', showId.data)
      if (error) return companionFailure(error, 'check-in')
    }
    return reply({ ok: true, arrived: parsed.data.arrived })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
})
