import { NextRequest } from 'next/server'
import { permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, jsonBody, reply } from '@/lib/companion/api.server'
import { infoPatch } from '@/lib/companion/festival-info'

/*
 * One festival information entry (FT-0174, D-06). For whoever may manage groups (the database policies ask again, MIG-163). An entry that is not in
 * this festival is not found.
 *
 * PATCH  { kind?, title?, body?, url?, sort_order? }
 * DELETE
 */
type Context = { params: Promise<{ id: string; itemId: string }> }

async function target(context: Context) {
  const { id, itemId } = await context.params
  const series = uuidParam.safeParse(id)
  const item = uuidParam.safeParse(itemId)
  return series.success && item.success ? { series: series.data, item: item.data } : null
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const session = await permissionSession('groups.manage')
    if (!session.ok) return session.response
    const ids = await target(context)
    if (!ids) return reply({ error: 'Invalid ID' }, 400)
    const parsed = infoPatch.safeParse(await jsonBody(request))
    if (!parsed.success || Object.keys(parsed.data).length === 0) return reply({ error: parsed.success ? 'Nothing to save.' : (parsed.error.issues[0]?.message ?? 'Invalid details') }, 400)
    const { data, error } = await session.supabase.from('festival_info_items').update(parsed.data)
      .eq('id', ids.item).eq('series_id', ids.series).select('id, kind, title, body, url, sort_order, created_at').maybeSingle()
    if (error) return companionFailure(error, 'festival information')
    if (!data) return reply({ error: 'That entry no longer exists. Reload and try again.' }, 404)
    return reply(data)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}

export async function DELETE(_request: NextRequest, context: Context) {
  try {
    const session = await permissionSession('groups.manage')
    if (!session.ok) return session.response
    const ids = await target(context)
    if (!ids) return reply({ error: 'Invalid ID' }, 400)
    const { data, error } = await session.supabase.from('festival_info_items').delete().eq('id', ids.item).eq('series_id', ids.series).select('id')
    if (error) return companionFailure(error, 'festival information')
    // A refused delete and a missing entry both leave nothing deleted.
    if (!data?.length) return reply({ error: 'That entry could not be removed.' }, 404)
    return reply({ ok: true })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}
