import 'server-only'
import { createClient } from '@supabase/supabase-js'
import { getSupabasePublicEnv } from '@/lib/supabase/env'
import { assertV2SupabaseEnv, isDemoMode } from '@/lib/supabase/project-guard'

/*
 * What an outside availability monitor (HetrixTools) may ask: does the application answer, and does its database. Anybody can ask, so the
 * answer is one of two fixed texts: no version, name, count, time or reason. Off until HEALTH_CHECKS_ENABLED is 1; then, as before, nothing is there.
 *
 * The question to the database is the one the sign-up page asks before anybody is signed in (public.get_registration_mode, the only function a visitor may
 * run; it only reads), with the public key and no session: it goes the whole way through the API into Postgres and can read nothing else.
 *
 * Against somebody who asks without end, and without a limit that could refuse the monitor: Vercel's network keeps a good answer for a minute and gives it out
 * without running anything; what still gets through (another address after the "?") shares one question to the database for each server. A bad answer is never kept
 * by the network, so an outage is seen at once and its end within seconds. All of it is far below the ten minutes between two checks.
 */

export const healthChecksOn = (env: Record<string, string | undefined> = process.env): boolean => env.HEALTH_CHECKS_ENABLED?.trim() === '1' && !isDemoMode()

/** A monitor accepts 200 and can look for the word "ok"; anything else is an outage. */
export function healthAnswer(state: 'ok' | 'unavailable' | 'off'): Response {
  // Kept by Vercel alone (https://vercel.com/docs/caching/cdn-cache), and only 200 and 404: whoever asks always gets it from there, never from a store of their own.
  const headers: Record<string, string> = state === 'unavailable' ? { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
    : { 'Cache-Control': 'public, max-age=0, must-revalidate', 'Vercel-CDN-Cache-Control': 'max-age=60', 'X-Robots-Tag': 'noindex' }
  return state === 'off' ? new Response(null, { status: 404, headers }) : Response.json({ status: state }, { status: state === 'ok' ? 200 : 503, headers })
}

const LIMIT_MS = 5000
const GOOD_FOR_MS = 30_000
const BAD_FOR_MS = 5000

async function askDatabase(): Promise<boolean> {
  // These addresses pass the proxy by (proxy.ts), which checks this for every other one.
  assertV2SupabaseEnv('public')
  const { url, publishableKey } = getSupabasePublicEnv()
  const visitor = createClient(url, publishableKey, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } })
  const { data, error } = await visitor.rpc('get_registration_mode').abortSignal(AbortSignal.timeout(LIMIT_MS))
  return !error && typeof data === 'string'
}

export function createDatabaseCheck(ask: () => Promise<boolean> = askDatabase, now: () => number = Date.now): () => Promise<boolean> {
  let last: { answers: boolean; until: number } | null = null
  let asking: Promise<boolean> | null = null
  return () => {
    if (last && now() < last.until) return Promise.resolve(last.answers)
    asking ??= ask().catch(() => false).then((answers) => {
      if (!answers) console.error('Health check: the database did not answer')
      last = { answers, until: now() + (answers ? GOOD_FOR_MS : BAD_FOR_MS) }
      asking = null
      return answers
    })
    return asking
  }
}

export const databaseAnswers = createDatabaseCheck()
