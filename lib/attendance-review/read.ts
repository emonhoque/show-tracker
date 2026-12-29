import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isReviewOpen, REVIEW_CARD_DAYS, reviewPrompts, type ReviewPrompt, type ReviewShow } from '@/lib/attendance-review/trigger'
import type { TimedEntry } from '@/lib/show-lifecycle'

/*
 * The shows the signed-in member could review now (V2.1 Task 6, FT-0074): past Going shows whose Event Companion window has
 * closed, a few days old at most, without a review record. Read on the member's session, so row level security limits every
 * row to what they may see. One request, because Home waits for it before it draws the next show under the card.
 */

interface Day { id: string; title: string | null; date_time: string; zone: { time_zone: string | null } | null; schedule: TimedEntry[] | null }
interface Row extends Day {
  series: { id: string; type: string | null; days: Day[] | null } | null
  reviews: Array<{ show_id: string }> | null
}

const DAY = 86_400_000
const ZONE = 'zone:venues(time_zone)'

const toShow = (day: Day, festivalId: string | null): ReviewShow =>
  ({ id: day.id, title: day.title, date_time: day.date_time, ...(day.zone?.time_zone ? { venue_time_zone: day.zone.time_zone } : {}), festivalId, schedule: day.schedule ?? [] })

export async function fetchReviewPrompts(db: SupabaseClient, userId: string, now: Date): Promise<ReviewPrompt[]> {
  // A companion closes at most 62 hours after the start, and the card stays REVIEW_CARD_DAYS after that.
  const since = new Date(now.getTime() - (REVIEW_CARD_DAYS + 3) * DAY).toISOString()
  // With each show: the published timetable, which decides when it is over; the member's review; and every day of its festival, Going or
  // not, since a festival edition is over only when its last day is.
  const timetable = 'schedule:show_schedule_items(kind, starts_at, ends_at)'
  const { data, error } = await db.from('shows')
    .select(`id, title, date_time, ${ZONE}, ${timetable}, series:show_series(id, type, days:shows(id, title, date_time, ${ZONE}, ${timetable})), reviews:attendance_reviews(show_id), rsvps!inner(status)`)
    .eq('rsvps.user_id', userId).eq('rsvps.status', 'going').eq('reviews.user_id', userId)
    // Nobody saw a set at a show that was postponed or cancelled, and a festival does not wait for a day that is off.
    .is('lifecycle_status', null).is('series.days.lifecycle_status', null)
    .gte('date_time', since).lt('date_time', now.toISOString())
    .gte('series.days.date_time', new Date(now.getTime() - (REVIEW_CARD_DAYS + 12) * DAY).toISOString())
    .lt('series.days.date_time', new Date(now.getTime() + 30 * DAY).toISOString())
    .order('date_time', { ascending: true }).limit(200)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as unknown as Row[]
  const festivalOf = ({ series }: Row) => (series?.type === 'festival' ? series.id : null)
  const reviewed = new Set(rows.filter((row) => row.reviews?.length).map((row) => row.id))
  const days = new Map(rows.map((row) => [row.id, toShow(row, festivalOf(row))]))
  for (const row of rows) for (const day of (festivalOf(row) && row.series?.days) || []) days.set(day.id, toShow(day, festivalOf(row)))
  return reviewPrompts(rows.map((row) => toShow(row, festivalOf(row))), reviewed, [...days.values()], now).filter((prompt) => isReviewOpen(prompt, now))
}
