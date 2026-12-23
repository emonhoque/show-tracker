// V2.2 WS-J (FT-0201): reads a member's goals and their progress on the member's own session. Row-level security keeps the
// goals private (own rows only, no administrator exception); the shows are read through the same statistics helpers as the Recap.
// Nothing here uses an elevated client, and progress is computed per read, never stored.

import type { SupabaseClient } from '@supabase/supabase-js'
import { attendedFacts, type GoalShowRow, type GoalVenueRow } from '@/lib/goal-facts'
import { buildGoalPage, type GoalChance, type GoalPage } from '@/lib/goal-page'
import { goalProgress, periodState, type AttendedFact, type BucketWindow, type GoalContext, type GoalPeriod, type GoalRow, type GoalView } from '@/lib/goals'
import { showDay } from '@/lib/show-calendar'
import { idChunks, readAll, readChunks, sharedLineups, sharedOverrides } from '@/lib/statistics-read'

export const GOAL_COLUMNS = 'id, kind, target, artist_id, period_kind, period_start, period_end, created_at, celebrated_at'

/** Every attended show of the member as goal facts. Reads only the member's own Going answers, then their shows. */
export async function readAttendedFacts(db: SupabaseClient, userId: string, now: Date): Promise<AttendedFact[]> {
  return (await readGoingFacts(db, userId, now, false)).past
}

/**
 * The shows the member answered Going to as facts: the ones that have started (attended), and with `withAhead` the ones still ahead, built
 * by the same rules as if they had happened. A plan is only ever drawn beside a goal; it never counts.
 */
async function readGoingFacts(db: SupabaseClient, userId: string, now: Date, withAhead: boolean): Promise<{ past: AttendedFact[]; ahead: AttendedFact[] }> {
  const going = await readAll<{ id: string; show_id: string }>((from, to) => db.from('rsvps')
    .select('id, show_id', { count: 'exact' }).eq('user_id', userId).eq('status', 'going').order('id').range(from, to), (row) => row.id)
  if (going.length === 0) return { past: [], ahead: [] }
  const shows = (await readChunks([...new Set(going.map((row) => row.show_id))], (ids) => readAll<GoalShowRow>((from, to) => {
    const own = db.from('shows').select('id, slug, title, date_time, venue, city, venue_id, poster_url, series_id, series:show_series(type)', { count: 'exact' }).in('id', ids)
    return (withAhead ? own : own.lt('date_time', now.toISOString())).order('id').range(from, to)
  }, (row) => row.id))).flat()
  if (shows.length === 0) return { past: [], ahead: [] }
  for (const show of shows) {
    const series = Array.isArray(show.series) ? show.series[0] : show.series
    show.festival = series?.type === 'festival'
    show.rsvps = [{ user_id: userId, name: null, status: 'going' }]
  }
  const ids = shows.map((show) => show.id)
  const [lineup, overrides] = await Promise.all([sharedLineups(db, ids), sharedOverrides(db, ids)])
  const venues = new Map<string, GoalVenueRow>()
  for (const chunk of idChunks([...new Set(shows.flatMap((show) => (show.venue_id ? [show.venue_id] : [])))])) {
    for (const row of await readAll<GoalVenueRow>((from, to) => db.from('venues').select('id, name, city, image_url, region, country, time_zone', { count: 'exact' }).in('id', chunk).order('id').range(from, to), (row) => row.id)) venues.set(row.id, row)
  }
  const past = attendedFacts({ userId, now, shows, lineup, overrides, venues })
  if (!withAhead) return { past, ahead: [] }
  const started = new Set(past.map((fact) => fact.id))
  const ahead = attendedFacts({ userId, now: AFTER_EVERYTHING, shows: shows.filter((show) => !started.has(show.id)), lineup, overrides, venues })
  return { past, ahead }
}
/** An instant after any show, so a planned one is built as if it had happened. */
const AFTER_EVERYTHING = new Date('9999-01-01T00:00:00Z')

/** Every listing of the member's bucket list: the open ones and those closed by listing the artist again (MIG-107). */
async function readBucketWindows(db: SupabaseClient, userId: string): Promise<Map<string, BucketWindow[]>> {
  const [open, closed] = await Promise.all([
    readAll<{ artist_id: string; created_at: string }>((from, to) => db.from('artist_bucket_list')
      .select('artist_id, created_at', { count: 'exact' }).eq('user_id', userId).order('artist_id').range(from, to), (row) => row.artist_id),
    readAll<{ id: string; artist_id: string; listed_at: string; ended_at: string }>((from, to) => db.from('artist_bucket_history')
      .select('id, artist_id, listed_at, ended_at', { count: 'exact' }).eq('user_id', userId).order('id').range(from, to), (row) => row.id),
  ])
  const windows = new Map<string, BucketWindow[]>()
  const add = (artistId: string, window: BucketWindow) => windows.set(artistId, [...(windows.get(artistId) ?? []), window])
  for (const row of closed) add(row.artist_id, { from: row.listed_at, until: row.ended_at })
  for (const row of open) add(row.artist_id, { from: row.created_at, until: null })
  return windows
}

