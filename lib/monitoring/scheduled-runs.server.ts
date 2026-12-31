import 'server-only'
import type { AlertOutcome } from '@/lib/admin-alerts/alerts'
import { adminAlertOver, reportAdminAlert } from '@/lib/admin-alerts/index.server'
import { JOB_NAMES, type JobName } from '@/lib/job-runs'
import { createHeartbeat, readPingKey, type Heartbeat } from '@/lib/monitoring/heartbeat.server'

/*
 * Who tells the owner about a scheduled job, so that one failure is one message (README.md, "Who tells what"):
 *
 *   it ran and failed        the application's own alert, if that is on: it knows how often and since when. The heartbeat then only says that the job ran.
 *   the same, with that off  the heartbeat says "failed", and Healthchecks.io tells. The same while Pushover does not take the alert.
 *   it was not called        no heartbeat arrives, and Healthchecks.io tells.
 *   the database is away     neither: the outside monitor of the database tells. If it lasts longer than the check's grace time, Healthchecks.io does too.
 */

/** The job a scheduled address runs: the end of its path is the job's name in the list of runs. Null for anything else. */
export function jobOfPath(url: string): JobName | null {
  const name = new URL(url).pathname.replace(/\/$/, '').split('/').at(-1) ?? ''
  return Object.hasOwn(JOB_NAMES, name) ? name as JobName : null
}

export interface RunMonitors { report: (job: JobName) => Promise<AlertOutcome>; over: (job: JobName) => Promise<AlertOutcome>; heartbeat: () => Heartbeat | null }

const monitors: RunMonitors = {
  report: (job) => reportAdminAlert({ category: 'scheduled_jobs', subject: job, facts: {} }),
  over: (job) => adminAlertOver({ category: 'scheduled_jobs', subject: job }),
  heartbeat: () => { const key = readPingKey(); return key ? createHeartbeat(key) : null },
}

/** The steps of the notification job that look after the application itself. They run hourly or less, so the job's own alert, which needs failures in a row, never names them. */
const MAINTENANCE = { maintenance: 'retention', journal: 'journal_files', counting: 'usage_counting', accounts: 'account_deletion' } as const
/** The step for accounts goes on after one that could not be deleted, and deletes nobody while the two stores of its records differ: both are only in its counts. */
const COUNTED = { accounts: ['accounts_failed', 'accounts_records_ahead'] } as Partial<Record<keyof typeof MAINTENANCE, string[]>>

export interface MaintenanceMonitors { report: typeof reportAdminAlert; over: typeof adminAlertOver }

/** Called once the scheduler has its answer: each of those steps that this run came to is told, one after the other. */
export async function maintenanceEnded({ ran, failedSteps, counts = {} }: { ran: string[]; failedSteps: string[]; counts?: Record<string, number> }, { report, over }: MaintenanceMonitors = { report: reportAdminAlert, over: adminAlertOver }): Promise<void> {
  for (const [step, subject] of Object.entries(MAINTENANCE) as [keyof typeof MAINTENANCE, (typeof MAINTENANCE)[keyof typeof MAINTENANCE]][]) {
    if (!ran.includes(step)) continue
    if (failedSteps.includes(step) || COUNTED[step]?.some((name) => counts[name] > 0)) await report({ category: 'operations', subject, facts: {} })
    else await over({ category: 'operations', subject })
  }
}

/** Called once the scheduler has its answer. Nothing it does can change or fail the run. */
export async function runEnded(job: JobName, how: 'worked' | 'failed', { report, over, heartbeat }: RunMonitors = monitors): Promise<void> {
  const told = how === 'failed' ? await report(job) : await over(job)
  const send = heartbeat()
  if (!send) return
  if (how === 'worked') { await send(job, 'ran'); return }
  if (told.status === 'failed' && told.failure === 'store') return
  // The alert is on, but its message does not get out: Pushover is not taking it, or the most for an hour or a day is reached.
  const tells = told.status === 'delivered' || (told.status === 'quiet' && !['retry', 'paused', 'limit'].includes(told.reason))
  await send(job, tells ? 'ran' : 'failed')
}
