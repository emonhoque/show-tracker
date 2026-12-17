import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, companionSession, jsonBody, reply } from '@/lib/companion/api.server'
import { CHECKLIST_CUSTOM_MAX, checklistCreateInput, checklistUpdateInput } from '@/lib/companion/checklist'

/*
 * The member's own readiness checklist (FT-0173) for a show or a festival. Owner only (RLS); the ticket line is derived
 * from the ticket record and never written here.
 *
 * POST    { target: { show_id } | { series_id }, builtin, done }  tick or untick a built-in item
 *         { target, label }                                       add a reminder of the member's own (at most 20 per event:
 *                                                                 counted here for a plain answer, enforced by the database)
 * PATCH   { id, done }                                            tick or untick an own reminder
 * DELETE  ?id=                                                    remove an own reminder
 */

export async function POST(request: NextRequest) {
  try {
    const session = await companionSession()
    if (!session) return reply({ error: 'Unauthorized' }, 401)
    const parsed = checklistCreateInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, 400)
    const { supabase, userId } = session
    const target = parsed.data.target
    const [column, value] = 'show_id' in target ? ['show_id', target.show_id] as const : ['series_id', target.series_id] as const

    if ('builtin' in parsed.data) {
      const { builtin, done } = parsed.data
      const { data: existing, error: readError } = await supabase.from('companion_checklist_items').select('id')
        .eq('user_id', userId).eq(column, value).eq('builtin', builtin).maybeSingle()
      if (readError) return companionFailure(readError, 'checklist')
      const { error } = existing
        ? await supabase.from('companion_checklist_items').update({ done }).eq('id', (existing as { id: string }).id)
        : await supabase.from('companion_checklist_items').insert({ user_id: userId, [column]: value, builtin, done })
      // A second tab inserted the same item first: apply the tick to it.
      if (error?.code === '23505') {
        const retry = await supabase.from('companion_checklist_items').update({ done }).eq('user_id', userId).eq(column, value).eq('builtin', builtin)
        if (retry.error) return companionFailure(retry.error, 'checklist')
      } else if (error) {
        return companionFailure(error, 'checklist')
      }
      return reply({ ok: true })
    }

    const { count, error: countError } = await supabase.from('companion_checklist_items').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).eq(column, value).is('builtin', null)
    if (countError) return companionFailure(countError, 'checklist')
    if ((count ?? 0) >= CHECKLIST_CUSTOM_MAX) return reply({ error: `You can add up to ${CHECKLIST_CUSTOM_MAX} reminders.` }, 409)
    const { data, error } = await supabase.from('companion_checklist_items')
      .insert({ user_id: userId, [column]: value, label: parsed.data.label }).select('id, builtin, label, done, created_at').single()
    if (error) return companionFailure(error, 'checklist')
    return reply({ ok: true, item: data }, 201)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const session = await companionSession()
    if (!session) return reply({ error: 'Unauthorized' }, 401)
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
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await companionSession()
    if (!session) return reply({ error: 'Unauthorized' }, 401)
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
}
