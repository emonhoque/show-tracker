import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/admin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { readJsonObject } from '@/lib/request-input'
import { uuidParam } from '@/lib/api-schemas'
import { newInvitationToken } from '@/lib/invitation-token.server'
import { lastEmailOf, readInvitationEmailState, sendInvitationEmail } from '@/lib/invitation-email.server'
import { DEFAULT_INVITATION_VALIDITY, invitationValiditySchema, type InvitationEmailResult } from '@/lib/invitation-email'

const regenerateSchema = z.object({
  expiresInDays: invitationValiditySchema.optional().default(DEFAULT_INVITATION_VALIDITY),
  sendEmail: z.boolean().optional().default(true),
})

const REFUSED: Record<string, [number, string]> = {
  not_found: [404, 'Invitation not found'],
  used: [409, 'This invitation has already been used'],
  revoked: [409, 'This invitation was revoked'],
  in_progress: [409, 'An email for this invitation is being sent. Try again in a moment.'],
}

/**
 * POST /api/invitations/admin/[id]/link — issue a new signup link for a pending or expired invitation (B-122, D-4),
 * and email it unless turned off. The same invitation keeps its note and V1 identity mappings; the previous link
 * stops working at once. Used and revoked invitations are refused. Audited as an invitation change (MIG-061).
 * Body: { expiresInDays? (1, 3, 7, 14 or 30; default 7), sendEmail? (default true) }
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response

  const parsedId = uuidParam.safeParse((await params).id)
  if (!parsedId.success) return NextResponse.json({ error: 'Invalid invitation id' }, { status: 400 })
  const body = await readJsonObject(request)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  const parsed = regenerateSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ error: 'Choose 1, 3, 7, 14 or 30 days' }, { status: 400 })
  const { expiresInDays, sendEmail } = parsed.data

  const { token, tokenHash } = newInvitationToken()
  const supabase = createSupabaseAdminClient({ auditActorId: admin.userId })
  const { data: result, error } = await supabase.rpc('regenerate_invitation_link', {
    p_invitation: parsedId.data,
    p_token_hash: tokenHash,
    p_days: expiresInDays,
  })
  if (error || !result) {
    return NextResponse.json({ error: 'The new link could not be created' }, { status: 500 })
  }
  const outcome = result as { ok: boolean; reason?: string }
  if (!outcome.ok) {
    const [status, message] = REFUSED[outcome.reason ?? ''] ?? [409, 'This invitation cannot get a new link']
    return NextResponse.json({ error: message, reason: outcome.reason ?? null }, { status })
  }

  const { data: invitation, error: readError } = await supabase
    .from('invitations')
    .select('id, email, created_at, token_issued_at, expires_at, revoked_at, used_at, note')
    .eq('id', parsedId.data)
    .single()
  if (readError || !invitation) {
    // The new link is saved; without the row the email cannot be addressed, so only the link is returned.
    return NextResponse.json({ invitation: null, signupUrl: `/auth/signup?token=${token}`, email: { state: 'skipped', reason: 'unavailable' }, emailAllowance: null })
  }

  let emailResult: InvitationEmailResult = { state: 'not_requested' }
  let emailState = null
  if (sendEmail) {
    ;({ email: emailResult, state: emailState } = await sendInvitationEmail({ adminId: admin.userId, invitation, token, requestOrigin: request.nextUrl.origin }))
  } else {
    emailState = await readInvitationEmailState(admin.userId).catch(() => null)
  }

  const status = invitation.used_at ? 'used' : invitation.revoked_at ? 'revoked' : new Date(invitation.expires_at) <= new Date() ? 'expired' : 'pending'
  return NextResponse.json({
    invitation: { ...invitation, status, last_email: lastEmailOf(emailState, invitation.id) },
    signupUrl: `/auth/signup?token=${token}`,
    email: emailResult,
    emailAllowance: emailState?.allowance ?? null,
  })
}
