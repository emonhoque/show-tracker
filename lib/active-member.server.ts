import 'server-only'
import { readAsMember, type getAuthenticatedUser } from '@/lib/supabase/server'
import { markUnchecked } from '@/lib/supabase/unchecked'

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
 * The profile is read beside the Auth server's check of the same session and counts only once that check has passed (readAsMember),
 * so the second question costs no second wait.
 *
 * The read fails closed: an error is treated as "not a member", and refused as a check that could not be made (503), not as signed out. Handlers that use only the person's own session
 * keep `getAuthenticatedUser`; the database already enforces membership for them.
 */
export async function getActiveMember(): ReturnType<typeof getAuthenticatedUser> {
  const found = await readAsMember(({ supabase, user }) => Promise.resolve(supabase.from('profiles').select('id').eq('id', user.id).maybeSingle()))
  if (found.user && found.value.error) markUnchecked(found.supabase)
  if (!found.user || found.value.error || !found.value.data) return { supabase: found.supabase, user: null }
  return { supabase: found.supabase, user: found.user }
}
