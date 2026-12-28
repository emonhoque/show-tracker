import 'server-only'
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { tookPlace } from '@/lib/attendance'
import type { ImportEffect } from '@/lib/data-transfer/effects.server'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { memberEffects, type MemberEffects } from '@/lib/venue-dates/effects.server'

/*
 * What it changes for members when a show in the past turns out to have been postponed, cancelled or held on another day, or to have taken place
 * after all (V2.3.4, FT-0293): the same reading, words and held badges as a corrected import (lib/data-transfer/effects.server.ts). Nothing is
 * written here. For administrators: the route checks that first. The client is the service client, as for every such preview.
 */

export interface LifecycleTarget { status: LifecycleStatus | null; start: string; time: string }

type Answer = { user_id: string | null; status: string }
interface Row {
  id: string; date_time: string; lifecycle_status: LifecycleStatus | null; going: Answer[] | null
  group: { type: string | null; days: Array<{ id: string; date_time: string; lifecycle_status: LifecycleStatus | null; going: Answer[] | null }> | null } | null
}

const goingTo = (answers: readonly Answer[] | null) => (answers ?? []).flatMap(({ user_id, status }) => (user_id && status === 'going' ? [user_id] : []))

/** Null when nothing that members count changes: the show has not taken place, neither as it is nor as it would be. */
export async function lifecycleEffect(db: SupabaseClient, id: string, target: LifecycleTarget, now: Date): Promise<{ effect: ImportEffect; holds: MemberEffects['holds'] } | null> {
  const { data, error } = await db.from('shows')
    .select('id, date_time, lifecycle_status, going:rsvps(user_id, status), group:show_series(type, days:shows(id, date_time, lifecycle_status, going:rsvps(user_id, status)))')
    .eq('id', id).eq('going.status', 'going').is('recycled_at', null).is('group.days.recycled_at', null).eq('group.days.going.status', 'going')
    .maybeSingle().overrideTypes<Row, { merge: false }>()
  if (error) throw new Error('Could not read the show', { cause: error })
  if (!data || !(tookPlace(data, now) || tookPlace({ date_time: target.start, lifecycle_status: target.status }, now))) return null

  const own = goingTo(data.going)
  // Whoever was at another day of the festival counts its days as well: whether it is complete can change without them.
  const others = data.group?.type === 'festival' ? (data.group.days ?? []).filter((day) => tookPlace(day, now)).flatMap((day) => goingTo(day.going)) : []
  const members = [...new Set([...own, ...others])].sort()
  const { holds, badges, years, goals, figures } = await memberEffects(db, members, now, undefined, {
    statuses: new Map([[id, target.status]]),
    ...(target.start === data.date_time ? {} : { starts: new Map([[id, { start: target.start, time: target.time }]]) }),
  }, { changed: [id], until: new Date(Math.max(now.getTime(), Date.parse(data.date_time) + 1)) })
  const shown = {
    shows: 1, members: new Set(own).size, badges, keptDates: holds.filter((hold) => hold.kind === 'date').length, years, goals, figures,
    told: { shows: 0, members: 0 },
  }
  return { effect: { ...shown, print: createHash('sha256').update(JSON.stringify([shown, holds, target])).digest('hex') }, holds }
}
