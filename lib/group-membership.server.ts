import 'server-only'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { permissionSession } from '@/lib/admin-session.server'
import { GROUP_REFUSED, arrivingNotes, leavingNotes, type GroupName, type MoveQuestion } from '@/lib/group-membership'

/** The gate of every route that changes which group an existing show is in, `permissionSession('groups.manage')`, with its refusal in words. The database asks the same (MIG-163). */
export async function toGroup(asked: ReturnType<typeof permissionSession>): ReturnType<typeof permissionSession> {
  const session = await asked
  return session.ok || session.response.status !== 403 ? session : { ok: false, response: groupRefusal() }
}

export const groupRefusal = () => NextResponse.json({ error: GROUP_REFUSED }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } })

/** A show as the group routes read it. */
export interface GroupedShow { id: string; title: string; date_time: string; series_id: string | null; group: GroupName | null }

/** What to ask before these shows leave their groups for `to` (null: for none), with what stays behind and what changes there. */
export async function moveQuestion(supabase: SupabaseClient, moving: readonly GroupedShow[], to: GroupName | null): Promise<MoveQuestion> {
  const groupOf = (show: GroupedShow): GroupName => show.group ?? { id: show.series_id!, name: 'another group', type: null }
  const left = [...new Map(moving.map((show) => [show.series_id!, groupOf(show)])).values()]
  const festivals = [...left, ...(to ? [to] : [])].filter((group) => group.type === 'festival').map((group) => group.id)
  let days: GroupedShow[] = []
  if (festivals.length > 0) {
    const { data, error } = await supabase.from('shows').select('id, title, date_time, series_id').in('series_id', festivals).overrideTypes<GroupedShow[], { merge: false }>()
    if (error) throw error
    days = data
  }
  const daysOf = (group: GroupName) => days.filter((day) => day.series_id === group.id)
  return {
    moving: moving.map((show) => ({ id: show.id, title: show.title, group: groupOf(show) })), to,
    notes: [...left.flatMap((group) => leavingNotes(group, daysOf(group), moving.filter((show) => show.series_id === group.id))), ...(to ? arrivingNotes(to, daysOf(to), moving) : [])],
  }
}
