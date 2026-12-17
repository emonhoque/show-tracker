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
  schedule?: Array<TimedEntry & { starts_at: string }> | null
}

const one = <T,>(value: T | T[] | null | undefined) => (Array.isArray(value) ? value[0] : value) ?? null
const COLUMNS = 'id, title, date_time, series:show_series(id, type), schedule:show_schedule_items(kind, starts_at, ends_at)'
const DAY = 86_400_000

const toShow = (row: Row): ReviewShow => {
  const series = one(row.series)
  return { id: row.id, title: row.title, date_time: row.date_time, festivalId: series?.type === 'festival' ? series.id : null, schedule: row.schedule ?? [] }
}

export async function fetchReviewPrompts(db: SupabaseClient, userId: string, now: Date): Promise<ReviewPrompt[]> {
  // A companion closes at most 62 hours after the start, and the card stays REVIEW_CARD_DAYS after that.
  const since = new Date(now.getTime() - (REVIEW_CARD_DAYS + 3) * DAY).toISOString()
  const going = await db.from('shows').select(`${COLUMNS}, rsvps!inner(status)`)
    .eq('rsvps.user_id', userId).eq('rsvps.status', 'going')
    .gte('date_time', since).lt('date_time', now.toISOString())
    .order('date_time', { ascending: true }).limit(200)
  if (going.error) throw new Error(going.error.message)
  const shows = ((going.data ?? []) as unknown as Row[]).map(toShow)
  if (shows.length === 0) return []

  const reviews = await db.from('attendance_reviews').select('show_id').eq('user_id', userId).in('show_id', shows.map((show) => show.id))
  if (reviews.error) throw new Error(reviews.error.message)
  const reviewed = new Set((reviews.data ?? []).map((row) => row.show_id as string))

  // A festival edition is over only when its last day is: read every day of the festivals involved, Going or not.
  const festivals = [...new Set(shows.flatMap((show) => (show.festivalId ? [show.festivalId] : [])))]
  let days: ReviewShow[] = shows
  if (festivals.length) {
    const all = await db.from('shows').select(COLUMNS).in('series_id', festivals)
      .gte('date_time', new Date(now.getTime() - (REVIEW_CARD_DAYS + 12) * DAY).toISOString())
      .lt('date_time', new Date(now.getTime() + 10 * DAY).toISOString()).limit(200)
    if (all.error) throw new Error(all.error.message)
    days = ((all.data ?? []) as unknown as Row[]).map(toShow)
  }
  return reviewPrompts(userId, shows, reviewed, days, now).filter((prompt) => isReviewOpen(prompt, now))
}
