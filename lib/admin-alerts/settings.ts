import { ADMIN_ALERTS, type AdminAlertCategory } from '@/lib/admin-alerts/categories'
import type { AlertRegistry, AlertSeverity } from '@/lib/admin-alerts/define'
import type { PushoverSetup } from '@/lib/admin-alerts/config.server'

/*
 * What Administration shows about the alerts, from the list of categories and public.admin_alert_status(). Pure and client-safe. Field by field, so nothing else that a
 * query returns can reach the answer. It says whether credentials are set, never which.
 */

/** The channel's own switch, beside the categories in the same table. No category may have this name. */
export const CHANNEL_SWITCH = 'pushover'

export interface AlertAttempt { subject: string; stage: 'alert' | 'reminder' | 'recovery' | 'test'; status: 'sending' | 'sent' | 'failed' | 'unknown'; failure: string | null; requested_at: string; finished_at: string | null }
export interface AdminAlertSettings {
  /** tests_only: the credentials are there, but this deployment is not production. */
  setup: Exclude<PushoverSetup, 'demo'>
  enabled: boolean
  /** One switch for each category something reports to; a new one appears by itself. */
  categories: Array<{ id: string; label: string; description: string; severity: AlertSeverity; tells_recovery: boolean; enabled: boolean }>
  last_sent_at: string | null
  last_day: { sent: number; failed: number; unknown: number }
  /** Messages held back by a pause, a limit or an outage. */
  waiting: number
  /** After Pushover refused a message (wrong key, used-up quota), nothing is tried until then. */
  paused_until: string | null
  attempts: AlertAttempt[]
}

const text = (value: unknown) => (typeof value === 'string' ? value : null)
const count = (value: unknown) => (typeof value === 'number' ? value : 0)
const record = (value: unknown) => (value && typeof value === 'object' ? value as Record<string, unknown> : {})

export const isAlertCategory = (value: string, registry: AlertRegistry = ADMIN_ALERTS): value is AdminAlertCategory => Object.hasOwn(registry, value) && registry[value].status === 'active'

const STAGES = ['alert', 'reminder', 'recovery', 'test'], STATUSES = ['sending', 'sent', 'failed', 'unknown']
function attempt(row: unknown, registry: AlertRegistry): AlertAttempt[] {
  const { category, subject, stage, status, failure, requested_at, finished_at } = record(row)
  if (!STAGES.includes(stage as string) || !STATUSES.includes(status as string) || typeof requested_at !== 'string') return []
  const definition = typeof category === 'string' && Object.hasOwn(registry, category) ? registry[category] : null
  const about = stage === 'test' ? 'Test' : definition && typeof subject === 'string' && Object.hasOwn(definition.subjects, subject) ? `${definition.label}: ${definition.subjects[subject]}` : 'An earlier category'
  return [{ subject: about, stage: stage as AlertAttempt['stage'], status: status as AlertAttempt['status'], failure: text(failure), requested_at, finished_at: text(finished_at) }]
}

export function alertSettings(setup: AdminAlertSettings['setup'], status: unknown, registry: AlertRegistry = ADMIN_ALERTS): AdminAlertSettings {
  const { switches, last_sent_at, last_day, waiting, paused_until, deliveries } = record(status)
  const chosen = record(switches), day = record(last_day)
  return {
    setup,
    enabled: chosen[CHANNEL_SWITCH] === true,
    categories: Object.entries(registry).filter(([, { status: state }]) => state === 'active').map(([id, { label, description, severity, rule, onByDefault }]) => ({
      id, label, description, severity, tells_recovery: rule.kind === 'failure' && rule.tellRecovery,
      enabled: typeof chosen[id] === 'boolean' ? chosen[id] : onByDefault !== false,
    })),
    last_sent_at: text(last_sent_at),
    last_day: { sent: count(day.sent), failed: count(day.failed), unknown: count(day.unknown) },
    waiting: count(waiting),
    paused_until: text(paused_until),
    attempts: Array.isArray(deliveries) ? deliveries.flatMap((row) => attempt(row, registry)) : [],
  }
}
