import 'server-only'
import { getActiveMember } from '@/lib/active-member.server'
import { accountHolder } from '@/lib/accounts/holder.server'
import { newKey, sha256 } from '@/lib/accounts/codes.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { heldState } from '@/lib/supabase/unchecked'

/**
 * Who may download their own data: an active member, or one whose account is scheduled to be deleted. The database refuses the second everything, so this
 * server asks for a key that opens their own reads for two minutes and sends it with each of them. The browser never sees it: with the
 * member's own token alone nothing opens.
 */
export async function exportingMember(): ReturnType<typeof getActiveMember> {
  const active = await getActiveMember()
  if (active.user || heldState(active.supabase) !== 'leaving') return active
  const holder = await accountHolder()
  if (!holder.user || !holder.leaving) return active
  const key = newKey()
  const { data } = await createSupabaseAdminClient({ auditActorId: holder.user.id }).rpc('open_account_export', { p_user: holder.user.id, p_key_sha256: sha256(key) })
  return data === true ? { supabase: await createSupabaseServerClient({ 'x-show-tracker-export': key }), user: holder.user } : active
}
