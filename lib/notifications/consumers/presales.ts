import { dedupKey, type NotificationRequest } from '@/lib/notifications/request'
import { produce } from '@/lib/notifications/engine'
import type { NotificationStore } from '@/lib/notifications/store'
import { presaleReminderContent } from '@/lib/notifications/templates'
import { PRESALE_REMINDER_LEAD_MINUTES } from '@/lib/presales'

/*
 * Consumer: a presale is about to start (FT-0314, DEC-1053). Who is told is decided by the database (public.notification_presale_candidates): active members
 * who answered Going or Maybe and have no secured ticket. In the Notification Center unless they switched it off; pushed only for those who chose that.
 * The Discord reminder of the presale bot is a channel of its own with its own ledger; neither reads the other.
 *
 * The notification is created when it is due, never ahead of time, so nothing has to be taken back: a presale that was cancelled or moved, a show that was
 * cancelled or recycled, a ticket that was secured and an answer that was changed are all judged at that moment. The dedup key holds the presale and its
 * start: however often the job runs there is one notice, and a presale moved to another time has one of its own. A run up to a minute early still counts as on
 * time, because the next one is five minutes later. After the start nothing is sent, so a scheduler that was off announces nothing late.
 *
 * It is `urgent`: a presale does not wait for quiet hours to end, and whoever gets it chose push for this category.
 */

const LEAD_MS = PRESALE_REMINDER_LEAD_MINUTES * 60_000
const EARLY_MS = 60_000

export interface PresaleSummary { candidates: number; created: number }

export async function generatePresaleReminders(store: NotificationStore, now: Date = new Date()): Promise<PresaleSummary> {
  const candidates = await store.presaleCandidates(now, new Date(now.getTime() + LEAD_MS + EARLY_MS))
  const summary: PresaleSummary = { candidates: candidates.length, created: 0 }
  if (!candidates.length) return summary
  const requests = candidates.map((candidate): NotificationRequest => ({
    userId: candidate.user_id, category: 'presales', kind: 'presale.reminder', url: `/shows/${candidate.show_id}#presales`,
    topic: `show:${candidate.show_id}`,
    dedupKey: dedupKey('presale', candidate.presale_id, new Date(candidate.starts_at).getTime()),
    visibleAt: now, urgent: true,
    ...presaleReminderContent(candidate),
  }))
  summary.created = (await produce(store, requests, now)).created
  return summary
}
