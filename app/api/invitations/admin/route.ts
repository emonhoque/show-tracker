import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/admin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { readJsonObject } from '@/lib/request-input'
import { newInvitationToken } from '@/lib/invitation-token.server'
import { lastEmailOf, readInvitationEmailState, sendInvitationEmail } from '@/lib/invitation-email.server'
import { DEFAULT_INVITATION_VALIDITY, invitationValiditySchema, type InvitationEmailResult } from '@/lib/invitation-email'

const createInvitationSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  note: z.string().trim().max(200).optional(),
  expiresInDays: invitationValiditySchema.optional().default(DEFAULT_INVITATION_VALIDITY),
  // B-122 (D-2): emailing is the default and can be turned off; the invitation never depends on it.
  sendEmail: z.boolean().optional().default(true),
})

const INVITATION_COLUMNS = 'id, email, created_at, token_issued_at, expires_at, revoked_at, used_at, note'

function invitationStatus(row: {
  used_at: string | null
  revoked_at: string | null
  expires_at: string
}): 'used' | 'revoked' | 'expired' | 'pending' {
  if (row.used_at) return 'used'
  if (row.revoked_at) return 'revoked'
  if (new Date(row.expires_at) <= new Date()) return 'expired'
  return 'pending'
}

/**
 * GET /api/invitations/admin — list every invitation, newest first, with its latest email attempt and the
 * remaining daily email allowance (B-122). The plaintext token was never persisted (MIG-008); only the hash
 * exists, so it is never part of this response.
 */
export async function GET() {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response

  const supabase = createSupabaseAdminClient()
  const { data, error } = await supabase
    .from('invitations')
    .select(INVITATION_COLUMNS)
    .order('created_at', { ascending: false })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // The email state is supplementary: the list still loads if it cannot be read.
  const emailState = await readInvitationEmailState(admin.userId).catch(() => null)
  const invitations = (data ?? []).map((row) => ({ ...row, status: invitationStatus(row), last_email: lastEmailOf(emailState, row.id) }))
  return NextResponse.json({ invitations, emailAllowance: emailState?.allowance ?? null })
}

/**
 * POST /api/invitations/admin — create an invitation (DEC-007, P1-APP-07) and, unless turned off, email it (B-122).
 * Generates a 32-byte token, stores only its SHA-256 hash (MIG-008), and returns the signup link once — it cannot
 * be recovered afterward. The private note is stored only; it is never part of the email (D-3).
 * Body: { email, note?, expiresInDays? (1, 3, 7, 14 or 30; default 7), sendEmail? (default true) }
 * A 409 names the open invitation that already exists for the address, so a new link can be issued on it instead.
 */
export async function POST(request: NextRequest) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response

  const body = await readJsonObject(request)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  const parsed = createInvitationSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'A valid email is required' }, { status: 400 })
  }
  const { email, note, expiresInDays, sendEmail } = parsed.data

  const { token, tokenHash } = newInvitationToken()
  const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString()

  const supabase = createSupabaseAdminClient()
  const { data: invitation, error } = await supabase
    .from('invitations')
    .insert({
      email,
      token_hash: tokenHash,
      created_by: admin.userId,
      expires_at: expiresAt,
      note: note || null,
    })
    .select(INVITATION_COLUMNS)
    .single()

  if (error) {
    if (error.code === '23505') {
      const { data: existing } = await supabase
        .from('invitations')
        .select('id, expires_at')
        .eq('email', email)
        .is('used_at', null)
        .is('revoked_at', null)
        .maybeSingle()
      return NextResponse.json(
        {
          error: 'An open invitation already exists for this email',
          existingInvitation: existing ? { id: existing.id, status: invitationStatus({ used_at: null, revoked_at: null, expires_at: existing.expires_at }) } : null,
        },
        { status: 409 },
      )
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  let emailResult: InvitationEmailResult = { state: 'not_requested' }
  let emailState = null
  if (sendEmail) {
    ;({ email: emailResult, state: emailState } = await sendInvitationEmail({ adminId: admin.userId, invitation, token, requestOrigin: request.nextUrl.origin }))
  } else {
    emailState = await readInvitationEmailState(admin.userId).catch(() => null)
  }

  return NextResponse.json(
    {
      invitation: { ...invitation, status: 'pending' as const, last_email: lastEmailOf(emailState, invitation.id) },
      signupUrl: `/auth/signup?token=${token}`,
      email: emailResult,
      emailAllowance: emailState?.allowance ?? null,
    },
    { status: 201 },
  )
}
