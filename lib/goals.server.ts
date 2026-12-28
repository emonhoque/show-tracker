// V2.2 WS-J (FT-0201): reads a member's goals and their progress on the member's own session. Row-level security keeps the
// goals private (own rows only, no administrator exception); the shows are read through the same statistics helpers as the Recap.
// Nothing here uses an elevated client, and progress is computed per read, never stored.

import type { SupabaseClient } from '@supabase/supabase-js'
import { attendedFacts, type GoalShowRow, type GoalVenueRow } from '@/lib/goal-facts'
import { buildGoalPage, type GoalChance, type GoalPage } from '@/lib/goal-page'
import { goalProgress, periodState, type AttendedFact, type BucketWindow, type GoalContext, type GoalPeriod, type GoalRow, type GoalView } from '@/lib/goals'
import { tookPlace } from '@/lib/attendance'
import { goesAhead } from '@/lib/show-lifecycle'
import { appDay } from '@/lib/show-calendar'
import { readShow, type DateReading } from '@/lib/venue-dates/reading'
import { readAll, readChunks, readGoingShows, readGoingShowsOf, readOwnOverrides, readShowOfMember } from '@/lib/statistics-read'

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
  return factsOf(await readGoingRecords(db, userId, now), userId, now, withAhead)
}

async function readGoingRecords(db: SupabaseClient, userId: string, now: Date) {
  const reading = readGoingShows(db, userId)
  return Promise.all([reading, readOwnOverrides(db, userId, reading, now)])
}

function factsOf([going, own]: Awaited<ReturnType<typeof readGoingRecords>>, userId: string, now: Date, withAhead: boolean): { past: AttendedFact[]; ahead: AttendedFact[] } {
  const shows: GoalShowRow[] = going.filter((show) => withAhead || tookPlace(show, now)).map(({ lineup: _lineup, place: _place, ...show }) => {
    void _lineup; void _place
    return { ...show, festival: show.series?.type === 'festival', rsvps: [{ user_id: userId, name: null, status: 'going' }] }
  })
  const lineup = going.flatMap((show) => show.lineup)
  const venues = new Map<string, GoalVenueRow>(going.flatMap((show) => (show.place ? [[show.place.id, show.place] as const] : [])))
  const overrides = new Map([...own].map(([showId, selected]) => [showId, new Map([[userId, selected]])]))
  const past = attendedFacts({ userId, now, shows, lineup, overrides, venues })
  if (!withAhead) return { past, ahead: [] }
  const started = new Set(past.map((fact) => fact.id))
  const ahead = attendedFacts({ userId, now: AFTER_EVERYTHING, shows: shows.filter((show) => !started.has(show.id)), lineup, overrides, venues })
  return { past, ahead }
}
/**
 * One show as a fact of this member, whatever they answer today and whether or not it has started: a Journal card outlives the answer it was made
 * with. Null for a show the member cannot see (deleted, or in the recycling bin).
 */
export async function readShowFacts(db: SupabaseClient, userId: string, showId: string): Promise<AttendedFact | null> {
  const show = await readShowOfMember(db, userId, showId)
  if (!show) return null
  const own = await readOwnOverrides(db, userId, Promise.resolve([show]), AFTER_EVERYTHING)
  return factsOf([[show], own], userId, AFTER_EVERYTHING, false).past[0] ?? null
}

/** An instant after any show, so a planned one is built as if it had happened. */
const AFTER_EVERYTHING = new Date('9999-01-01T00:00:00Z')

/**
 * How another reading of the shows changes a member's own figures (FT-0404): shows by year, how many goals count differently, and whether the
 * number of different artists, venues and cities is another one. Goals are private, so only numbers leave this function. For the preview of a
 * correction, on the service client, after an administrator check.
 */
