import 'server-only'
import { randomUUID } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createSupabaseAdminClient } from '@/lib/supabase/admin'
import { isProductionDeployment } from '@/lib/supabase/project-guard'

/*
 * How much a member adds (FT-0297, MIG-163, provisional). The database counts shows, venues, groups and artists by itself. Pictures go to another
 * store, so the upload route asks for a place here first, and the scheduled job checks once an hour that all of the counting works.
 */

/** How long one question may take. The database answers it in a few milliseconds; a member waits for two of these at most. */
const ANSWER_LIMIT_MS = 3_000

/**
 * Set to 1 in production just before the limits are turned on, never earlier. It only decides what happens to an upload when the database gives no
 * answer at all: while the limits observe it goes on, once they refuse it does not. It turns no limit on; the database wants it before it lets anybody.
 */
export const refusesUncountedUploads = (): boolean => process.env.USAGE_LIMITS_ENFORCED?.trim() === '1'

export type UploadPlace = { go: true } | { go: false; wait: number } | { go: false; uncounted: true }

/**
 * Asks for a place for one picture on the member's own session. A question without an answer is asked once more with the same number, and the
 * database counts a number once, so an answer that was lost on the way never counts twice.
 */
export async function placeForUpload(supabase: SupabaseClient): Promise<UploadPlace> {
  const operation = randomUUID()
  let code: string | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await supabase.rpc('begin_upload', { p_operation: operation }).abortSignal(AbortSignal.timeout(ANSWER_LIMIT_MS))
    if (!error && typeof data === 'number') return data > 0 ? { go: false, wait: data } : { go: true }
    code = error?.code || 'no_answer'
    // The limits are on and the database itself has already tried twice.
    if (code === 'PT503') return { go: false, uncounted: true }
    // Not an active member any more: an answer, and nothing that is wrong with the counting.
    if (code === '42501') return refusesUncountedUploads() ? { go: false, uncounted: true } : { go: true }
  }
  console.error('Upload not counted', { code })
  if (refusesUncountedUploads()) return { go: false, uncounted: true }
  // Without this the day would look verified although an upload went uncounted. Best effort: the same database may still be out of reach.
  try {
    const { error } = await createSupabaseAdminClient().rpc('note_uncounted_upload').abortSignal(AbortSignal.timeout(ANSWER_LIMIT_MS))
    if (error) console.error('Uncounted upload not noted', { code: error.code || 'no_answer' })
  } catch (error) {
    console.error('Uncounted upload not noted', { code: error instanceof Error ? error.name : 'unexpected' })
  }
  return { go: true }
}

/** One check of the counting, for the scheduled job. A problem throws, so that the run is recorded as failed; its names are in private.usage_health. */
export async function checkUsageCounting(db: SupabaseClient): Promise<Record<string, number>> {
  const { data, error } = await db.rpc('check_usage_counting', { p_production: isProductionDeployment(), p_refuses: refusesUncountedUploads() })
  if (error) throw new Error('counting check unavailable')
  const found = data as { busy?: boolean; healthy?: boolean; verified_days?: number }
  if (found?.busy) return { busy: 1 }
  if (found?.healthy !== true) throw new Error('counting check found a problem')
  return { healthy: 1, verified_days: found.verified_days ?? 0 }
}
