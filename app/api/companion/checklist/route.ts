import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, companionSession, jsonBody, reply } from '@/lib/companion/api.server'
import { CHECKLIST_CUSTOM_MAX, checklistCreateInput, checklistUpdateInput } from '@/lib/companion/checklist'
import { whileOn } from '@/lib/feature-gate.server'
import { createRequest, madeBefore, once } from '@/lib/create-once.server'

/*
 * The member's own readiness checklist (FT-0173) for a show, or a festival edition (kept on its first day). Owner only (RLS); the ticket line is derived
 * from the ticket record and never written here.
 *
 * POST    { target: { show_id }, builtin, done }                  tick or untick a built-in item
 *         { target, label }                                       add a reminder of the member's own (at most 20 per event:
 *                                                                 counted here for a plain answer, enforced by the database)
 * PATCH   { id, done }                                            tick or untick an own reminder
 * DELETE  ?id=                                                    remove an own reminder
 */

export const POST = whileOn('concert_day', async function (request: NextRequest) {
  try {
    const session = await companionSession()
    if (session.refused) return session.refused
    const parsed = checklistCreateInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400)
    const { supabase, userId } = session
    const target = parsed.data.target
    const showId = target.show_id

    if ('builtin' in parsed.data) {
      const { builtin, done } = parsed.data
      const { data: existing, error: readError } = await supabase.from('companion_checklist_items').select('id')
        .eq('user_id', userId).eq('show_id', showId).eq('builtin', builtin).maybeSingle()
      if (readError) return companionFailure(readError, 'checklist')
      const { error } = existing
        ? await supabase.from('companion_checklist_items').update({ done }).eq('id', (existing as { id: string }).id)
        : await supabase.from('companion_checklist_items').insert({ user_id: userId, show_id: showId, builtin, done })
      // A second tab inserted the same item first: apply the tick to it.
      if (error?.code === '23505') {
        const retry = await supabase.from('companion_checklist_items').update({ done }).eq('user_id', userId).eq('show_id', showId).eq('builtin', builtin)
        if (retry.error) return companionFailure(retry.error, 'checklist')
      } else if (error) {
        return companionFailure(error, 'checklist')
      }
      return reply({ ok: true })
    }

    const { count, error: countError } = await supabase.from('companion_checklist_items').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq('show_id', showId).is('builtin', null)
    if (countError) return companionFailure(countError, 'checklist')
    if ((count ?? 0) >= CHECKLIST_CUSTOM_MAX) return reply({ error: `You can add up to ${CHECKLIST_CUSTOM_MAX} reminders.` }, 409)
    const create = createRequest(request, userId)
    let { data, error } = await once(supabase.from('companion_checklist_items')
      .insert({ user_id: userId, show_id: showId, label: parsed.data.label }).select('id, builtin, label, done, created_at').single(), create)
    const made = madeBefore('companion_checklist_items', error, create)
    if (made) ({ data, error } = await supabase.from('companion_checklist_items').select('id, builtin, label, done, created_at').eq('id', made).single())
    if (error) return companionFailure(error, 'checklist')
    return reply({ ok: true, item: data }, 201)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
})

export const PATCH = whileOn('concert_day', async function (request: NextRequest) {
  try {
    const session = await companionSession()
    if (session.refused) return session.refused
    const parsed = checklistUpdateInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: 'Invalid request' }, 400)
    const { data, error } = await session.supabase.from('companion_checklist_items').update({ done: parsed.data.done })
      .eq('id', parsed.data.id).eq('user_id', session.userId).select('id')
    if (error) return companionFailure(error, 'checklist')
    if (!data?.length) return reply({ error: 'That reminder no longer exists.' }, 404)
    return reply({ ok: true })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
})

export const DELETE = whileOn('concert_day', async function (request: NextRequest) {
  try {
    const session = await companionSession()
    if (session.refused) return session.refused
    const id = uuidParam.safeParse(request.nextUrl.searchParams.get('id'))
    if (!id.success) return reply({ error: 'Invalid request' }, 400)
    // Built-in items are unticked, never deleted.
    const { data, error } = await session.supabase.from('companion_checklist_items').delete()
      .eq('id', id.data).eq('user_id', session.userId).is('builtin', null).select('id')
    if (error) return companionFailure(error, 'checklist')
    if (!data?.length) return reply({ error: 'That reminder no longer exists.' }, 404)
    return reply({ ok: true })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
})
