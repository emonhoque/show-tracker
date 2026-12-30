import 'server-only'
import { cache } from 'react'
import type { User } from '@supabase/supabase-js'
import { isLeaving, isSuspension } from '@/lib/account-state'
import { accountStatusSchema } from '@/lib/accounts/schemas.server'
import type { AccountStatus } from '@/lib/accounts/status'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { createSupabaseServerClient } from '@/lib/supabase/server'

type Client = Awaited<ReturnType<typeof createSupabaseServerClient>>
export type AccountHolder = { supabase: Client; user: User; session: string; leaving: boolean }

/**
 * Who is signed in, also when their account is scheduled to be deleted: everywhere else such a member counts as nobody (lib/supabase/server.ts). Only
 * for the page of that state and what it offers. Verified by the Auth server, and only for an ordinary sign-in.
 */
export async function accountHolder(): Promise<AccountHolder | { user: null; supabase: Client; suspended: boolean; unavailable: boolean }> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.getUser()
  const nobody = { user: null, supabase, suspended: isSuspension(error), unavailable: Boolean(error) && ((error!.status ?? 0) >= 500 || error!.status === 0 || error!.status === 429 || error!.status === undefined) && error!.name !== 'AuthSessionMissingError' }
  if (error || !data.user || data.user.is_anonymous) return nobody
  const claims = (await supabase.auth.getClaims()).data?.claims
  if (claims?.sub !== data.user.id || !hasPrimaryCredential(claims) || typeof claims.session_id !== 'string') return nobody
  return { supabase, user: data.user, session: claims.session_id, leaving: isLeaving(data.user) }
}

/** The state of the caller's own account, or null when it could not be read. */
export async function readAccountStatus(supabase: Client): Promise<AccountStatus | null> {
  const { data, error } = await supabase.rpc('my_account_status')
  const status = accountStatusSchema.safeParse(data)
  return !error && status.success ? status.data : null
}

export type AccountFunctions = { deletion: boolean; linking: boolean }

/** Which account functions are turned on. Unknown is off; the database asks again before it does anything. */
export const readAccountFunctions = cache(async (supabase: Client): Promise<AccountFunctions> => {
  const { data } = await supabase.rpc('account_functions')
  const found = data as Partial<AccountFunctions> | null
  return { deletion: found?.deletion === true, linking: found?.linking === true }
})
