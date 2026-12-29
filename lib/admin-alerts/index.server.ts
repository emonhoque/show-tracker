import 'server-only'
import { createAdminAlerts } from '@/lib/admin-alerts/alerts'
import { ADMIN_ALERTS } from '@/lib/admin-alerts/categories'
import { readPushover } from '@/lib/admin-alerts/config.server'
import { TITLE_PREFIX, type SendOutcome } from '@/lib/admin-alerts/message'
import { createPushoverSender } from '@/lib/admin-alerts/pushover.server'
import { createAlertStore } from '@/lib/admin-alerts/supabase-store.server'
import { readEmailSettings } from '@/lib/email/config.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

/*
 * Operational alerts to the administrator, put together: the list of categories, Pushover, and the record in the database. This is what a feature
 * imports (README.md). Server code only, from work that has already checked who is asking: a scheduled job, or a route after its session check.
 *
 *   await reportAdminAlert({ category: 'scheduled_jobs', subject: 'notifications', facts: {} })
 *   await adminAlertOver({ category: 'scheduled_jobs', subject: 'notifications' })
 *
 * None of them throws or returns anything a member may see. In a request, run them after the answer (lib/after-answer.ts).
 *
 * Retained elevation: a report comes from a job or concerns nobody's own data, and its functions name no member. The client is made only once a category is active
 * and the credentials are there.
 */

const alerts = createAdminAlerts({
  registry: ADMIN_ALERTS,
  channel: () => {
    const { setup, credentials } = readPushover()
    if (setup !== 'ready') return { off: setup }
    return { sender: createPushoverSender(credentials!), store: createAlertStore(createSupabaseAdminClient()), origin: readEmailSettings().productionOrigin }
  },
})

export const reportAdminAlert = alerts.report
export const adminAlertOver = alerts.over
export const sendHeldAdminAlerts = alerts.sendHeld

/**
 * Sends the test an administrator asked for. `delivery` was claimed on their own session, where the database checked them (public.claim_admin_alert_test);
 * the outcome is recorded with the service role. The only message a deployment other than production can send.
 */
export async function sendAdminAlertTest(delivery: number, environment: string): Promise<SendOutcome | null> {
  const { credentials } = readPushover()
  if (!credentials) return null
  const outcome = await createPushoverSender(credentials)({
    title: `${TITLE_PREFIX}Test`, message: `Alerts to this device work. Sent from ${environment === 'production' ? 'Administration' : `the ${environment} deployment`}.`, severity: 'warning', link: null,
  })
  try { await createAlertStore(createSupabaseAdminClient()).finish(delivery, outcome) } catch (error) {
    console.error('Administrator alert: the outcome of a test was not recorded:', error instanceof Error ? error.name : 'unexpected')
  }
  return outcome
}
