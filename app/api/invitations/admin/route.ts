import { NextRequest, NextResponse } from 'next/server'
import { randomBytes, createHash } from 'crypto'
import { z } from 'zod'
import { requireAdmin } from '@/lib/admin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { readJsonObject } from '@/lib/request-input'

const createInvitationSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  note: z.string().trim().max(200).optional(),
  expiresInDays: z.coerce.number().int().min(1).max(30).optional().default(7),
})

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
 * GET /api/invitations/admin — list every invitation, newest first.
 * The plaintext token was never persisted (MIG-008); only the hash exists,
 * so it is never part of this response.
 */
export async function GET() {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response

  const supabase = createSupabaseAdminClient()
  const { data, error } = await supabase
    .from('invitations')
    .select('id, email, created_at, expires_at, revoked_at, used_at, note')
    .order('created_at', { ascending: false })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const invitations = (data ?? []).map((row) => ({ ...row, status: invitationStatus(row) }))
  return NextResponse.json({ invitations })
}

/**
 * POST /api/invitations/admin — create an invitation (DEC-007, P1-APP-07).
 * Generates a 32-byte token, stores only its SHA-256 hash (MIG-008), and
 * returns the plaintext token once — it cannot be recovered afterward.
 * Body: { email, note?, expiresInDays? } (expiresInDays defaults to 7, capped at 30 — MIG-008's invitations_expiry_window).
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
  const { email, note, expiresInDays } = parsed.data

  const token = randomBytes(32).toString('hex')
  const tokenHash = createHash('sha256').update(token).digest('hex')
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
    .select('id, email, created_at, expires_at, note')
    .single()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json(
        { error: 'An open invitation already exists for this email' },
        { status: 409 },
      )
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json(
    {
      invitation: { ...invitation, status: 'pending' as const },
      token,
      signupUrl: `/auth/signup?token=${token}`,
    },
    { status: 201 },
  )
}
