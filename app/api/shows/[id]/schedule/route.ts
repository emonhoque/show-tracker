import { NextRequest } from 'next/server'
import { uuidParam } from '@/lib/api-schemas'
import { companionFailure, companionSession, jsonBody, reply } from '@/lib/companion/api.server'
import { memberGet } from '@/lib/supabase/member-get'
import { scheduleSaveInput } from '@/lib/companion/schedule-schemas'

/*
 * A show's published timetable (FT-0171).
 *
 * GET  the entries as stored, for the set times in the show form (V2.2.5). Row level security decides what the member may read.
 * PUT  { items: [{ id?, kind, label, entry_id?, stage?, starts_at, ends_at? }], known_ids, renames?, opened? }  any member replaces the
 *      timetable (MIG-082). save_show_schedule checks the member inside, keeps the ids of edited items (so members' plans
 *      survive) and deletes only loaded items that were removed; RLS decides every write. Every change is audited and
 *      stamped with who made it by the database (row triggers on show_schedule_items). With `renames` ([{ from, to, join? }]) the
 *      stages get their new name on every day of the same festival edition and keep their colours, in the same transaction
 *      (save_show_schedule_renamed, MIG-147). A name another stage has is refused with 409 unless `join` is true.
 *      With `opened` (the stages the editor had loaded) nothing is saved, and 409 answered, when one of them was renamed or changed
 *      meanwhile, so an old editor never brings an old name back (save_show_schedule_opened, MIG-148).
 */
export const GET = memberGet(async ({ supabase }, _request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const showId = uuidParam.safeParse((await params).id)
  if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
  const { data, error } = await supabase.from('show_schedule_items').select('id, kind, label, entry_id, stage, starts_at, ends_at')
    .eq('show_id', showId.data).order('starts_at').order('id')
  if (error) {
    console.error('Schedule read failed:', error.code ?? 'unknown')
    return reply({ error: 'Could not load the set times' }, 500)
  }
  return reply({ items: data })
})

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await companionSession()
    if ('refused' in session) return session.refused
    const showId = uuidParam.safeParse((await params).id)
    if (!showId.success) return reply({ error: 'Invalid show ID' }, 400)
    const parsed = scheduleSaveInput.safeParse(await jsonBody(request))
    if (!parsed.success) return reply({ error: parsed.error.issues[0]?.message ?? 'Invalid schedule' }, 400)
    const { known_ids, renames, opened } = parsed.data
    const day = {
      p_show_id: showId.data,
      p_items: parsed.data.items.map((item) => ({ ...item, entry_id: item.entry_id ?? null, ends_at: item.ends_at ?? null })),
      p_known_ids: known_ids,
    }
    const { data, error } = opened
      ? await session.supabase.rpc('save_show_schedule_opened', { ...day, p_renames: renames, p_opened: opened })
      : renames.length > 0
      ? await session.supabase.rpc('save_show_schedule_renamed', { ...day, p_renames: renames })
      : await session.supabase.rpc('save_show_schedule', day)
    if (error) return companionFailure(error, 'schedule')
    return reply({ ok: true, count: data })
  } catch (error) {
    console.error('API error:', error instanceof Error ? error.message : 'unknown')
    return reply({ error: 'Internal server error' }, 500)
  }
}
