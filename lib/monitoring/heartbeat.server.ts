import 'server-only'
import { requestProvider } from '@/lib/integrations/request.server'
import type { JobName } from '@/lib/job-runs'
import { isDemoMode } from '@/lib/supabase/project-guard'

/*
 * One signal after each scheduled run to Healthchecks.io (https://healthchecks.io/docs/http_api/, read 2026-12-29), which tells the owner when it stops hearing them.
 * That is the one failure the application cannot notice itself: a job nobody calls.
 *
 *   HEALTHCHECKS_PING_KEY   the ping key of the owner's project there. Secret: whoever has it could fake a signal.
 *
 * Without it nothing is sent. A check is found by its slug, `show-tracker-<job>`, so a new job needs no new variable, only a check of that name.
 * Checks are not created from here (the service could, with a schedule of its own guess). Only production sends: no other deployment has a scheduler.
 */

const BASE = 'https://hc-ping.com'
const LIMIT_MS = 5000

export const checkSlug = (job: JobName): string => `show-tracker-${job}`

export function readPingKey(env: Record<string, string | undefined> = process.env): string | null {
  const key = env.HEALTHCHECKS_PING_KEY?.trim()
  return key && /^[A-Za-z0-9_-]{16,64}$/.test(key) && env.VERCEL_ENV === 'production' && !isDemoMode() ? key : null
}

/** `ran`: the job came to its end. `failed`: it did not do its work, and nobody else says so. */
export type Heartbeat = (job: JobName, signal: 'ran' | 'failed') => Promise<boolean>

/** Never throws and is not repeated: the next run is the next signal, and the service waits a grace time before it says anything. */
export const createHeartbeat = (key: string, options: { fetch?: typeof fetch } = {}): Heartbeat => async (job, signal) => {
  const result = await requestProvider({
    provider: 'Healthchecks.io', url: `${BASE}/${key}/${checkSlug(job)}${signal === 'failed' ? '/fail' : ''}`, timeoutMs: LIMIT_MS, answer: 'none', parse: () => true, fetch: options.fetch,
    // No body: what a run did stays in the application's own list of runs.
    init: { method: 'POST', cache: 'no-store', redirect: 'error' },
  })
  return result.ok
}
