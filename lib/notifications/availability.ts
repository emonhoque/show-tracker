import type { PushState } from '@/lib/notifications/push-support'

/*
 * What currently works in notifications, in words a member can act on (V2.1 acceptance C-1, C-3). Three separate things:
 *
 *   in-app     the Notification Center. A badge you earn is recorded there the moment you earn it (the member's own session
 *              writes it), so it works without any scheduler.
 *   scheduled  show changes, show reminders and the after-the-show prompt are created by the scheduled notification job
 *              (lib/notifications/job.ts). Until the owner schedules it (a pg_cron call every five minutes) none of them is
 *              created.
 *   push       Web Push needs the VAPID keys, and what it pushes is planned and sent by the same scheduled job.
 *
 * A member's own session cannot see whether the job runs (the run ledger is administrators' only, and the service-role
 * client is never used in a member route), so the application is told by one setting, NOTIFICATIONS_SCHEDULER_ACTIVE=1,
 * which the owner sets when the job is scheduled and checked (availability.server.ts). Integrations & Jobs shows the
 * setting beside the recorded runs, so a setting that disagrees with the runs is visible to administrators. Unset, or
 * anything but "1", means off.
 */

export const SCHEDULER_SETTING = 'NOTIFICATIONS_SCHEDULER_ACTIVE'

/** Categories created by the scheduled job. Achievements are the only active category the member's own session writes. */
export const SCHEDULED_CATEGORIES: readonly string[] = ['show_changes', 'show_reminders', 'attendance_review']

export type AvailabilityStatus = 'working' | 'waiting' | 'unavailable'
export interface AvailabilityRow { id: 'in_app' | 'scheduled' | 'push'; title: string; status: AvailabilityStatus; label: string; detail: string }

const PUSH_ROW: Record<PushState, { status: AvailabilityStatus; label: string; detail: string }> = {
  unavailable: { status: 'unavailable', label: 'Not available here', detail: 'This version of Show Tracker has no push keys, so nothing is sent to devices.' },
  unsupported: { status: 'unavailable', label: 'Not on this browser', detail: 'This browser cannot receive push. Your Notification Center is not affected.' },
  ios_install: { status: 'waiting', label: 'Needs the installed app', detail: 'On iPhone and iPad, push works only after Show Tracker is added to the Home Screen.' },
  denied: { status: 'waiting', label: 'Blocked in your browser', detail: 'Allow notifications for Show Tracker in your browser or device settings.' },
  ready: { status: 'waiting', label: 'Off on this device', detail: 'Turn it on below to choose what is pushed to this device.' },
  enabled: { status: 'working', label: 'On for this device', detail: 'Pushes follow your choices below.' },
}

/** The three rows of "What works today". `scheduled` is the setting above; `push` is this device's push state. */
export function availabilityRows(scheduled: boolean, push: PushState): AvailabilityRow[] {
  const pushRow = PUSH_ROW[push]
  // Push is planned and sent by the scheduled job, so a device that can receive push still gets nothing until it runs.
  const pushShown = scheduled || pushRow.status === 'unavailable' ? pushRow
    : { status: 'waiting' as const, label: 'Waiting for scheduled notifications', detail: 'Pushes are sent by the scheduled job, so none arrive until it is switched on. You can set this device up now.' }
  return [
    { id: 'in_app', title: 'Badges in your Notification Center', status: 'working', label: 'Working', detail: 'A badge you earn is recorded in your Notification Center as soon as you earn it.' },
    scheduled
      ? { id: 'scheduled', title: 'Show changes, reminders and the after-the-show prompt', status: 'working', label: 'Enabled', detail: 'Scheduled notifications are switched on. These are created for you on a schedule and appear in your Notification Center, or are pushed if you chose that below.' }
      : { id: 'scheduled', title: 'Show changes, reminders and the after-the-show prompt', status: 'waiting', label: 'Not switched on yet', detail: 'They are created by a scheduled job that is not running yet, so none appears. Your choices below are saved and apply when it starts.' },
    { id: 'push', title: 'Push to your devices', status: pushShown.status, label: pushShown.label, detail: pushShown.detail },
  ]
}

/** The Notification Center's empty state, so it only mentions what can arrive. */
export function emptyCenterText(scheduled: boolean): string {
  return scheduled
    ? 'Show changes, reminders and badges you earn appear here. You choose what you receive in Settings.'
    : 'Badges you earn appear here. Show changes and reminders will appear once scheduled notifications are switched on. Settings shows what is available.'
}
