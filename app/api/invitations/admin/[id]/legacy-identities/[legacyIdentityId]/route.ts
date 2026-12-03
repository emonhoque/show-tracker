import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { uuidParam } from '@/lib/api-schemas'

/**
 * DELETE /api/invitations/admin/[id]/legacy-identities/[legacyIdentityId] —
 * withdraw an approval. If the identity was already claimed through this
 * invitation, the claim itself is not undone (MIG-013's `apply_legacy_claims`
 * never reassigns or removes an existing claim) — this only prevents the
 * mapping from being (re)applied going forward.
 */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; legacyIdentityId: string }> },
) {
  const admin = await requireAdmin()
  if (!admin.ok) return admin.response

  const { id: rawId, legacyIdentityId: rawLegacyId } = await params
  const parsedId = uuidParam.safeParse(rawId)
  const parsedLegacyId = uuidParam.safeParse(rawLegacyId)
  if (!parsedId.success || !parsedLegacyId.success) {
    return NextResponse.json({ error: 'Invalid id' }, { status: 400 })
  }

  const supabase = createSupabaseAdminClient()
  const { data, error } = await supabase
    .from('invitation_legacy_identities')
    .delete()
    .eq('invitation_id', parsedId.data)
    .eq('legacy_identity_id', parsedLegacyId.data)
    .select('invitation_id')
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!data) {
    return NextResponse.json({ error: 'Mapping not found' }, { status: 404 })
  }

  return NextResponse.json({ ok: true })
}