export async function figureEffect(db: SupabaseClient, userId: string, now: Date, before: DateReading | undefined, after: DateReading | undefined, withGoals = true) {
  const [records, { data, error }] = await Promise.all([readGoingShowsOf(db, userId), withGoals ? db.rpc('goal_terms_of', { p_user: userId }) : { data: { goals: [], listed: [] }, error: null }])
  if (error || !data) throw new Error('Could not read the goals', { cause: error })
  const { goals, listed } = data as { goals: GoalRow[]; listed: Array<{ artist_id: string } & BucketWindow> }
  const bucketList = new Map<string, BucketWindow[]>()
  for (const { artist_id, from, until } of listed) bucketList.set(artist_id, [...(bucketList.get(artist_id) ?? []), { from, until }])
  const [old, next] = await Promise.all([before, after].map(async (reading) => {
    // What a member chose to have seen is compared with the lineup of this reading, not with the stored one.
    const going = records.map((show) => readShow(show, reading, userId)).filter(goesAhead)
    const facts = factsOf([going, await readOwnOverrides(db, userId, Promise.resolve(going), now)], userId, now, false).past
    const different = (list: ReadonlyArray<string | null>) => new Set(list.filter(Boolean)).size
    const years = new Map<number, number>()
    for (const fact of facts) years.set(Number(fact.day.slice(0, 4)), (years.get(Number(fact.day.slice(0, 4))) ?? 0) + 1)
    return { years, goals: goals.map((goal) => goalProgress(goal, { facts, bucketList })),
      artists: different(facts.flatMap((fact) => fact.artists)), venues: different(facts.map((fact) => fact.venue)), cities: different(facts.map((fact) => fact.city)) }
  }))
  return {
    years: [...new Set([...old.years.keys(), ...next.years.keys()])].filter((year) => old.years.get(year) !== next.years.get(year)).sort()
      .map((year) => ({ year, from: old.years.get(year) ?? 0, to: next.years.get(year) ?? 0 })),
    goals: next.goals.filter((goal, i) => goal.current !== old.goals[i].current).length,
    reached: next.goals.filter((goal, i) => goal.reached && !old.goals[i].reached).length,
    noLongerReached: next.goals.filter((goal, i) => !goal.reached && old.goals[i].reached).length,
    artists: old.artists !== next.artists, venues: old.venues !== next.venues, cities: old.cities !== next.cities,
  }
}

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
  const today = appDay(now)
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
  const today = appDay(now)
  const goals = readGoalRows(db, userId)
  const [rows, { past, ahead }, bucketList, chances] = await Promise.all([
    goals, readGoingFacts(db, userId, now, true), readBucketWindows(db, userId),
    goals.then((own) => readChances(db, userId, [...new Set(own.flatMap((goal) => (goal.artist_id && periodState(goal, today) !== 'ended' ? [goal.artist_id] : [])))], now)),
  ])
  const wanted = [...new Set(rows.flatMap((goal) => (goal.artist_id ? [goal.artist_id] : [])))]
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
  type Row = { id: string; artist_id: string; shows: { id: string; slug: string | null; date_time: string; venue: string; venue_zone: { time_zone: string | null } | null; mine: Array<{ status: string }> | null } }
  const rows = (await readChunks([...artistIds], (ids) => readAll<Row>((from, to) => db.from('show_lineup')
    .select('id, artist_id, shows!inner(id, slug, date_time, venue, venue_zone:venues(time_zone), mine:rsvps(status))', { count: 'exact' })
    .in('artist_id', ids).eq('shows.mine.user_id', userId).is('shows.lifecycle_status', null).gte('shows.date_time', now.toISOString()).order('id').range(from, to).overrideTypes<Row[], { merge: false }>(), (row) => row.id))).flat()
  const chances = new Map<string, GoalChance[]>()
  for (const { artist_id, shows: show } of rows.sort((a, b) => Date.parse(a.shows.date_time) - Date.parse(b.shows.date_time))) {
    const answer = show.mine?.[0]?.status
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
  const today = appDay(now)
  const running = rows.filter((goal) => periodState(goal, today) === 'active')
  if (running.length === 0) return []
  return (await readGoals(db, userId, now, running))
    .filter((goal) => !goal.reached)
    .sort((a, b) => b.current / b.target - a.current / a.target || a.created_at.localeCompare(b.created_at))
    .slice(0, 2)
}
