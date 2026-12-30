import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import { categoryWanted } from '@/lib/notifications/preferences'
import { REMINDER_CANDIDATE_LIMIT, type NotificationStore } from '@/lib/notifications/store'
import { showReminderContent } from '@/lib/notifications/templates'
import { decideReminder } from '@/lib/notifications/timing'

/*
 * Consumer: a reminder before a show the member is going to. The job looks at the shows starting in the next three days and,
 * for each member who is Going, creates the reminder when it falls inside the next 36 hours, scheduled for the time the
 * member chose (notification_settings.reminder_lead). Until then it does not exist for the member.
 *
 * Every run also compares the reminders not delivered yet with what is true now. One whose member is no longer Going, whose show
 * moved, was removed or has begun, or whose member switched reminders off is withdrawn. One that was withdrawn and is true again (the
 * show-change consumer withdraws on every change, also of the venue alone; a show moved and moved back; Going again) stands again, with
 * the text of the show as it is now: its key is the same, so a new one could not be created. New ones are written before old ones are
 * withdrawn, so a run that dies in between is finished by the next. A delivered reminder is history and is never touched.
 *
 * The dedup key is the show and its start, not the timing: a member who changes the timing is reminded once, at the timing in
 * force when the reminder was created. Reminders are about the member's own plan: only Going, never Maybe. A member who answered Going after the reminder was
 * due is not reminded of what they just decided.
 */

const WINDOW_HOURS = 72
const HORIZON_HOURS = 36
/** How far back a withdrawn reminder can still be about a show inside the window. */
const REMEMBERED_HOURS = 120
const KIND = 'show.reminder'

export interface ReminderSummary {
  candidates: number
  scheduled: number
  created: number
  /** Reminders taken back because what they announced is no longer true. Absent when there were none. */
  withdrawn?: number
  /** Reminders that stand again or were given the text of the show as it is now. Absent when there were none. */
  updated?: number
}

const ofMember = (userId: string, key: string) => `${userId} ${key}`

export async function generateShowReminders(store: NotificationStore, now: Date = new Date()): Promise<ReminderSummary> {
  const candidates = await store.reminderCandidates(now, new Date(now.getTime() + WINDOW_HOURS * 3_600_000))
  const reminders = await store.scheduledReminders(KIND, new Date(now.getTime() - REMEMBERED_HOURS * 3_600_000))
  const summary: ReminderSummary = { candidates: candidates.length, scheduled: 0, created: 0 }
  if (!candidates.length && !reminders.length) return summary
  const byKey = new Map(reminders.map((reminder) => [ofMember(reminder.user_id, reminder.dedup_key), reminder]))
  const members = await store.members([...new Set(candidates.map((candidate) => candidate.user_id))])
  const current = new Set<string>()
  let updated = 0
  const requests: NotificationRequest[] = []
  for (const { show, user_id, rsvp_updated_at } of candidates) {
    const member = members.get(user_id)
    if (!member) continue
    const showStart = new Date(show.date_time)
    const decision = decideReminder({
      now, showStart, lead: member.settings.reminderLead, timeZone: member.settings.timezone,
      rsvpUpdatedAt: rsvp_updated_at ? new Date(rsvp_updated_at) : null, horizonHours: HORIZON_HOURS,
    })
    if (!categoryWanted(member.choices.show_reminders) || (!decision.send && (decision.reason === 'off' || decision.reason === 'show_started'))) continue
    const key = dedupKey('show-reminder', show.id, showStart.getTime())
    current.add(ofMember(user_id, key))
    if (!decision.send) continue
    summary.scheduled += 1
    const existing = byKey.get(ofMember(user_id, key))
    if (existing) {
      // Delivered, or in the member's list already: it stays as they saw it.
      if (existing.planned_at || (!existing.cancelled_at && new Date(existing.visible_at) <= now)) continue
      // The time stays the one in force when the reminder was created, unless that has passed.
      const visibleAt = new Date(Math.max(new Date(existing.visible_at).getTime(), now.getTime()))
      const content = showReminderContent(show, visibleAt)
      // Without the venue's zone the time would read in Eastern, so a text alone is not replaced then: the zone may just not have been read.
      const reworded = Boolean(show.venue_time_zone) && (existing.title !== content.title || existing.body !== content.body)
      if ((existing.cancelled_at || reworded) && await store.rescheduleReminder(existing.id, { visible_at: visibleAt.toISOString(), title: content.title, body: content.body })) updated += 1
      continue
    }
    requests.push({
      userId: user_id, category: 'show_reminders', kind: KIND, url: `/shows/${show.id}`, topic: `show:${show.id}`,
      dedupKey: key,
      visibleAt: decision.visibleAt, urgent: false, ...showReminderContent(show, decision.visibleAt),
    })
  }
  if (requests.length) summary.created = (await produce(store, requests, now)).created
  if (updated) summary.updated = updated

  // A full answer may be missing members who are still Going, so then nothing is taken back.
  if (candidates.length < REMINDER_CANDIDATE_LIMIT) {
    const outdated = reminders.filter((reminder) => !reminder.planned_at && !reminder.cancelled_at && !current.has(ofMember(reminder.user_id, reminder.dedup_key)))
    const withdrawn = outdated.length ? await store.withdrawReminders(outdated.map((reminder) => reminder.id), now) : 0
    if (withdrawn) summary.withdrawn = withdrawn
  }
  return summary
}
