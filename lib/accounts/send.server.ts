import 'server-only'
import { headers } from 'next/headers'
import { buildAccountEmail, type AccountEmail } from '@/lib/email/accounts'
import { emailBlockedReason, emailLinkOrigin, readEmailSettings } from '@/lib/email/config.server'
import { sendWithResend } from '@/lib/email/resend.server'
import { newKey } from '@/lib/accounts/codes.server'

/** Where links in an email lead when a page asked for it. The scheduled job has no page: production's own address. */
const pageOrigin = async (): Promise<string> => {
  try { const origin = (await headers()).get('origin'); return origin && URL.canParse(origin) ? new URL(origin).origin : '' } catch { return '' }
}

/**
 * Sends one email about an account. True when the provider took it (or may have). Nothing about it is logged. What it reports has already happened, so
 * nobody waits for a retry of theirs; only a code that did not go out matters to the caller. Outside production it reaches only listed test addresses.
 */
export async function sendAccountEmail(to: { email: string; name: string | null }, email: AccountEmail): Promise<boolean> {
  const settings = readEmailSettings(), blocked = emailBlockedReason(settings, to.email)
  if (blocked) { console.warn(`[account-email] ${email.kind} was not sent: ${blocked}`); return false }
  try {
    const message = buildAccountEmail(email, { name: to.name, siteOrigin: emailLinkOrigin(settings, await pageOrigin()) })
    const outcome = await sendWithResend({ apiKey: settings.apiKey!, to: to.email, ...message, idempotencyKey: `show-tracker-account-${email.kind}-${newKey()}` })
    if (outcome.status === 'failed') console.warn(`[account-email] ${email.kind} was refused: ${outcome.failure}`)
    return outcome.status !== 'failed'
  } catch {
    console.warn(`[account-email] ${email.kind} could not be sent`)
    return false
  }
}
