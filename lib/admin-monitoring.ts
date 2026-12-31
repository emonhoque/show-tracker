import type { MonitoringStatus } from '@/app/api/admin/monitoring/route'
import type { AlertAttempt } from '@/lib/admin-alerts/settings'
import type { IntegrationNotice } from '@/lib/admin-integrations'
import { adminAgo } from '@/lib/admin-time'

/*
 * FT-0410: the Alerts tab of Integrations & Jobs in words. Pure and client-safe. It knows what GET /api/admin/monitoring answers and nothing else:
 * whether something is set up, never a key, and that Pushover accepted a message, never that a phone showed it.
 */

export type { MonitoringStatus }

type Setup = MonitoringStatus['alerts']['setup']
const PUSHOVER_KEYS = 'PUSHOVER_APP_TOKEN and PUSHOVER_USER_KEY'

/** Both keys are there and well formed, so the test can go out. */
export const canSendTest = (setup: Setup) => setup === 'ready' || setup === 'tests_only'

/** The three parts of the monitoring, each set up in the deployment's own settings. The answer does not say which key of two is wrong, so both are named. */
export function monitoringParts({ alerts: { setup }, heartbeats, health_checks }: MonitoringStatus): Array<{ name: string; state: string; text: string }> {
  return [
    {
      name: 'Pushover', state: { ready: 'Set up', tests_only: 'Tests only', unusable: 'Not valid', not_configured: 'Not set up' }[setup],
      text: {
        ready: 'Sends the alerts on this page.',
        tests_only: 'The keys are there, but this is not production, so only a test can be sent.',
        unusable: `One of ${PUSHOVER_KEYS} is missing or not valid.`,
        not_configured: `Sends the alerts on this page. It needs ${PUSHOVER_KEYS}.`,
      }[setup],
    },
    {
      name: 'Healthchecks.io', state: heartbeats ? 'Set up' : 'Not set up',
      text: `Tells you when a scheduled job is not called. ${heartbeats ? 'Each run sends it a signal.' : 'It needs HEALTHCHECKS_PING_KEY, and works on production only.'}`,
    },
    {
      name: 'Health addresses', state: health_checks ? 'Set up' : 'Not set up',
      text: `Let an outside monitor such as HetrixTools see whether the app and its database answer. ${health_checks ? 'Both addresses answer.' : 'They need HEALTH_CHECKS_ENABLED.'}`,
    },
  ]
}

/** What to look at. Everything off, or not set up yet, is how it starts and no problem. */
export function monitoringNotices({ alerts }: MonitoringStatus): IntegrationNotice[] {
  if (alerts.setup === 'unusable') return [{ tone: 'warning', text: `Pushover’s two keys are not both valid, so ${alerts.enabled ? 'no alert is sent' : 'alerts cannot be turned on'}.` }]
  if (alerts.enabled && alerts.setup === 'not_configured') return [{ tone: 'warning', text: 'Alerts are on, but Pushover is not set up, so none is sent.' }]
  if (alerts.enabled && alerts.paused_until) return [{ tone: 'danger', text: 'Pushover refused the last message, so alerts are paused for up to an hour.' }]
  return []
}

export const waitingWords = (count: number) => (count === 0 ? 'None' : `${count} ${count === 1 ? 'message' : 'messages'}`)

/** One line for the Overview. */
export function alertsLine({ alerts }: MonitoringStatus, now: string): string {
  if (!alerts.enabled) return alerts.setup === 'not_configured' ? 'Off · Pushover not set up' : 'Off'
  if (alerts.setup === 'tests_only') return 'On, but only tests are sent from here'
  if (alerts.setup !== 'ready') return 'On, but Pushover is not set up'
  return `On · ${alerts.last_sent_at ? `last sent ${adminAgo(alerts.last_sent_at, now)}` : 'nothing sent yet'}${alerts.waiting ? ` · ${alerts.waiting} waiting` : ''}`
}

export const ATTEMPT_KINDS: Record<AlertAttempt['stage'], string> = { alert: 'Alert', reminder: 'Reminder', recovery: 'Working again', test: 'Test' }

const FAILURES: Record<string, string> = {
  rejected: 'Pushover refused it', quota: 'the month’s messages are used up', unavailable: 'Pushover could not be reached', timeout: 'no answer in time',
  bad_response: 'no usable answer', interrupted: 'the outcome was not recorded',
}

/** How an attempt ended. Only one that failed, or may have, has a label (DESIGN: a label is for something to look at). */
export function attemptOutcome({ status, failure }: AlertAttempt): { text: string; tone: 'danger' | 'warning' | null; why: string | null } {
  const why = failure !== null && Object.hasOwn(FAILURES, failure) ? FAILURES[failure] : null
  if (status === 'failed') return { text: 'Not sent', tone: 'danger', why }
  if (status === 'unknown') return { text: 'May have arrived', tone: 'warning', why }
  return { text: status === 'sent' ? 'Accepted by Pushover' : 'Being sent', tone: null, why: null }
}
