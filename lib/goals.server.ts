// V2.2 WS-J (FT-0201): reads a member's goals and their progress on the member's own session. Row-level security keeps the
// goals private (own rows only, no administrator exception); the shows are read through the same statistics helpers as the Recap.
// Nothing here uses an elevated client, and progress is computed per read, never stored.

import type { SupabaseClient } from '@supabase/supabase-js'
import { attendedFacts, type GoalShowRow } from '@/lib/goal-facts'
import { goalProgress, periodState, type AttendedFact, type GoalContext, type GoalRow } from '@/lib/goals'
import type { RecapVenueRow } from '@/lib/recap-stats'
import { showDay } from '@/lib/show-calendar'
import { idChunks, readAll, readChunks, readLineups, readOverrides } from '@/lib/statistics-read'

export const GOAL_COLUMNS = 'id, kind, target, artist_id, period_kind, period_start, period_end, created_at, celebrated_at'

export interface GoalView extends GoalRow {
  artist_name: string | null
  current: number
  reached: boolean
  state: 'upcoming' | 'active' | 'ended'
}

/** Every attended show of the member as goal facts. Reads only the member's own Going answers, then their shows. */
export async function readAttendedFacts(db: SupabaseClient, userId: string, now: Date): Promise<AttendedFact[]> {
  const going = await readAll<{ id: string; show_id: string }>((from, to) => db.from('rsvps')
    .select('id, show_id', { count: 'exact' }).eq('user_id', userId).eq('status', 'going').order('id').range(from, to), (row) => row.id)
  if (going.length === 0) return []
  const shows = (await readChunks([...new Set(going.map((row) => row.show_id))], (ids) => readAll<GoalShowRow>((from, to) => db.from('shows')
    .select('id, title, date_time, venue, city, venue_id, series_id, series:show_series(type)', { count: 'exact' })
    .in('id', ids).lt('date_time', now.toISOString()).order('id').range(from, to), (row) => row.id))).flat()
  if (shows.length === 0) return []
  for (const show of shows) {
    const series = Array.isArray(show.series) ? show.series[0] : show.series
    show.festival = series?.type === 'festival'
    show.rsvps = [{ user_id: userId, name: null, status: 'going' }]
  }
  const ids = shows.map((show) => show.id)
  const [lineup, overrides] = await Promise.all([readLineups(db, ids), readOverrides(db, ids)])
  const venues = new Map<string, RecapVenueRow>()
  for (const chunk of idChunks([...new Set(shows.flatMap((show) => (show.venue_id ? [show.venue_id] : [])))])) {
    for (const row of await readAll<RecapVenueRow>((from, to) => db.from('venues').select('id, name, city, image_url', { count: 'exact' }).in('id', chunk).order('id').range(from, to), (row) => row.id)) venues.set(row.id, row)
  }
  return attendedFacts({ userId, now, shows, lineup, overrides, venues })
}

async function readBucketIds(db: SupabaseClient, userId: string): Promise<Set<string>> {
  const rows = await readAll<{ artist_id: string }>((from, to) => db.from('artist_bucket_list')
    .select('artist_id', { count: 'exact' }).eq('user_id', userId).order('artist_id').range(from, to), (row) => row.artist_id)
  return new Set(rows.map((row) => row.artist_id))
}

export async function readGoalRows(db: SupabaseClient, userId: string): Promise<GoalRow[]> {
  const { data, error } = await db.from('member_goals').select(GOAL_COLUMNS).eq('user_id', userId).order('created_at').order('id')
  if (error) throw error
  return (data ?? []) as GoalRow[]
}

/** The member's goals with their progress. Facts are read only when there is a goal to count. */
export async function readGoals(db: SupabaseClient, userId: string, now: Date, rows?: GoalRow[]): Promise<GoalView[]> {
  const goals = rows ?? await readGoalRows(db, userId)
  if (goals.length === 0) return []
  const needBucket = goals.some((goal) => goal.kind === 'bucket_list')
  const artistIds = [...new Set(goals.flatMap((goal) => (goal.artist_id ? [goal.artist_id] : [])))]
  const [facts, bucketList, names] = await Promise.all([
    readAttendedFacts(db, userId, now),
    needBucket ? readBucketIds(db, userId) : Promise.resolve(new Set<string>()),
    artistIds.length > 0
      ? db.from('artists').select('id, artist_name').in('id', artistIds).then(({ data }) => new Map((data ?? []).map((row: { id: string; artist_name: string }) => [row.id, row.artist_name])))
      : Promise.resolve(new Map<string, string>()),
  ])
  const context: GoalContext = { facts, bucketList }
  const today = showDay(now)
  return goals.map((goal) => ({
    ...goal,
    artist_name: goal.artist_id ? names.get(goal.artist_id) ?? null : null,
    ...(({ current, reached }) => ({ current, reached }))(goalProgress(goal, context)),
    state: periodState(goal, today),
  }))
}


/** For Home: nothing at all without goals; otherwise the (at most two) running goals closest to done. */
export async function readHomeGoals(db: SupabaseClient, userId: string, now: Date): Promise<GoalView[]> {
  const rows = await readGoalRows(db, userId)
  if (rows.length === 0) return []
  const today = showDay(now)
  const running = rows.filter((goal) => periodState(goal, today) === 'active')
  if (running.length === 0) return []
  return (await readGoals(db, userId, now, running))
    .filter((goal) => !goal.reached)
    .sort((a, b) => b.current / b.target - a.current / a.target || a.created_at.localeCompare(b.created_at))
    .slice(0, 2)
}
