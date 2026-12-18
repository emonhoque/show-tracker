import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import type { NotificationStore } from '@/lib/notifications/store'
import { showReminderContent } from '@/lib/notifications/templates'
import { decideReminder } from '@/lib/notifications/timing'

/*
 * Consumer: a reminder before a show the member is going to. The job looks at the shows starting in the next three days and,
 * for each member who is Going, creates the reminder when it falls inside the next 36 hours, scheduled for the time the
 * member chose (notification_settings.reminder_lead). Until then it does not exist for the member; if the show moves in the
 * meantime the show-change consumer withdraws it, and the next run creates the new one (its dedup key names the start).
 *
 * The dedup key is the show and its start, not the timing: a member who changes the timing is reminded once, at the timing in
 * force when the reminder was created. Reminders are about the member's own plan: only Going, never Maybe. A member who answered Going after the reminder was
 * due is not reminded of what they just decided.
 */

const WINDOW_HOURS = 72
const HORIZON_HOURS = 36

export interface ReminderSummary { candidates: number; scheduled: number; created: number }

export async function generateShowReminders(store: NotificationStore, now: Date = new Date()): Promise<ReminderSummary> {
  const candidates = await store.reminderCandidates(now, new Date(now.getTime() + WINDOW_HOURS * 3_600_000))
  const summary: ReminderSummary = { candidates: candidates.length, scheduled: 0, created: 0 }
  if (!candidates.length) return summary
  const members = await store.members([...new Set(candidates.map((candidate) => candidate.user_id))])
  const requests: NotificationRequest[] = []
  for (const { show, user_id, rsvp_updated_at } of candidates) {
    const member = members.get(user_id)
    if (!member) continue
    const showStart = new Date(show.date_time)
    const decision = decideReminder({
      now, showStart, lead: member.settings.reminderLead, timeZone: member.settings.timezone,
      rsvpUpdatedAt: rsvp_updated_at ? new Date(rsvp_updated_at) : null, horizonHours: HORIZON_HOURS,
    })
    if (!decision.send) continue
    summary.scheduled += 1
    requests.push({
      userId: user_id, category: 'show_reminders', kind: 'show.reminder', url: `/shows/${show.id}`, topic: `show:${show.id}`,
      dedupKey: dedupKey('show-reminder', show.id, showStart.getTime()),
      visibleAt: decision.visibleAt, urgent: false, ...showReminderContent(show, decision.visibleAt),
    })
  }
  summary.created = (await produce(store, requests, now)).created
  return summary
}
