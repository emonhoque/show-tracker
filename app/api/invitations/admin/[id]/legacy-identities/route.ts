import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/admin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { uuidParam } from '@/lib/api-schemas'
import { readJsonObject } from '@/lib/request-input'

const addMappingSchema = z.object({
  legacyIdentityId: uuidParam,
})

/**
 * GET /api/invitations/admin/[id]/legacy-identities — the legacy display
 * names currently approved for this invitation (P1-APP-19, SCOPE.md P1-13).
 */
export async function GET(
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

  const supabase = createSupabaseAdminClient()
  const { data, error } = await supabase
    .from('invitation_legacy_identities')
    .select('approved_at, legacy_identities(id, legacy_name, user_id, claimed_at)')
    .eq('invitation_id', parsedId.data)
    .order('approved_at', { ascending: true })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  const identities = (data ?? []).map((row) => ({
    ...row.legacy_identities,
    approved_at: row.approved_at,
  }))
  return NextResponse.json({ identities })
}

/**
 * POST /api/invitations/admin/[id]/legacy-identities — approve one legacy
 * identity for this invitation's account (`private.apply_legacy_claims`,
 * MIG-013, MIG-063 and MIG-065). If the invitation was used, or a member holds
 * its address with proof of the invitation, the history is attached now and the
 * answer says `applied: true`; otherwise it is attached when that happens.
 * Rejects an already-claimed identity up front — mapping it would never apply
 * (DEC-007: claims never reassign an owned identity).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response

  const { id: rawId } = await params
  const parsedId = uuidParam.safeParse(rawId)
  if (!parsedId.success) {
    return NextResponse.json({ error: 'Invalid invitation id' }, { status: 400 })
  }
  const invitationId = parsedId.data

  const body = await readJsonObject(request)
  if (!body) return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  const parsed = addMappingSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: 'A valid legacyIdentityId is required' }, { status: 400 })
  }
  const { legacyIdentityId } = parsed.data

  const supabase = createSupabaseAdminClient()

  const { data: invitation, error: invitationError } = await supabase
    .from('invitations')
    .select('id')
    .eq('id', invitationId)
    .maybeSingle()
  if (invitationError || !invitation) {
    return NextResponse.json({ error: 'Invitation not found' }, { status: 404 })
  }

  const { data: identity, error: identityError } = await supabase
    .from('legacy_identities')
    .select('id, legacy_name, user_id')
    .eq('id', legacyIdentityId)
    .maybeSingle()
  if (identityError || !identity) {
    return NextResponse.json({ error: 'Legacy identity not found' }, { status: 404 })
  }
  if (identity.user_id) {
    return NextResponse.json(
      { error: `"${identity.legacy_name}" is already claimed by another account` },
      { status: 409 },
    )
  }

  const { data, error } = await supabase
    .from('invitation_legacy_identities')
    .insert({ invitation_id: invitationId, legacy_identity_id: legacyIdentityId, approved_by: admin.userId })
    .select('approved_at')
    .single()

  if (error) {
    if (error.code === '23505') {
      return NextResponse.json({ error: 'This identity is already mapped to this invitation' }, { status: 409 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  // The approval is saved whatever happens here: a claim that does not run now runs at the member's next sign-in.
  const audited = createSupabaseAdminClient({ auditActorId: admin.userId })
  const { data: claim, error: claimError } = await audited.rpc('admin_apply_invitation_claims', { p_invitation: invitationId })
  if (claimError) console.error('Applying a legacy approval failed:', claimError.code ?? 'unknown')
  const applied = !claimError && claim?.status === 'ok' && claim.identities_newly_claimed > 0

  return NextResponse.json(
    { identity: { ...identity, approved_at: data.approved_at }, applied },
    { status: 201 },
  )
}
