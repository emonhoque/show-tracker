import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import type { NotificationStore } from '@/lib/notifications/store'
import { attendanceReviewContent } from '@/lib/notifications/templates'
import { isReviewDue, reviewPrompts, type ReviewShow } from '@/lib/attendance-review/trigger'
import type { TimedEntry } from '@/lib/companion/lifecycle'

/*
 * Consumer: the optional post-show attendance review (FT-0074, DR-416). It is the one producer of the `attendance_review`
 * category and a step of the scheduled notification job; the Home card (components/home/ReviewCard.tsx) is the same prompt
 * without any push support and needs none of this.
 *
 * Who and when are decided by lib/attendance-review/trigger.ts, the pure contract the Home card also uses: a member who was
 * Going to a show that has started, whose Event Companion window has closed (the show is over, grace included), who has not
 * answered the review, is told once, from the next 10:00 AM New York time after the show closed until seven days later. A
 * festival is one notification per edition, keyed on the edition's first day. Nothing needs the complete show lifecycle
 * (FT-0293): "over" is the companion window, the same rule the card uses.
 *
 * Eligibility is judged when the notification is created, which is when it becomes visible (the job runs every five minutes),
 * so a member who answered the review, or who is no longer Going, is simply not selected: nothing waits to be withdrawn. The
 * database function that selects members returns active members only. Nothing here changes an RSVP, a selection or a
 * statistic, and nothing here is attendance: planned sets (companion_set_picks) are never read. The notification is in-app
 * only unless the member chose push for the category (the registry default is push off) and its link is the Home page, where
 * the review is.
 */

/** Shows that started in the last 12 days: a show is reviewed at most about 10 days after it started (62-hour companion, next 10:00, 7 days). */
const LOOK_BACK_DAYS = 12
const DAY = 86_400_000

export interface ReviewSummary { candidates: number; prompts: number; created: number }

export async function generateAttendanceReviews(store: NotificationStore, now: Date = new Date()): Promise<ReviewSummary> {
  const from = new Date(now.getTime() - LOOK_BACK_DAYS * DAY)
  const candidates = await store.reviewCandidates(from, now)
  const summary: ReviewSummary = { candidates: candidates.length, prompts: 0, created: 0 }
  if (candidates.length === 0) return summary

  const rows = await store.reviewShows(from, now)
  const shows = new Map<string, ReviewShow>(rows.map((row) => [row.show_id, {
    id: row.show_id, title: row.title, date_time: row.date_time, festivalId: row.festival_id,
    schedule: (row.schedule ?? []).filter((item) => item.starts_at).map((item) => ({ kind: item.kind as TimedEntry['kind'], starts_at: item.starts_at!, ends_at: item.ends_at })),
  }]))
  const festivalDays = [...shows.values()].filter((show) => show.festivalId)

  const byMember = new Map<string, ReviewShow[]>()
  for (const { show_id, user_id } of candidates) {
    const show = shows.get(show_id)
    if (show) byMember.set(user_id, [...(byMember.get(user_id) ?? []), show])
  }
  const members = await store.members([...byMember.keys()])

  const requests: NotificationRequest[] = []
  for (const [userId, going] of byMember) {
    if (!members.has(userId)) continue
    // Every candidate is unanswered by construction, so the reviewed set is empty.
    for (const prompt of reviewPrompts(going, new Set(), festivalDays, now)) {
      if (!isReviewDue(prompt, now)) continue
      summary.prompts += 1
      const first = prompt.shows[0]
      requests.push({
        userId, category: 'attendance_review', kind: 'attendance.review', url: '/', topic: `show:${first.id}`,
        // One per member and show; for a festival, the edition's first day, so a member's days or answers changing never repeats it.
        dedupKey: dedupKey('attendance-review', prompt.editionKey),
        visibleAt: new Date(prompt.dueAt), urgent: false, ...attendanceReviewContent(prompt.shows.map((show) => ({ title: show.title ?? 'your show', date_time: show.date_time })), prompt.festival),
      })
    }
  }
  summary.created = (await produce(store, requests, now)).created
  return summary
}
