import { planDeliveries, sendDue, type PushSender } from '@/lib/notifications/engine'
import { processShowChanges } from '@/lib/notifications/consumers/show-changes'
import { generateShowReminders } from '@/lib/notifications/consumers/show-reminders'
import { generateAttendanceReviews } from '@/lib/notifications/consumers/attendance-review'
import { generateFestivalStageReminders } from '@/lib/notifications/consumers/festival-stage-changes'
import { generatePresaleReminders } from '@/lib/notifications/consumers/presales'
import { generateBucketListAlerts } from '@/lib/notifications/consumers/bucket-list'
import { announceNewShows } from '@/lib/notifications/consumers/new-shows'
import type { NotificationStore } from '@/lib/notifications/store'

/*
 * The scheduled notification job (FT-0226, on the job ledger of FT-0295). One run, started by whatever the owner
 * schedules (a Supabase pg_cron job calling /api/cron/notifications every five minutes; Vercel Hobby cron is daily), does,
 * in this order:
 *
 *   1. show changes      outbox events from show edits become notifications;
 *   2. show reminders    reminders due in the next 36 hours are created, scheduled, and those not sent yet follow the show and the answer;
 *   3. attendance review the post-show review prompt is created for members it is due for (FT-0074);
 *   4. festival          stage-change reminders for planned sets starting within 90 minutes are created, and those not sent yet
 *                        follow the timetable, the plans and the lead time as they are now (FT-0174, DR-449);
 *   5. presales          members without a ticket are told 15 minutes before a presale starts (FT-0314);
 *   6. bucket list       members whose listed artist is on an upcoming show are told, once (FT-0140);
 *   7. new shows         shows added since the last run are announced together, once (FT-0403);
 *   8. plan              visible notifications become push deliveries, held for quiet hours;
 *   9. send              due deliveries are pushed, within the time budget;
 *  10. maintenance       four times a day: retention;
 *  11. journal           once a day: files of the Journal that belong to no photo any more are deleted (MIG-135). It has nothing to do with
 *                        notifications and stands here, last, so that no second scheduler is needed;
 *  12. accounts          once an hour: deletions whose day has come, reminders of them, open appeals (lib/accounts/job.server.ts). Here for the same reason.
 *  13. counting          once an hour: every counter of what members add is tried and undone (FT-0297). Here for the same reason.
 *  14. alerts            messages to the owner that a pause, a limit or an outage held back are tried again (lib/admin-alerts). Nothing at all while alerts are not set up.
 *
 * Every step is idempotent (dedup keys, a unique delivery per device, leases), so a run that dies halfway or two overlapping
 * calls cannot send anything twice. The run ledger (public.job_runs) keeps one live run per job; an overlapping call
 * answers "busy". A step that fails is counted and named and does not stop the others. The summary holds counts and step names only.
 */

export const JOB_NAME = 'notifications'
export const JOB_LEASE_SECONDS = 120
export const JOB_BUDGET_MS = 40_000

export type JobSummary =
  | { status: 'busy' }
  | { status: 'succeeded' | 'failed'; counts: Record<string, number>; failedSteps: string[]; /** Every step this run came to, the failed ones too. */ ran: string[] }

export async function runNotificationJob(store: NotificationStore, sender: PushSender | null, now: Date = new Date(), tidyJournal?: () => Promise<Record<string, number>>, accounts?: () => Promise<Record<string, number>>, checkCounting?: () => Promise<Record<string, number>>, sendHeldAlerts?: (latest: number) => Promise<{ sent: number; failed: number }>): Promise<JobSummary> {
  const runId = await store.startRun(JOB_NAME, JOB_LEASE_SECONDS)
  if (!runId) return { status: 'busy' }
  const deadline = Date.now() + JOB_BUDGET_MS
  const counts: Record<string, number> = {}
  const failedSteps: string[] = [], ran: string[] = []

  const step = async (name: string, work: () => Promise<Record<string, number>>) => {
    ran.push(name)
    try {
      for (const [key, value] of Object.entries(await work())) counts[`${name}_${key}`] = value
    } catch (error) {
      // Only the step and the error's class are recorded: never a message that could hold member content.
      console.error(`Notification job step ${name} failed:`, error instanceof Error ? error.name : 'unexpected')
      failedSteps.push(name)
    }
  }

  await step('changes', async () => { const r = await processShowChanges(store, now); return { events: r.events, shows: r.shows, notified: r.notified, stale: r.stale } })
  await step('reminders', async () => { const r = await generateShowReminders(store, now); const found: Record<string, number> = { ...r }; delete found.scheduled; return found })
  await step('reviews', async () => { const r = await generateAttendanceReviews(store, now); return { candidates: r.candidates, prompts: r.prompts, created: r.created } })
  await step('festival', async () => { const r = await generateFestivalStageReminders(store, now); return { ...r } })
  await step('presales', async () => { const r = await generatePresaleReminders(store, now); return { candidates: r.candidates, created: r.created } })
  await step('bucket', async () => { const r = await generateBucketListAlerts(store, now); return { candidates: r.candidates, created: r.created } })
  // After the bucket list, so that a member who was just told about a show for that reason is not told again.
  await step('new_shows', async () => { const r = await announceNewShows(store, now); return { shows: r.shows, created: r.created } })
  await step('plan', async () => { const r = await planDeliveries(store, now, 200, sender !== null); return { notifications: r.notifications, deliveries: r.deliveries, held: r.held } })
  if (sender) await step('send', async () => { const r = await sendDue(store, sender, { deadline }); return { claimed: r.claimed, sent: r.sent, retried: r.retried, gone: r.gone, failed: r.failed } })
  else counts.send_unconfigured = 1
  if (now.getUTCMinutes() < 5 && now.getUTCHours() % 6 === 3) await step('maintenance', () => store.maintenance())
  if (tidyJournal && now.getUTCMinutes() < 5 && now.getUTCHours() === 10) await step('journal', tidyJournal)
  if (accounts && now.getUTCMinutes() < 5) await step('accounts', accounts)
  if (checkCounting && now.getUTCMinutes() < 5) await step('counting', checkCounting)
  // Without time left it waits for the next run, in five minutes. A message that does not go out is counted; it never makes the run a failed one.
  if (sendHeldAlerts && Date.now() < deadline) await step('alerts', async () => { const r = await sendHeldAlerts(deadline); return { sent: r.sent, failed: r.failed } })

  const status = failedSteps.length ? 'failed' : 'succeeded'
  await store.finishRun(runId, status, { ...counts, failed_steps: failedSteps.length, ...(failedSteps.length ? { failed_step_names: failedSteps } : {}) }, failedSteps.length ? 'step_failed' : undefined)
  return { status, counts, failedSteps, ran }
}
