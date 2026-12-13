// Invitation email results and their wording (B-122, DEC-466 D-2, D-9). Shared by the routes and the administrator page.
// The wording separates the three facts D-2 names: the invitation exists, the email service accepted the message, and
// delivery, which the application cannot see and never claims.

import { z } from 'zod'

export type InvitationEmailSkip =
  | 'not_configured' | 'not_allowed_here' | 'registration_closed' | 'daily_limit' | 'cooldown' | 'in_progress' | 'not_sendable' | 'unavailable'

export type InvitationEmailResult =
  | { state: 'not_requested' }
  | { state: 'skipped'; reason: InvitationEmailSkip; retryAfter?: number }
  | { state: 'accepted' }
  | { state: 'failed'; failure: 'rejected' | 'provider_auth' | 'rate_limited' | 'provider_quota' }
  | { state: 'unknown'; failure: 'timeout' | 'network' | 'provider_error' }

export interface EmailAllowance {
  limit: number
  remaining: number
  /** When the oldest counted email leaves the 24-hour window, if the limit is reached. */
  nextSlotAt: string | null
  /** False when this environment has no sending key. */
  configured: boolean
  /** True outside production: only listed test addresses receive email. */
  testRecipientsOnly: boolean
}

/** The latest email attempt for one invitation, as the list shows it. */
export interface InvitationLastEmail {
  attempt: number
  status: 'sending' | 'submitted' | 'failed' | 'unknown'
  failure: string | null
  requested_at: string
  /** False when the invitation got a new link after this email: the emailed link no longer works. */
  current_link: boolean
}

/** The validity periods an administrator can choose (D-8), in days. */
export const INVITATION_VALIDITY_DAYS = [1, 3, 7, 14, 30] as const
export const DEFAULT_INVITATION_VALIDITY = 7
export const invitationValiditySchema = z.coerce.number().int()
  .refine((days) => (INVITATION_VALIDITY_DAYS as readonly number[]).includes(days), 'Choose 1, 3, 7, 14 or 30 days')

export const validityLabel = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`

const FAILURE_TEXT: Record<string, string> = {
  rejected: 'The email service refused this message.',
  provider_auth: "The email service didn't accept this site's sending key.",
  rate_limited: 'The email service was busy.',
  provider_quota: "The email service's sending quota is used up for now.",
}

export interface EmailOutcomeMessage {
  tone: 'success' | 'warning' | 'neutral'
  title: string
  detail: string
}

/** What to tell the administrator after an invitation (or a new link) was saved. The link is always available to copy. */
export function describeEmailResult(result: InvitationEmailResult, email: string): EmailOutcomeMessage {
  switch (result.state) {
    case 'not_requested':
      return { tone: 'neutral', title: 'No email sent', detail: 'Copy the link below and share it yourself.' }
    case 'accepted':
      return { tone: 'success', title: 'Email accepted for delivery', detail: `The email service accepted the invitation for ${email}. Delivery isn't confirmed, so if it doesn't arrive, copy the link below and share it yourself.` }
    case 'failed':
      return { tone: 'warning', title: 'Email not sent', detail: `${FAILURE_TEXT[result.failure] ?? 'The email could not be sent.'} The invitation is saved. Copy the link below and share it yourself.` }
    case 'unknown':
      return { tone: 'warning', title: "Email status unknown", detail: "The email service didn't answer in time, so the email may still arrive. Wait a few minutes before sending it again, or copy the link below." }
    case 'skipped':
      return { tone: 'neutral', title: 'No email sent', detail: `${skipText(result.reason, result.retryAfter)} Copy the link below and share it yourself.` }
  }
}

function skipText(reason: InvitationEmailSkip, retryAfter?: number): string {
  switch (reason) {
    case 'not_configured': return "Email isn't set up for this site."
    case 'not_allowed_here': return 'This test site only emails listed test addresses.'
    case 'registration_closed': return 'Registration is closed, so the invitation could not be used yet.'
    case 'daily_limit': return 'The daily limit for invitation emails is reached.'
    case 'cooldown': return `This invitation was emailed moments ago. You can email it again in ${retryAfter ?? 60} seconds.`
    case 'in_progress': return 'An email for this invitation is already being sent.'
    case 'not_sendable': return 'This invitation can no longer be emailed.'
    case 'unavailable': return 'Email is unavailable right now.'
  }
}

/** The short line under an invitation in the list. Never says "delivered". */
export function lastEmailLabel(last: InvitationLastEmail | null | undefined): string | null {
  if (!last) return null
  const base = last.status === 'submitted' ? 'Email accepted for delivery'
    : last.status === 'failed' ? 'Email not sent'
      : last.status === 'unknown' ? 'Email status unknown'
        : 'Sending email'
  return last.current_link ? base : `${base} (an earlier link)`
}

/** The allowance in words, for the page header. */
export function allowanceLabel(allowance: EmailAllowance | null | undefined): string | null {
  if (!allowance) return null
  if (!allowance.configured) return "Invitation emails aren't set up for this site."
  const count = `${allowance.remaining} of ${allowance.limit} invitation ${allowance.limit === 1 ? 'email' : 'emails'} left in the last 24 hours`
  return allowance.testRecipientsOnly ? `${count}. Test site: only listed test addresses receive email.` : `${count}.`
}
