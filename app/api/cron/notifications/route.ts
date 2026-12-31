import { lookAfterAccounts } from '@/lib/accounts/job.server'
import { sendHeldAdminAlerts } from '@/lib/admin-alerts/index.server'
import { afterAnswer } from '@/lib/after-answer'
import { cronRoute } from '@/lib/cron-route.server'
import { tidyJournalFiles } from '@/lib/journal/server/tidying.server'
import { maintenanceEnded } from '@/lib/monitoring/scheduled-runs.server'
import { runNotificationJob } from '@/lib/notifications/job'
import { notificationRuntime } from '@/lib/notifications/runtime.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { checkUsageCounting } from '@/lib/usage-limits.server'

// FT-0226, FT-0295: one bounded run of the notification job (show changes, show reminders, planning and sending push, and
// retention four times a day; once a day also the files the Journal no longer needs; once an hour the accounts that are leaving and whether what
// members add is counted; at the end alerts to the owner that were held back). Called by the V2 project's own scheduler (a Supabase pg_cron + pg_net job the owner creates;
// Vercel Hobby cron runs only daily) every five minutes, never from the browser. Exactly `Authorization: Bearer <CRON_SECRET>`,
// failing closed; without it nothing is read or written. One run at a time (the job ledger's lease): an overlapping call
// answers "busy". The run stops itself after about 40 seconds. Without VAPID keys push is off and the run still creates and
// plans notifications. The scheduler itself is configured outside this repository.

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Retained elevation: a scheduled job has no member session.
const handle = cronRoute('the notification job', 'failed', async () => {
  const { store, sender } = notificationRuntime()
  const summary = await runNotificationJob(store, sender, new Date(), () => tidyJournalFiles(createSupabaseAdminClient()), () => lookAfterAccounts(createSupabaseAdminClient()), () => checkUsageCounting(createSupabaseAdminClient()), sendHeldAdminAlerts)
  if (summary.status !== 'busy') afterAnswer('Alerts about maintenance', () => maintenanceEnded(summary))
  return summary
})

export const GET = handle
export const POST = handle
