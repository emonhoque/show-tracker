import 'server-only'

// Sending one invitation email (B-122, DEC-466). Called by the administrator invitation routes after the invitation (or its
// new link) is saved, so the invitation and its link never depend on the email: a refused, failed or unclear email leaves
// the invitation as it is, and the link can still be copied.
//
// Order: environment gate (key, test recipients), registration mode, then the database claim (daily limit, cooldown, one
// attempt in flight, current link), then the provider, then its answer is recorded. The plaintext link exists only in this
// request and in the email; it is never logged or stored.

import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { getRegistrationMode } from '@/lib/auth/registration.server'
import { buildInvitationEmail } from '@/lib/email/invitation'
import { emailBlockedReason, emailLinkOrigin, readEmailSettings, INVITATION_EMAIL_COOLDOWN_SECONDS } from '@/lib/email/config.server'
import { sendWithResend, type SendOptions } from '@/lib/email/resend.server'
import type { EmailAllowance, InvitationEmailResult, InvitationEmailSkip, InvitationLastEmail } from '@/lib/invitation-email'

export interface InvitationForEmail { id: string; email: string; expires_at: string; token_issued_at: string }

const NOT_SENDABLE = new Set(['not_found', 'used', 'revoked', 'expired', 'superseded'])

export async function sendInvitationEmail(params: {
  adminId: string
  invitation: InvitationForEmail
  token: string
  requestOrigin: string
  sendOptions?: SendOptions
}): Promise<{ email: InvitationEmailResult; state: InvitationEmailState | null }> {
  const { adminId, invitation, token, requestOrigin } = params
  const settings = readEmailSettings()
  const skip = (reason: InvitationEmailSkip, extra: { retryAfter?: number } = {}) => ({ state: 'skipped' as const, reason, ...extra })

  const blocked = emailBlockedReason(settings, invitation.email)
  if (blocked) return { email: skip(blocked), state: await readState(adminId) }
  if (await getRegistrationMode() === 'closed') return { email: skip('registration_closed'), state: await readState(adminId) }

  const supabase = createSupabaseAdminClient({ auditActorId: adminId })
  const { data: claim, error: claimError } = await supabase.rpc('claim_invitation_email', {
    p_invitation: invitation.id,
    p_token_issued_at: invitation.token_issued_at,
    p_limit: settings.dailyLimit,
    p_cooldown_seconds: INVITATION_EMAIL_COOLDOWN_SECONDS,
  })
  if (claimError || !claim) {
    console.error('[invitation-email] claim failed', claimError?.code ?? 'no result')
    return { email: skip('unavailable'), state: await readState(adminId) }
  }
  const claimed = claim as { ok: boolean; reason?: string; retry_after?: number; send_id?: number; remaining?: number }
  if (!claimed.ok) {
    const reason = claimed.reason === 'daily_limit' || claimed.reason === 'cooldown' || claimed.reason === 'in_progress' ? claimed.reason
      : NOT_SENDABLE.has(claimed.reason ?? '') ? 'not_sendable' : 'unavailable'
    return {
      email: skip(reason, claimed.reason === 'cooldown' && claimed.retry_after ? { retryAfter: claimed.retry_after } : {}),
      state: await readState(adminId),
    }
  }

  const { data: profile } = await supabase.from('profiles').select('display_name').eq('id', adminId).maybeSingle()
  const origin = emailLinkOrigin(settings, requestOrigin)
  const message = buildInvitationEmail({
    inviterName: (profile as { display_name?: string | null } | null)?.display_name ?? null,
    email: invitation.email,
    expiresAt: new Date(invitation.expires_at),
    signupUrl: `${origin}/auth/signup?token=${encodeURIComponent(token)}`,
    siteOrigin: origin,
  })
  const outcome = await sendWithResend({
    apiKey: settings.apiKey!,
    to: invitation.email,
    subject: message.subject,
    html: message.html,
    text: message.text,
    idempotencyKey: `show-tracker-invitation-send-${claimed.send_id}`,
  }, params.sendOptions)

  const { error: finishError } = await supabase.rpc('finish_invitation_email', {
    p_send_id: claimed.send_id,
    p_status: outcome.status,
    p_failure: outcome.status === 'submitted' ? null : outcome.failure,
    p_message_id: outcome.status === 'submitted' ? outcome.messageId : null,
  })
  if (finishError) console.error('[invitation-email] could not record the result', finishError.code)

  const email: InvitationEmailResult = outcome.status === 'submitted' ? { state: 'accepted' }
    : outcome.status === 'failed' ? { state: 'failed', failure: outcome.failure }
      : { state: 'unknown', failure: outcome.failure }
  return { email, state: await readState(adminId) }
}

/** The daily allowance and each invitation's latest email attempt, for the administrator list. */
export async function readInvitationEmailState(adminId: string): Promise<InvitationEmailState | null> {
  const settings = readEmailSettings()
  const supabase = createSupabaseAdminClient({ auditActorId: adminId })
  const { data, error } = await supabase.rpc('invitation_email_state', { p_limit: settings.dailyLimit })
  if (error || !data) return null
  const state = data as { allowance: { limit: number; used: number; remaining: number; next_slot_at: string | null }; latest: LatestRow[] }
  return {
    allowance: toAllowance(state.allowance, settings),
    latest: new Map(state.latest.map((row) => [row.invitation_id, row])),
  }
}

export interface LatestRow {
  invitation_id: string
  attempt: number
  status: 'sending' | 'submitted' | 'failed' | 'unknown'
  failure: string | null
  requested_at: string
  finished_at: string | null
  current_link: boolean
}

export interface InvitationEmailState { allowance: EmailAllowance; latest: Map<string, LatestRow> }

const readState = (adminId: string) => readInvitationEmailState(adminId).catch(() => null)

/** The list's view of an invitation's latest attempt. */
export function lastEmailOf(state: InvitationEmailState | null, invitationId: string): InvitationLastEmail | null {
  const last = state?.latest.get(invitationId)
  return last ? { attempt: last.attempt, status: last.status, failure: last.failure, requested_at: last.requested_at, current_link: last.current_link } : null
}

function toAllowance(raw: { limit: number; used: number; remaining: number; next_slot_at: string | null }, settings: ReturnType<typeof readEmailSettings>): EmailAllowance {
  return {
    limit: raw.limit,
    remaining: raw.remaining,
    nextSlotAt: raw.next_slot_at,
    configured: Boolean(settings.apiKey),
    testRecipientsOnly: !settings.production,
  }
}
