import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { uuidParam } from '@/lib/api-schemas'

/**
 * PATCH /api/invitations/admin/[id] — revoke a pending invitation.
 * Revoking only sets revoked_at; the row stays for audit (created_by,
 * used_by, claimed_via_invitation_id references in MIG-013 depend on it).
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response

  const { id: rawId } = await params
  const parsedId = uuidParam.safeParse(rawId)
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Invalid invitation id' }, { status: 400 })
  }
  const id = parsedId.data

  const supabase = createSupabaseAdminClient()

  const { data: existing, error: fetchError } = await supabase
    .from('invitations')
    .select('used_at, revoked_at')
    .eq('id', id)
    .maybeSingle()

  if (fetchError || !existing) {
    return NextResponse.json({ error: 'Invitation not found' }, { status: 404 })
  }
  if (existing.used_at) {
    return NextResponse.json({ error: 'Invitation has already been used' }, { status: 409 })
  }
  if (existing.revoked_at) {
    return NextResponse.json({ error: 'Invitation is already revoked' }, { status: 409 })
  }

  const { data, error } = await supabase
    .from('invitations')
    .update({ revoked_at: new Date().toISOString() })
    .eq('id', id)
    .select('id, email, created_at, expires_at, revoked_at, used_at, note')
    .single()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ invitation: { ...data, status: 'revoked' as const } })
}
