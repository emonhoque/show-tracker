import 'server-only'
import type { LifecycleStatus } from '@/lib/show-lifecycle'
import { tookPlace } from '@/lib/attendance'
import { showDay } from '@/lib/show-calendar'
import { readAll, readChunks } from '@/lib/statistics-read'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { memberEffects, type MemberEffects } from '@/lib/venue-dates/effects.server'
import { planCorrection, type VenueShow } from '@/lib/venue-dates/plan'

/*
 * The dry run of the venue-date rule (FT-0404, DEC-957 step 2): the application's own badge, goal and yearly rules over the stored records,
 * once with every date in New York (the rule before 2.2.6) and once with the date at the venue. It only reads. The operator starts it with
 * scripts/venue-dates-dry-run.mjs, which refuses every request that could write.
 */

export interface DryRun {
  shows: number
  /** Shows whose date is another one. */
  moved: Array<{ id: string; title: string; venue: string; zone: string; from: string; to: string; past: boolean; going: number }>
  /** Shows whose written time is not their stored start (DR-519), on the clock of the venue, or New York's without one. */
  unequal: Array<{ id: string; title: string; venue: string; zone: string | null; date: string; written: string; stored: string; past: boolean }>
  /** Shows at venues without a time zone, by place: they count as Eastern. */
  withoutZone: Array<{ place: string; shows: number }>
  members: number
  effects: MemberEffects
  /** False: this database cannot say yet what goals count (before MIG-127). */
  goalsCounted: boolean
}

type Row = VenueShow & { lifecycle_status: LifecycleStatus | null; series_id: string | null; venue: string | null; place: { time_zone: string | null; region: string | null; country: string | null } | null }

export async function venueDateDryRun(now: Date): Promise<DryRun> {
  const db = createSupabaseAdminClient()
  const rows = await readAll<Row>((from, to) => db.from('shows').select('id, title, date_time, lifecycle_status, time_local, series_id, venue, place:venues(time_zone, region, country)', { count: 'exact' })
    .is('recycled_at', null).order('id').range(from, to).overrideTypes<Row[], { merge: false }>(), (row) => row.id)
  const past = (row: Row) => tookPlace(row, now)
  // The name written on the show: before MIG-127 the service role may not read the venue's own.
  const name = (row: Row) => row.venue ?? 'No venue'
  const inOrder = [...rows].sort((a, b) => Date.parse(a.date_time) - Date.parse(b.date_time) || a.id.localeCompare(b.id))

  const moved = inOrder.filter((row) => showDay(row.date_time, null) !== showDay(row.date_time, row.place?.time_zone))
  // Another day of the same festival counts with it, so everyone Going to any of its days is looked at.
  const groups = new Set(moved.flatMap((row) => row.series_id ?? []))
  const concerned = inOrder.filter((row) => moved.includes(row) || (row.series_id !== null && groups.has(row.series_id))).map((row) => row.id)
  const going = (await readChunks(concerned, (ids) => readAll<{ id: string; show_id: string; user_id: string }>((from, to) => db.from('rsvps').select('id, show_id, user_id', { count: 'exact' })
    .in('show_id', ids).eq('status', 'going').not('user_id', 'is', null).order('id').range(from, to).overrideTypes<Array<{ id: string; show_id: string; user_id: string }>, { merge: false }>(), (row) => row.id))).flat()
  const members = [...new Set(going.map((row) => row.user_id))].sort()

  const { error } = await db.rpc('goal_terms_of', { p_user: '00000000-0000-0000-0000-000000000000' })
  if (error && error.code !== 'PGRST202') throw new Error('Could not read the goals', { cause: error })
  const goalsCounted = !error

  const withoutZone = new Map<string, number>()
  for (const { place } of rows) if (place && !place.time_zone) {
    const where = [place.country ?? '?', place.region ?? '?'].join('/')
    withoutZone.set(where, (withoutZone.get(where) ?? 0) + 1)
  }
  return {
    shows: rows.length,
    moved: moved.map((row) => ({
      id: row.id, title: row.title, venue: name(row), zone: row.place!.time_zone!, from: showDay(row.date_time, null), to: showDay(row.date_time, row.place!.time_zone), past: past(row),
      going: going.filter((answer) => answer.show_id === row.id).length,
    })),
    unequal: inOrder.flatMap((row) => {
      const zone = row.place?.time_zone ?? null
      const [{ now: shown, storedClock }] = planCorrection([row], zone, zone)
      return storedClock === null ? [] : [{ id: row.id, title: row.title, venue: name(row), zone, date: shown.date, written: row.time_local, stored: storedClock, past: past(row) }]
    }),
    withoutZone: [...withoutZone].map(([place, shows]) => ({ place, shows })).sort((a, b) => b.shows - a.shows || a.place.localeCompare(b.place)),
    members: members.length,
    effects: await memberEffects(db, members, now, { eastern: true }, undefined, { goals: goalsCounted }),
    goalsCounted,
  }
}
