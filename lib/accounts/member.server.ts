import 'server-only'
import type { User } from '@supabase/supabase-js'
import { PAGE_NOT_NAMED, pageNames } from '@/lib/auth/page-member.server'
import { accountErrors } from '@/lib/accounts/words'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { couldNotCheck } from '@/lib/supabase/unchecked'

type Changing = { supabase: Awaited<ReturnType<typeof getAuthenticatedUser>>['supabase']; user: User; session: string }

/** The member who changes their own account, and the session they do it in. The page has to say it was made for them (DR-554). */
export async function memberChangingAccount(): Promise<Changing | { user: null; error: string }> {
  if (isDemoMode()) return { user: null, error: 'Not available in the demo.' }
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return { user: null, error: couldNotCheck(supabase) ? accountErrors.later : accountErrors.signedOut }
  if (!await pageNames(user.id)) return { user: null, error: PAGE_NOT_NAMED }
  const session = (await supabase.auth.getClaims()).data?.claims.session_id
  return typeof session === 'string' ? { supabase, user, session } : { user: null, error: accountErrors.signedOut }
}

/** One answer of the functions only this server may call: its status and what belongs to it. `failed` when there was none. */
export type AccountAnswer = { status: string; [more: string]: unknown }
export const answerOf = ({ data, error }: { data: unknown; error: { code?: string } | null }): AccountAnswer => {
  if (error || !data || typeof (data as AccountAnswer).status !== 'string') {
    console.error('[accounts] the database did not answer:', error?.code ?? 'no status')
    return { status: 'failed' }
  }
  return data as AccountAnswer
}