export async function readGoalRows(db: SupabaseClient, userId: string): Promise<GoalRow[]> {
  const { data, error } = await db.from('member_goals').select(GOAL_COLUMNS).eq('user_id', userId).order('created_at').order('id')
  if (error) throw error
  return (data ?? []) as GoalRow[]
}

/** The member's goals with their progress. Facts are read only when there is a goal to count, and not again by a caller that has them. */
export async function readGoals(db: SupabaseClient, userId: string, now: Date, rows?: GoalRow[], known?: Promise<AttendedFact[]>): Promise<GoalView[]> {
  const goals = rows ?? await readGoalRows(db, userId)
  if (goals.length === 0) return []
  const needBucket = goals.some((goal) => goal.kind === 'bucket_list')
  const artistIds = [...new Set(goals.flatMap((goal) => (goal.artist_id ? [goal.artist_id] : [])))]
  const [facts, bucketList, names] = await Promise.all([
    known ?? readAttendedFacts(db, userId, now),
    needBucket ? readBucketWindows(db, userId) : Promise.resolve(new Map<string, BucketWindow[]>()),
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

/**
 * The Goals page: every goal with what it counted, what the member's own plans would add, and the pictures for them. All of it is the
 * member's own, read on their session. Without a goal it says instead where each template would start.
 */
export async function readGoalPage(db: SupabaseClient, userId: string, now: Date): Promise<GoalPage> {
  const rows = await readGoalRows(db, userId)
  const today = showDay(now)
  const wanted = [...new Set(rows.flatMap((goal) => (goal.artist_id ? [goal.artist_id] : [])))]
  const running = [...new Set(rows.flatMap((goal) => (goal.artist_id && periodState(goal, today) !== 'ended' ? [goal.artist_id] : [])))]
  const [{ past, ahead }, bucketList, chances] = await Promise.all([
    readGoingFacts(db, userId, now, true), readBucketWindows(db, userId), readChances(db, userId, running, now),
  ])
  const page = buildGoalPage({ goals: rows, context: { facts: past, bucketList }, ahead, chances, now })
  const ids = [...new Set([...wanted, ...Object.values(page.artists).flatMap((artist) => (artist.id ? [artist.id] : []))])]
  const artists = new Map((await readChunks(ids, (chunk) => readAll<{ id: string; artist_name: string; image_url: string | null }>((from, to) => db.from('artists')
    .select('id, artist_name, image_url', { count: 'exact' }).in('id', chunk).order('id').range(from, to), (row) => row.id))).flat().map((row) => [row.id, row]))
  for (const artist of Object.values(page.artists)) artist.image_url = (artist.id && artists.get(artist.id)?.image_url) || null
  for (const goal of page.goals) {
    const artist = goal.artist_id ? artists.get(goal.artist_id) : undefined
    goal.artist_name = artist?.artist_name ?? null
    goal.artist_image = artist?.image_url ?? null
  }
  return page
}

/** The next show of each artist that the member has not said Going to. */
async function readChances(db: SupabaseClient, userId: string, artistIds: readonly string[], now: Date): Promise<Map<string, GoalChance[]>> {
  type Row = { id: string; artist_id: string; shows: { id: string; slug: string | null; date_time: string; venue: string; venue_zone: { time_zone: string | null } | null } }
  const rows = (await readChunks([...artistIds], (ids) => readAll<Row>((from, to) => db.from('show_lineup')
    .select('id, artist_id, shows!inner(id, slug, date_time, venue, venue_zone:venues(time_zone))', { count: 'exact' })
    .in('artist_id', ids).gte('shows.date_time', now.toISOString()).order('id').range(from, to).overrideTypes<Row[], { merge: false }>(), (row) => row.id))).flat()
  if (rows.length === 0) return new Map()
  const answers = new Map((await readChunks([...new Set(rows.map((row) => row.shows.id))], (ids) => readAll<{ id: string; show_id: string; status: string }>((from, to) => db.from('rsvps')
    .select('id, show_id, status', { count: 'exact' }).eq('user_id', userId).in('show_id', ids).order('id').range(from, to), (row) => row.id))).flat().map((row) => [row.show_id, row.status]))
  const chances = new Map<string, GoalChance[]>()
  for (const { artist_id, shows: show } of rows.sort((a, b) => Date.parse(a.shows.date_time) - Date.parse(b.shows.date_time))) {
    const answer = answers.get(show.id)
    if (answer === 'going' || answer === 'not_going') continue
    chances.set(artist_id, [...(chances.get(artist_id) ?? []), { id: show.id, slug: show.slug, date_time: show.date_time, venue: show.venue, time_zone: show.venue_zone?.time_zone ?? null, maybe: answer === 'maybe' }])
  }
  return chances
}

/** Where a goal would start today, for the preview in its form. */
export async function readGoalStart(db: SupabaseClient, userId: string, goal: Pick<GoalRow, 'kind' | 'artist_id'> & GoalPeriod, now: Date): Promise<number> {
  const [facts, bucketList] = await Promise.all([
    readAttendedFacts(db, userId, now), goal.kind === 'bucket_list' ? readBucketWindows(db, userId) : Promise.resolve(new Map<string, BucketWindow[]>()),
  ])
  return goalProgress({ ...goal, target: 1 }, { facts, bucketList }).current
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
