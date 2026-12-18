import 'server-only'
import { cookies } from 'next/headers'
import { createServerClient } from '@supabase/ssr'
import { isAuthRetryableFetchError, type User } from '@supabase/supabase-js'
import { getSupabasePublicEnv } from './env'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { assertV2SupabaseEnv, isDemoMode } from './project-guard'
import { sessionCookieOptions } from './session-cookie'

/**
 * Per-request Supabase client acting as the signed-in user.
 * All user-facing reads/writes go through this client so RLS applies.
 * Create a new client for every request; never share one across requests.
 */
export async function createSupabaseServerClient() {
  assertV2SupabaseEnv('public')
  const cookieStore = await cookies()
  const { url, publishableKey } = getSupabasePublicEnv()

  return createServerClient(url, publishableKey, {
    // Demo Mode (TD-01b): Supabase is answered in-process from the visitor's private synthetic database.
    ...(isDemoMode() ? { global: { fetch: demoFetch } } : {}),
    cookieOptions: sessionCookieOptions(),
    cookies: {
      getAll() {
        return cookieStore.getAll()
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options))
        } catch {
          // Called from a Server Component, where cookies are read-only.
          // The proxy refreshes the session on the next request.
        }
      },
    },
  })
}

/** Demo Mode only: loads the demo adapter on first use, so no other deployment ever imports it. */
const demoFetch: typeof fetch = async (input, init) => (await import('@/lib/demo/supabase.server')).demoServerFetch(input, init)

/**
 * Returns the user verified by the Supabase Auth server, or null.
 * Use this (never a caller-supplied id) as the source of identity.
 */
export async function getAuthenticatedUser(): Promise<{
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>
  user: User | null
}> {
  const { supabase, user } = await readAuthenticatedUser()
  return { supabase, user }
}

/**
 * As getAuthenticatedUser, and also says whether the Auth server could not answer (an outage or a timeout reaching it), so
 * a caller can tell "no session" from "could not check". `unavailable` never grants anything: the user is null either way.
 * The offline copy (FT-0275) uses it to delete a device's copy only when the session is really gone.
 */
export async function readAuthenticatedUser(): Promise<{
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>
  user: User | null
  unavailable: boolean
}> {
  const supabase = await createSupabaseServerClient()
  const { data, error } = await supabase.auth.getUser()
  if (error) {
    const status = typeof error.status === 'number' ? error.status : 0
    return { supabase, user: null, unavailable: isAuthRetryableFetchError(error) || status >= 500 }
  }
  if (!data.user || data.user.is_anonymous) return { supabase, user: null, unavailable: false }
  // Only an ordinary sign-in counts (AUTH-D02). A session created by an email link, such as a password recovery
  // session, is verified by the Auth server but is not a member session, so no caller ever sees it as one.
  const { data: claims } = await supabase.auth.getClaims()
  if (claims?.claims.sub !== data.user.id || !hasPrimaryCredential(claims.claims)) return { supabase, user: null, unavailable: false }
  return { supabase, user: data.user, unavailable: false }
}
