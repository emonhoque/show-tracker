import 'server-only'

// The Resend REST call for the application's own emails (B-122, DEC-466 D-5, D-9). One request, retried once with the same
// idempotency key when the outcome is unclear, so a retry can never send a second email. Nothing about the message (address,
// link, content) or the key is ever logged; only the HTTP status and the provider's error name.
//
// Outcomes are worded for what is known: "submitted" means Resend accepted the message for delivery, not that it arrived.
// Confirmed delivery would need Resend webhooks, which are not part of B-122 (D-2).

import { serviceAnswered } from '@/lib/admin-alerts/services.server'
import { EMAIL_SENDER } from '@/lib/email/layout'

export type SendFailure = 'rejected' | 'provider_auth' | 'rate_limited' | 'provider_quota'
export type SendUnknown = 'timeout' | 'network' | 'provider_error'
export type SendOutcome =
  | { status: 'submitted'; messageId: string | null }
  | { status: 'failed'; failure: SendFailure }
  | { status: 'unknown'; failure: SendUnknown }

export interface OutgoingEmail {
  apiKey: string
  to: string
  subject: string
  html: string
  text: string
  /** Stable for one attempt (at most 256 characters); Resend keeps it for 24 hours. */
  idempotencyKey: string
}

export interface SendOptions { fetchImpl?: typeof fetch; timeoutMs?: number; retryDelayMs?: number }

const ENDPOINT = 'https://api.resend.com/emails'
const MESSAGE_ID = /^[A-Za-z0-9._:-]{1,100}$/

type Attempt = SendOutcome | { status: 'retry'; failure: SendUnknown | 'rate_limited' }

async function attempt(email: OutgoingEmail, fetchImpl: typeof fetch, timeoutMs: number): Promise<Attempt> {
  let response: Response
  try {
    response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${email.apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': email.idempotencyKey,
      },
      body: JSON.stringify({ from: EMAIL_SENDER, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
      signal: AbortSignal.timeout(timeoutMs),
      cache: 'no-store',
    })
  } catch (error) {
    const name = (error as { name?: string })?.name
    return { status: 'retry', failure: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network' }
  }

  let body: { id?: unknown; name?: unknown } | null = null
  try { body = await response.json() } catch { body = null }
  const errorName = typeof body?.name === 'string' ? body.name : ''

  if (response.ok) {
    const id = typeof body?.id === 'string' && MESSAGE_ID.test(body.id) ? body.id : null
    return { status: 'submitted', messageId: id }
  }
  console.warn(`[email] Resend answered ${response.status}${/^[a-z_]{1,60}$/.test(errorName) ? ` ${errorName}` : ''}`)
  if (response.status === 401 || response.status === 403) return { status: 'failed', failure: 'provider_auth' }
  if (response.status === 429) {
    if (errorName === 'daily_quota_exceeded' || errorName === 'monthly_quota_exceeded') return { status: 'failed', failure: 'provider_quota' }
    return { status: 'retry', failure: 'rate_limited' }
  }
  // 409: the same key is still being processed, or reused with another payload. Either way the first request may send.
  if (response.status === 409) return { status: 'unknown', failure: 'provider_error' }
  if (response.status >= 400 && response.status < 500) return { status: 'failed', failure: 'rejected' }
  return { status: 'retry', failure: 'provider_error' }
}

/** What an outcome says about Resend itself. A refused message (an address it does not take) says nothing. */
const SAYS = { rejected: null, provider_auth: 'credentials', rate_limited: 'rate_limited', provider_quota: 'rate_limited', timeout: 'timeout', network: 'unavailable', provider_error: 'unavailable' } as const

export async function sendWithResend(email: OutgoingEmail, options: SendOptions = {}): Promise<SendOutcome> {
  const outcome = await send(email, options)
  serviceAnswered('invitation_email', outcome.status === 'submitted' ? 'works' : SAYS[outcome.failure])
  return outcome
}

async function send(email: OutgoingEmail, options: SendOptions): Promise<SendOutcome> {
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 8000
  const first = await attempt(email, fetchImpl, timeoutMs)
  if (first.status !== 'retry') return first
  await new Promise((resolve) => setTimeout(resolve, options.retryDelayMs ?? 1000))
  const second = await attempt(email, fetchImpl, timeoutMs)
  if (second.status !== 'retry') return second
  // A rate-limited request was refused before sending; anything else may have been sent.
  return second.failure === 'rate_limited' ? { status: 'failed', failure: 'rate_limited' } : { status: 'unknown', failure: second.failure }
}
