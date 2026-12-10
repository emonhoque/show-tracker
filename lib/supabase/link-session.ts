import 'server-only'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import { isLinkOnlySession } from '@/lib/auth/session-kind'
import { getSupabasePublicEnv } from './env'
import { assertV2SupabaseEnv } from './project-guard'

/**
 * Sessions created by an email link (AUTH-D02, Phase 9). They never share the ordinary session cookie.
 *
 * - `createLinkOnlyClient()` keeps nothing: it verifies a link and the session lives in memory for that one request.
 * - `createRecoveryClient()` holds the one session a password reset needs, in its own cookie: a different name from the
 *   ordinary `sb-…-auth-token`, scoped to the reset page and the actions it posts to, httpOnly, and short lived. The
 *   proxy, every page and every API route read only the ordinary cookie, so a recovery session reaches none of them.
 *
 * Both use the publishable key and run as the person who holds the link, never as the secret-key client.
 */

/** Cookie name (Supabase storage key) of the recovery session. Chunked cookies append `.0`, `.1`. */
export const RECOVERY_COOKIE = 'st-recovery'
/** The recovery cookie is sent only to the reset page (and the server action it posts to). */
export const RECOVERY_PATH = '/auth/reset-password'
/** The browser forgets an unused recovery session after this long. Link validity itself is the Auth server's. */
export const RECOVERY_MAX_AGE_SECONDS = 30 * 60

/** A client that stores nothing, for verifying a link whose session must be discarded. */
export function createLinkOnlyClient(): SupabaseClient {
  assertV2SupabaseEnv('public')
  const { url, publishableKey } = getSupabasePublicEnv()
  return createClient(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
}

/** A client whose session is the recovery cookie, and only that. */
export async function createRecoveryClient(): Promise<SupabaseClient> {
  assertV2SupabaseEnv('public')
  const cookieStore = await cookies()
  const { url, publishableKey } = getSupabasePublicEnv()
  return createServerClient(url, publishableKey, {
    cookieOptions: {
      name: RECOVERY_COOKIE,
      path: RECOVERY_PATH,
      maxAge: RECOVERY_MAX_AGE_SECONDS,
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    },
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          // @supabase/ssr overrides cookieOptions.maxAge with its own 400 days for every session cookie, so the short life of
          // the recovery cookie is applied here. A removal (maxAge 0) is left as it is.
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, {
            ...options,
            ...(typeof options.maxAge === 'number' && options.maxAge <= 0 ? {} : { maxAge: RECOVERY_MAX_AGE_SECONDS }),
          }))
        } catch {
          // Read-only context (a Server Component): the cookie is written by the route or action that needs it.
        }
      },
    },
  })
}

/**
 * The person holding a live recovery session, or null. Fails closed: the user is confirmed with the Auth server, and the
 * session must be link only. A password or OAuth session placed in this cookie is refused, so the reset form can never be
 * used to change a password from an ordinary signed-in session.
 */
export async function getRecoverySession(): Promise<{ supabase: SupabaseClient; user: User | null }> {
  const supabase = await createRecoveryClient()
  const { data: userData, error: userError } = await supabase.auth.getUser()
  if (userError || !userData.user || userData.user.is_anonymous) return { supabase, user: null }
  const { data: claimsData } = await supabase.auth.getClaims()
  if (!isLinkOnlySession(claimsData?.claims)) return { supabase, user: null }
  return { supabase, user: userData.user }
}
