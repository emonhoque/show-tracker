import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isReviewOpen, REVIEW_CARD_DAYS, reviewPrompts, type ReviewPrompt, type ReviewShow } from '@/lib/attendance-review/trigger'
import type { TimedEntry } from '@/lib/companion/lifecycle'

/*
 * The shows the signed-in member could review now (V2.1 Task 6, FT-0074): past Going shows whose Event Companion window has
 * closed, a few days old at most, without a review record. Read on the member's session, so row level security limits every
 * row to what they may see. A failed read of the optional context (timetables, review records) is not an error for Home:
 * the card is simply not shown.
 */

interface Row {
  id: string
  title: string | null
  date_time: string
  series: { id: string; type: string | null } | Array<{ id: string; type: string | null }> | null
}
interface ScheduleRow extends TimedEntry { show_id: string }

const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value) ?? null
const DAY = 86_400_000

const toShow = (row: Row, schedule: ReadonlyMap<string, TimedEntry[]>): ReviewShow => {
  const series = one(row.series)
  return { id: row.id, title: row.title, date_time: row.date_time, festivalId: series?.type === 'festival' ? series.id : null, schedule: schedule.get(row.id) ?? [] }
}

/** The published timetables of the shows (Event Companion), which decide when each show is over. A failed read is not fatal: the default length applies. */
async function readSchedules(db: SupabaseClient, ids: readonly string[]): Promise<Map<string, TimedEntry[]>> {
  const schedule = new Map<string, TimedEntry[]>()
  if (ids.length === 0) return schedule
  const { data, error } = await db.from('show_schedule_items').select('show_id, kind, starts_at, ends_at').in('show_id', [...ids])
  if (error) return schedule
  for (const row of (data ?? []) as ScheduleRow[]) schedule.set(row.show_id, [...(schedule.get(row.show_id) ?? []), row])
  return schedule
}

export async function fetchReviewPrompts(db: SupabaseClient, userId: string, now: Date): Promise<ReviewPrompt[]> {
  // A companion closes at most 62 hours after the start, and the card stays REVIEW_CARD_DAYS after that.
  const since = new Date(now.getTime() - (REVIEW_CARD_DAYS + 3) * DAY).toISOString()
  const going = await db.from('shows').select('id, title, date_time, series:show_series(id, type), rsvps!inner(status)')
    .eq('rsvps.user_id', userId).eq('rsvps.status', 'going')
    .gte('date_time', since).lt('date_time', now.toISOString())
    .order('date_time', { ascending: true }).limit(200)
  if (going.error) throw new Error(going.error.message)
  const goingRows = (going.data ?? []) as unknown as Row[]
  if (goingRows.length === 0) return []

  const reviews = await db.from('attendance_reviews').select('show_id').eq('user_id', userId).in('show_id', goingRows.map((row) => row.id))
  if (reviews.error) throw new Error(reviews.error.message)
  const reviewed = new Set((reviews.data ?? []).map((row) => row.show_id as string))

  // A festival edition is over only when its last day is: read every day of the festivals involved, Going or not.
  const festivalOf = (row: Row) => (one(row.series)?.type === 'festival' ? one(row.series)!.id : null)
  const festivals = [...new Set(goingRows.flatMap((row) => festivalOf(row) ?? []))]
  let dayRows: Row[] = goingRows
  if (festivals.length) {
    const all = await db.from('shows').select('id, title, date_time, series:show_series(id, type)').in('series_id', festivals)
      .gte('date_time', new Date(now.getTime() - (REVIEW_CARD_DAYS + 12) * DAY).toISOString())
      .lt('date_time', new Date(now.getTime() + 10 * DAY).toISOString()).limit(200)
    if (all.error) throw new Error(all.error.message)
    dayRows = (all.data ?? []) as unknown as Row[]
  }
  const schedule = await readSchedules(db, [...new Set([...goingRows, ...dayRows].map((row) => row.id))])
  const shows = goingRows.map((row) => toShow(row, schedule))
  const days = dayRows.map((row) => toShow(row, schedule))
  return reviewPrompts(userId, shows, reviewed, days, now).filter((prompt) => isReviewOpen(prompt, now))
}
