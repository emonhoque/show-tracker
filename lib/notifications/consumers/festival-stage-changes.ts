import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import type { NotificationStore } from '@/lib/notifications/store'
import { festivalStageChangeContent } from '@/lib/notifications/templates'

/*
 * Consumer: the Festival Mode stage-change reminder (FT-0174, FESTIVAL-MODE section 6). When a member's next planned set is on a
 * different stage than the planned set before it, they are reminded `festival_lead_minutes` (their own choice, default 15)
 * before it starts. Consecutive sets on the same stage, and sets with no stage, never produce one. It reads planned sets
 * (companion_set_picks), which are never attendance, and changes nothing but the notification it creates.
 *
 * The job reads the sets starting in the next hour and a half (the longest lead is an hour), so a reminder is created at most
 * 90 minutes before it is due: a set that moves later leaves at most that window of staleness, and the dedup key names the
 * start and the stage, so a moved set gets a new reminder. A reminder whose due time is already more than six minutes past
 * (the member planned the set late) is not created: the member just decided it. It is `urgent`: it is time-critical and
 * the member chose the category, so quiet hours do not hold it. Push off for the category means no push; in-app stays.
 */

const LOOK_AHEAD_MS = 90 * 60_000
const LATE_TOLERANCE_MS = 6 * 60_000

export interface FestivalReminderSummary { candidates: number; created: number }

export async function generateFestivalStageReminders(store: NotificationStore, now: Date = new Date()): Promise<FestivalReminderSummary> {
  const candidates = await store.festivalCandidates(now, new Date(now.getTime() + LOOK_AHEAD_MS))
  const summary: FestivalReminderSummary = { candidates: candidates.length, created: 0 }
  if (!candidates.length) return summary
  const members = await store.members([...new Set(candidates.map((candidate) => candidate.user_id))])
  const requests: NotificationRequest[] = []
  for (const candidate of candidates) {
    const member = members.get(candidate.user_id)
    if (!member) continue
    const lead = member.settings.festivalLeadMinutes
    const start = new Date(candidate.starts_at).getTime()
    const due = start - lead * 60_000
    if (due < now.getTime() - LATE_TOLERANCE_MS || start <= now.getTime()) continue
    requests.push({
      userId: candidate.user_id, category: 'festival_schedule', kind: 'festival.stage_change', url: `/shows/${candidate.show_id}/day`,
      topic: `show:${candidate.show_id}`,
      dedupKey: dedupKey('festival-set', candidate.item_id, start, candidate.stage),
      visibleAt: new Date(Math.max(due, now.getTime())), urgent: true,
      ...festivalStageChangeContent({ label: candidate.label, stage: candidate.stage, prev_stage: candidate.prev_stage, starts_at: candidate.starts_at, venue_time_zone: candidate.venue_time_zone }, lead),
    })
  }
  summary.created = (await produce(store, requests, now)).created
  return summary
}
