import 'server-only'
import { NextResponse } from 'next/server'
import { getActiveMember } from '@/lib/active-member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'

export type AdminCheckResult =
  | { ok: true; userId: string }
  | { ok: false; response: NextResponse }

/**
 * Verifies the session and that the account is an active member (SEC-041 (c)), then checks `app_admins` (service-role-only, no
 * `authenticated` grant) with the admin client (DEC-017). Shared by every
 * admin-only API route: badges/admin, invitations/admin.
 */
export async function requireAdmin(): Promise<AdminCheckResult> {
  const { user } = await getActiveMember()
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  }
  const admin = createSupabaseAdminClient()
  const { data: adminRow } = await admin
    .from('app_admins')
    .select('user_id')
    .eq('user_id', user.id)
    .maybeSingle()
  if (!adminRow) {
    return { ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  }
  return { ok: true, userId: user.id }
}
