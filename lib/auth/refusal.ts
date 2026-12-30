import { NextResponse } from 'next/server'
import { sessionNotChecked } from '@/lib/supabase/session-renewal'
import { couldNotCheck, heldState } from '@/lib/supabase/unchecked'
import { HELD_HEADER, HELD_TEXTS, type HeldState } from '@/lib/account-state'

/**
 * Stands before every refusal of a request without a user: the 503 to answer when the sign-in service could not say who is asking,
 * the 403 of a member whose account is suspended or leaving, null when it did say and the refusal stands.
 *
 *   if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
 */
export function signInNotChecked(supabase: object): NextResponse | null {
  const held = heldState(supabase)
  return held ? heldReply(held) : couldNotCheck(supabase) ? sessionNotChecked('/api/') : null
}

/** What every request of such a member is answered with; the page then goes to the page of that state (lib/page-answers.tsx). */
export const heldReply = (state: HeldState) => NextResponse.json({ error: HELD_TEXTS[state], code: state },
  { status: 403, headers: { 'Cache-Control': 'private, no-store', [HELD_HEADER]: state } })
