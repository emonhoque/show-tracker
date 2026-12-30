import 'server-only'
import { NextResponse } from 'next/server'
import { FEATURE_OFF, type AvailableFeature } from '@/lib/feature-access'
import { featureStateFor } from '@/lib/feature-access.server'
import { claimedMember, memberCheckFailed } from '@/lib/supabase/server'

const reply = (status: number, error: string, code?: string) => NextResponse.json({ error, ...(code && { code }) }, { status, headers: { 'Cache-Control': 'private, no-store' } })

/** The answer to a request for a feature that is off for its member; null while they have it. Off when in doubt: if it cannot be asked, nothing runs. */
export async function featureRefusal(feature: AvailableFeature): Promise<NextResponse | null> {
  let member
  try { member = await claimedMember() } catch { return reply(503, 'Something went wrong. Try again.') }
  // Without a session there is nobody to ask about: the handler refuses by itself, in its own words.
  // A session that could not be checked is another matter: it may be somebody's, so nothing runs.
  if (!member) return (await memberCheckFailed()) ? reply(503, 'Something went wrong. Try again.') : null
  const state = await featureStateFor(member.supabase, feature)
  return state === null ? reply(503, 'Something went wrong. Try again.') : state === 'off' ? reply(403, FEATURE_OFF, 'feature_off') : null
}

/**
 * A handler of a feature that can be turned off (Access Management, DEC-1080): it does not begin while the feature is off for whoever asks, so nothing of
 * it is read, written or asked of another service. The database refuses the same writes by itself (MIG-167). It is no check of who may do something:
 * every handler still makes its own. tests/administration/feature-switches.test.mjs lists every address and what it belongs to.
 */
export function whileOn<Args extends unknown[]>(feature: AvailableFeature, handler: (...args: Args) => Promise<Response>) {
  return async (...args: Args): Promise<Response> => (await featureRefusal(feature)) ?? handler(...args)
}
