import 'server-only'
import type { NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'
import type { ConnectionResult } from '@/lib/accounts/methods'
import { answerOf } from '@/lib/accounts/member.server'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { limitedFetch } from '@/lib/supabase/database-limit'
import { getSupabasePublicEnv } from '@/lib/supabase/env'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { sessionCookieOptions } from '@/lib/supabase/session-cookie'

/** Says that the way back from Google or Discord is for a connection, not for a sign-in. It grants nothing: the database holds the permit. */
export const CONNECTING_COOKIE = 'st-connecting'
export const connectingOptions = { path: '/auth/callback', httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' } as const

/**
 * The member is back from Google or Discord. Auth has checked the account there and the database holds it (MIG-175). Exchanging the code of the address
 * proves that this is the browser that left: only it has the other half. The exchange also makes a session, which is ended at once: the member keeps the one
 * they had, to which the permit belongs. Nothing here connects anything; the next page asks.
 */
export async function connectionReturned(request: NextRequest): Promise<ConnectionResult> {
  const params = request.nextUrl.searchParams
  const code = params.get('code')
  if (!code || params.has('error')) {
    if (params.get('error_code') === 'identity_already_exists') return 'taken'
    return params.get('error') === 'access_denied' ? 'cancelled' : 'failed'
  }
  const { supabase, user } = await getAuthenticatedUser()
  const session = user && (await supabase.auth.getClaims()).data?.claims.session_id
  if (!user || typeof session !== 'string') return 'failed'

  // Any code of this member would do for the exchange, also one from an email link. Only the one of this connection counts, or somebody else's return could be
  // confirmed with it.
  const service = createSupabaseAdminClient({ auditActorId: user.id })
  const fits = answerOf(await service.rpc('connection_code_fits', { p_user: user.id, p_session: session, p_code: code }))
  if (fits.status !== 'yes') return fits.status === 'expired' ? 'expired' : 'failed'

  const { url, publishableKey } = getSupabasePublicEnv()
  // Reads the browser's half from its cookies and writes none back.
  const aside = createServerClient(url, publishableKey, { global: { fetch: limitedFetch }, cookieOptions: sessionCookieOptions(), cookies: { getAll: () => request.cookies.getAll(), setAll: () => {} } })
  const { data, error } = await aside.auth.exchangeCodeForSession(code)
  if (error || !data.session) return 'failed'
  await aside.auth.signOut({ scope: 'local' }).catch(() => undefined)
  if (data.user.id !== user.id) return 'failed'
  const answer = answerOf(await service.rpc('connection_returned', { p_user: user.id, p_session: session, p_permit: fits.permit }))
  return answer.status === 'held' ? 'ready' : answer.status === 'expired' ? 'expired' : 'failed'
}
