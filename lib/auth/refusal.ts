import { NextResponse } from 'next/server'
import { sessionNotChecked } from '@/lib/supabase/session-renewal'
import { couldNotCheck, isSuspended } from '@/lib/supabase/unchecked'
import { SUSPENDED_HEADER, SUSPENDED_TEXT } from '@/lib/suspended'

/**
 * Stands before every refusal of a request without a user: the 503 to answer when the sign-in service could not say who is asking,
 * the 403 of a suspended member, null when it did say and the refusal stands.
 *
 *   if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
 */
export function signInNotChecked(supabase: object): NextResponse | null {
  return isSuspended(supabase) ? suspendedReply() : couldNotCheck(supabase) ? sessionNotChecked('/api/') : null
}

/** What every request of a suspended member is answered with; the page then goes to SUSPENDED_PATH (lib/page-answers.tsx). */
export const suspendedReply = () => NextResponse.json({ error: SUSPENDED_TEXT, code: 'suspended' },
  { status: 403, headers: { 'Cache-Control': 'private, no-store', [SUSPENDED_HEADER]: '1' } })
