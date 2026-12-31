import { adminReply, adminSession } from '@/lib/admin-session.server'
import { readPushover } from '@/lib/admin-alerts/config.server'
import { sendAdminAlertTest } from '@/lib/admin-alerts/index.server'
import { demoRestriction } from '@/lib/demo/restrictions'

// One test message to the owner's own Pushover recipient, for a full administrator. It takes no text, recipient or address, so nothing else can be sent
// with it; the database checks the administrator again and allows one a minute for all together. It works while alerts are off, so that they can be tried first.
export const dynamic = 'force-dynamic'
export const maxDuration = 30

const FAILURES = {
  rejected: 'Pushover refused the message. Check the two keys.',
  quota: 'Pushover refused the message: the monthly number of messages is used up.',
  unavailable: 'Pushover cannot be reached right now. Try again later.',
  timeout: 'Pushover did not answer in time. The message may still arrive.',
  bad_response: 'Pushover gave no usable answer. The message may still arrive.',
} as const

export async function POST() {
  try {
    const restricted = demoRestriction('monitoring')
    if (restricted) return restricted
    const session = await adminSession()
    if (!session.ok) return session.response
    if (!readPushover().credentials) return adminReply({ error: 'Pushover is not set up yet: its two keys are missing or not valid.' }, 409)
    const { data, error } = await session.supabase.rpc('claim_admin_alert_test')
    if (error) {
      if (error.code === '42501') return adminReply({ error: 'Only administrators can manage alerts.' }, 403)
      throw error
    }
    const claim = data as { status: 'send'; delivery: number } | { status: 'held'; retry_after: number }
    if (claim.status !== 'send') return adminReply({ error: `A test was just sent. Try again in ${claim.retry_after} seconds.`, retry_after: claim.retry_after }, 429)
    const outcome = await sendAdminAlertTest(claim.delivery, process.env.VERCEL_ENV || 'local')
    if (outcome?.status === 'sent') return adminReply({ status: 'sent' })
    return adminReply({ status: outcome?.status ?? 'failed', error: FAILURES[outcome?.failure ?? 'unavailable'] }, 502)
  } catch (error) {
    console.error('Error in POST /api/admin/monitoring/test:', (error as { code?: string })?.code ?? 'unexpected')
    return adminReply({ error: 'Something went wrong. Try again.' }, 500)
  }
}
