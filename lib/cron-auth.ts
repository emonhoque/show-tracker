import { timingSafeEqual } from 'node:crypto'
import { isDemoMode } from '@/lib/supabase/project-guard'

/**
 * The credential for server-side jobs: exactly `Authorization: Bearer <CRON_SECRET>`.
 * Fails closed when no secret is configured, because the routes using this have no session requirement.
 */
export function isAuthorizedCronRequest(request: Request): boolean {
  // The public demo (TD-01b) runs no scheduled or operator job, whatever credential is presented.
  if (isDemoMode()) return false
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret) {
    console.error('CRON_SECRET is not configured; rejecting cron request')
    return false
  }
  const provided = Buffer.from(request.headers.get('authorization') ?? '')
  const expected = Buffer.from(`Bearer ${cronSecret}`)
  return provided.length === expected.length && timingSafeEqual(provided, expected)
}
