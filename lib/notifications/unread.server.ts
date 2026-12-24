import 'server-only'
import { signedInMember } from '@/lib/auth/signed-in-member'
import { isDemoMode } from '@/lib/supabase/project-guard'

/**
 * How many notifications the signed-in member has not read, counted as GET /api/notifications counts them. The layout reads it with the
 * rest of the shell, so the account button is right from its first moment and an opened page need not ask at once. Null when there is no
 * member, in Demo Mode, or when it could not be read: the page then asks for itself.
 */
export async function readUnreadCount(): Promise<number | null> {
  if (isDemoMode()) return null
  try {
    const session = await signedInMember()
    if (!session) return null
    const { count, error } = await session.supabase.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null).is('dismissed_at', null)
    return error ? null : count ?? 0
  } catch {
    return null
  }
}
