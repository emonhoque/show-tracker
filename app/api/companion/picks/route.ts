import { NextRequest } from 'next/server'
import { z } from 'zod'
import { companionFailure, companionSession, jsonBody, reply } from '@/lib/companion/api.server'
import { whileOn } from '@/lib/feature-gate.server'

/*
 * The sets a member plans to see (FT-0174). Planned attendance only: a plan is never attendance and never counts as a show
 * (DEC-117, DEC-624). The member writes only their own rows (RLS), and only for sets.
 *
 * PUT  { item_id, planned }
 */
const input = z.strictObject({ item_id: z.uuid(), planned: z.boolean() })

export const PUT = whileOn('festival_mode', async function (request: NextRequest) {
  try {
    const session = await companionSession()
    if (session.refused) return session.refused
    const parsed = input.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: 'Invalid request' }, 400)
    const { supabase, userId } = session
    if (parsed.data.planned) {
      const { error } = await supabase.from('companion_set_picks').insert({ user_id: userId, item_id: parsed.data.item_id })
      // Already planned (a second tab, a double tap) is the state asked for.
      if (error && error.code !== '23505') {
        // The policy refuses an item that is not a set, or does not exist: the same answer as a vanished item.
        if (error.code === '42501') return reply({ error: 'That set no longer exists. Reload and try again.' }, 409)
        return companionFailure(error, 'plan')
      }
    } else {
      const { error } = await supabase.from('companion_set_picks').delete().eq('user_id', userId).eq('item_id', parsed.data.item_id)
      if (error) return companionFailure(error, 'plan')
    }
    return reply({ ok: true, planned: parsed.data.planned })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
})
