import 'server-only'
import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getActiveMember } from '@/lib/active-member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { signInNotChecked } from '@/lib/auth/refusal'
import { readAdminAccess } from '@/lib/admin-access.server'
import { mayWith, type AdminAccess, type NeededPermission } from '@/lib/permissions'

export type AdminCheckResult =
  | { ok: true; userId: string; supabase: SupabaseClient; access: AdminAccess }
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
  return { ok: true, userId: user.id, supabase, access: { administrator: true, permissions: [] } }
}

/**
 * The gate of what a member with a permission may do too (V2.3.6, FT-0408): an active member who is a full administrator or holds `permission`
 * (one of them, when several are named); without one named, anybody who may administer anything. Asked of the database on the person's own session at every request, so a permission taken away ends
 * with the next one. The work then runs on that session as well, where every function and table rule asks again: a route behind this gate never creates
 * the secret-key client (tests/administration/delegated-routes.test.mjs).
 */
export async function requirePermission(permission: NeededPermission | null): Promise<AdminCheckResult> {
  const { supabase, user } = await getActiveMember()
  if (!user) return { ok: false, response: signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  const access = await readAdminAccess(supabase)
  if (!access) return { ok: false, response: NextResponse.json({ error: 'Your permissions could not be checked. Try again.' }, { status: 503 }) }
  if (permission ? !mayWith(access, permission) : !access.administrator && !access.permissions.length) return { ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) }
  return { ok: true, userId: user.id, supabase, access }
}

/** Whether an active member already known to the caller is an administrator: for a route where only a part of the request needs one. */
export async function isAdministrator(userId: string): Promise<boolean> {
  const { data, error } = await createSupabaseAdminClient().from('app_admins').select('user_id').eq('user_id', userId).maybeSingle()
  if (error) throw error
  return data !== null
}
