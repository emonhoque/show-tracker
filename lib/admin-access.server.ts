import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { adminAccessOf, type AdminAccess } from '@/lib/permissions'

/**
 * What the caller may administer, asked of the database on their own session (public.my_admin_access): a suspended or removed account has nothing. Null
 * when it could not be read, which is never "nothing": the caller answers that the check could not be made, or draws no control.
 */
export async function readAdminAccess(supabase: SupabaseClient): Promise<AdminAccess | null> {
  const { data, error } = await supabase.rpc('my_admin_access')
  if (error || !data) return null
  return adminAccessOf(data)
}
