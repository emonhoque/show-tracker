import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import { categoryWanted } from '@/lib/notifications/preferences'
import { FESTIVAL_CANDIDATE_LIMIT, type NotificationStore, type ScheduledReminder } from '@/lib/notifications/store'
import { festivalStageChangeContent } from '@/lib/notifications/templates'

/*
 * Consumer: the Festival Mode stage-change reminder (FT-0174, FESTIVAL-MODE section 6). When a member's next planned set is on a
 * different stage than the planned set before it, they are reminded `festival_lead_minutes` (their own choice, default 15)
 * before it starts. Consecutive sets on the same stage, and sets with no stage, never produce one. It reads planned sets
 * (companion_set_picks), which are never attendance, and changes nothing but its own notifications.
 *
 * The job reads the sets starting in the next hour and a half (the longest lead is an hour), so a reminder is created up to 85
 * minutes before it is due, and the timetable, the plans or the lead can change in between. So every run also compares the
 * reminders not delivered yet with what is true now (DR-449): one whose set moved, changed stage, was removed, is no longer
 * planned or has begun is withdrawn; one whose time or text changed follows, as long as the member cannot see it yet. The dedup
 * key names the start and the stage, so a moved set gets a new reminder and a set moved back gets its first one back. A
 * delivered reminder is history and is never touched. New ones are written before old ones are withdrawn, so a run that dies
 * in between leaves nobody without a reminder and the next run finishes it.
 *
 * A reminder whose due time is already more than six minutes past is not created: the member planned the set late and just
 * decided it. That does not hold for a set they were already reminded of, or were about to be, which has moved since. It is
 * `urgent`: it is time-critical and the member chose the category, so quiet hours do not hold it. Push off for the category
 * means no push; in-app stays.
 */

const LOOK_AHEAD_MS = 90 * 60_000
const LATE_TOLERANCE_MS = 6 * 60_000
/** How far back a delivered or withdrawn reminder still tells that a set was planned before it moved. */
const REMEMBERED_MS = 12 * 3_600_000
const KIND = 'festival.stage_change'
const KEY = 'festival-set'

export interface FestivalReminderSummary {
  candidates: number
  created: number
  /** Reminders taken back because what they announced is no longer true. Absent when there were none. */
  withdrawn?: number
  /** Reminders given a new time or text, or standing again. Absent when there were none. */
  updated?: number
}

const ofMember = (userId: string, key: string) => `${userId} ${key}`
/** The set a reminder is about: its key without the start and the stage. */
const setOf = (reminder: ScheduledReminder) => ofMember(reminder.user_id, reminder.dedup_key.split(':', 2).join(':'))

export async function generateFestivalStageReminders(store: NotificationStore, now: Date = new Date()): Promise<FestivalReminderSummary> {
  const candidates = await store.festivalCandidates(now, new Date(now.getTime() + LOOK_AHEAD_MS))
  const reminders = await store.scheduledReminders(KIND, new Date(now.getTime() - REMEMBERED_MS))
  const summary: FestivalReminderSummary = { candidates: candidates.length, created: 0 }
  if (!candidates.length && !reminders.length) return summary

  const byKey = new Map(reminders.map((reminder) => [ofMember(reminder.user_id, reminder.dedup_key), reminder]))
  // Sets with a reminder that stands or was delivered. A withdrawn one does not count: the member may have dropped the set themselves.
  const reminded = new Set(reminders.filter((reminder) => !reminder.cancelled_at).map(setOf))
  const members = candidates.length ? await store.members([...new Set(candidates.map((candidate) => candidate.user_id))]) : new Map()
  const requests: NotificationRequest[] = []
  const current = new Set<string>()
  let updated = 0
  for (const candidate of candidates) {
    const member = members.get(candidate.user_id)
    const start = new Date(candidate.starts_at).getTime()
    if (!member || !categoryWanted(member.choices.festival_schedule) || start <= now.getTime()) continue
    const key = dedupKey(KEY, candidate.item_id, start, candidate.stage)
    const existing = byKey.get(ofMember(candidate.user_id, key))
    current.add(ofMember(candidate.user_id, key))
    const lead = member.settings.festivalLeadMinutes
    const due = start - lead * 60_000
    const visibleAt = new Date(Math.max(due, now.getTime()))
    const content = festivalStageChangeContent(
      { label: candidate.label, stage: candidate.stage, prev_stage: candidate.prev_stage, starts_at: candidate.starts_at, venue_time_zone: candidate.venue_time_zone },
      Math.min(lead, Math.ceil((start - visibleAt.getTime()) / 60_000)),
    )
    const late = due < now.getTime() - LATE_TOLERANCE_MS
    if (existing) {
      // Delivered, or in the member's list already: it stays as they saw it.
      if (existing.planned_at || (!existing.cancelled_at && new Date(existing.visible_at) <= now)) continue
      if (existing.cancelled_at && late) continue
      const moved = Boolean(existing.cancelled_at) || new Date(existing.visible_at).getTime() !== visibleAt.getTime()
      // Without the venue's zone the time would read in Eastern, so a text alone is not replaced then: the zone may just not have been read.
      const reworded = Boolean(candidate.venue_time_zone) && (existing.title !== content.title || existing.body !== content.body)
      if ((moved || reworded) && await store.rescheduleReminder(existing.id, { visible_at: visibleAt.toISOString(), title: content.title, body: content.body })) updated += 1
      continue
    }
    if (late && !reminded.has(ofMember(candidate.user_id, dedupKey(KEY, candidate.item_id)))) continue
    requests.push({
      userId: candidate.user_id, category: 'festival_schedule', kind: KIND, url: `/shows/${candidate.show_id}/day`,
      topic: `show:${candidate.show_id}`, dedupKey: key, visibleAt, urgent: true, ...content,
    })
  }
  if (requests.length) summary.created = (await produce(store, requests, now)).created
  if (updated) summary.updated = updated

  // A full answer may be missing sets that still stand, so then nothing is taken back: the next run, closer to the start, sees them.
  if (candidates.length < FESTIVAL_CANDIDATE_LIMIT) {
    const outdated = reminders.filter((reminder) => !reminder.planned_at && !reminder.cancelled_at && !current.has(ofMember(reminder.user_id, reminder.dedup_key)))
    const withdrawn = outdated.length ? await store.withdrawReminders(outdated.map((reminder) => reminder.id), now) : 0
    if (withdrawn) summary.withdrawn = withdrawn
  }
  return summary
}
