import 'server-only'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getActiveMember } from '@/lib/active-member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { signInNotChecked } from '@/lib/auth/refusal'

export type AdminCheckResult =
  | { ok: true; userId: string; supabase: SupabaseClient }
  | { ok: false; response: NextResponse }

/**
 * Verifies the session and that the account is an active member (SEC-041 (c)), then checks `app_admins` (service-role-only, no
 * `authenticated` grant) with the admin client (DEC-017). Shared by every
 * admin-only API route: badges/admin, invitations/admin. The administrator's own session client comes back with the answer,
 * so a caller that works through it (lib/admin-session.server.ts) never verifies the same session a second time.
 */
export async function requireAdmin(): Promise<AdminCheckResult> {
  const { supabase, user } = await getActiveMember()
  if (!user) {
    return { ok: false, response: signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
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
  return { ok: true, userId: user.id, supabase }
}

/** Whether an active member already known to the caller is an administrator: for a route where only a part of the request needs one. */
export async function isAdministrator(userId: string): Promise<boolean> {
  const { data, error } = await createSupabaseAdminClient().from('app_admins').select('user_id').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data !== null
}
