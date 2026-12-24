import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, companionSession, jsonBody, reply } from '@/lib/companion/api.server'
import { scheduleSaveInput } from '@/lib/companion/schedule-schemas'

/*
 * A show's published timetable (FT-0171).
 *
 * PUT  { items: [{ id?, kind, label, entry_id?, stage?, starts_at, ends_at? }], known_ids }  any member replaces the
 *      timetable (MIG-082). save_show_schedule checks the member inside, keeps the ids of edited items (so members' plans
 *      survive) and deletes only loaded items that were removed; RLS decides every write. Every change is audited and
 *      stamped with who made it by the database (row triggers on show_schedule_items).
 */
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await companionSession()
    if (!session) return reply({ error: 'Unauthorized' }, 401)
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
    const parsed = scheduleSaveInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid schedule' }, 400)
    const { data, error } = await session.supabase.rpc('save_show_schedule', {
      p_show_id: showId.data,
      p_items: parsed.data.items.map((item) => ({ ...item, entry_id: item.entry_id ?? null, ends_at: item.ends_at ?? null })),
      p_known_ids: parsed.data.known_ids,
    })
    if (error) return companionFailure(error, 'schedule')
    return reply({ ok: true, count: data })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}
