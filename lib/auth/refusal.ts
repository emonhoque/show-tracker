import type { NextResponse } from 'next/server'
import { sessionNotChecked } from '@/lib/supabase/session-renewal'
import { couldNotCheck } from '@/lib/supabase/unchecked'

/**
 * Stands before every refusal of a request without a user: the 503 to answer when the sign-in service could not say who is asking,
 * null when it did say and the refusal stands.
 *
 *   if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
 */
export function signInNotChecked(supabase: object): NextResponse | null {
  return couldNotCheck(supabase) ? sessionNotChecked('/api/') : null
}
