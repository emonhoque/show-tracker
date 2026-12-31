import { NextRequest } from 'next/server'
import { permissionSession } from '@/lib/admin-session.server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, jsonBody, reply } from '@/lib/companion/api.server'
import { INFO_ITEMS_MAX, infoInput } from '@/lib/companion/festival-info'
import { createRequest, madeBefore, once } from '@/lib/create-once.server'

/*
 * Festival information entries (FT-0174, D-06): a map link, transport, facility, policy or announcement, added by whoever may manage
 * groups. Runs on their own session: the database policies ask again (MIG-163). At most 60 entries per festival.
 *
 * POST { kind, title, body?, url?, sort_order? }
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await permissionSession('groups.manage')
    if (!session.ok) return session.response
    const seriesId = uuidParam.safeParse((await params).id)
    if (!seriesId.success) return reply({ error: 'Invalid festival ID' }, 400)
    const parsed = infoInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid details' }, 400)
    const { supabase } = session
    const { count, error: countError } = await supabase.from('festival_info_items').select('id', { count: 'exact', head: true }).eq('series_id', seriesId.data)
    if (countError) return companionFailure(countError, 'festival information')
    if ((count ?? 0) >= INFO_ITEMS_MAX) return reply({ error: `A festival keeps at most ${INFO_ITEMS_MAX} entries. Remove one first.` }, 409)
    const create = createRequest(request, session.userId)
    let { data, error } = await once(supabase.from('festival_info_items')
      .insert({ series_id: seriesId.data, ...parsed.data, sort_order: parsed.data.sort_order ?? count ?? 0 })
      .select('id, kind, title, body, url, sort_order, created_at').single(), create)
    const made = madeBefore('festival_info_items', error, create)
    if (made) ({ data, error } = await supabase.from('festival_info_items').select('id, kind, title, body, url, sort_order, created_at').eq('id', made).single())
    if (error) return companionFailure(error, 'festival information')
    return reply(data, 201)
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}
