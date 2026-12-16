import 'server-only'
import { getAuthenticatedUser } from '@/lib/supabase/server'

/**
 * The session check for every handler that then works with the secret-key client (SEC-041 (c)).
 *
 * `getAuthenticatedUser` proves who signed in. It does not prove that the account may still use the app: a frozen
 * account, or a duplicate left after a consolidation that someone later unfroze, can still sign in. The database
 * refuses such an account everything it reaches through the person's own session (`private.is_member()`, MIG-065),
 * but the secret-key client bypasses that. So before it is used on a person's behalf, this reads the person's own
 * profile through their own session. Row-level security answers that read only for an active member, so an inactive
 * account gets no user, exactly as a signed-out visitor does (the handlers already answer 401).
 *
 * The read fails closed: an error is treated as "not a member". Handlers that use only the person's own session
 * keep `getAuthenticatedUser`; the database already enforces membership for them.
 */
export async function getActiveMember(): ReturnType<typeof getAuthenticatedUser> {
  const session = await getAuthenticatedUser()
  if (!session.user) return session
  const { data, error } = await session.supabase.from('profiles').select('id').eq('id', session.user.id).maybeSingle()
  if (error || !data) return { supabase: session.supabase, user: null }
  return session
}
