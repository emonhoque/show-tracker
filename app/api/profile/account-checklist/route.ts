import { NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'

// Closing the optional account checklist on Home for good (FT-0018). The member's own preference, saved through
// public.dismiss_my_account_checklist(), which always writes the caller's own row (member_preferences is owner-only under
// RLS). No body: identity comes from the verified session. Closing twice is harmless.

const noStore = { 'Cache-Control': 'private, no-store' }

export async function POST() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore })
  const { data, error } = await supabase.rpc('dismiss_my_account_checklist')
  if (error || typeof data !== 'string') {
    console.error('Error closing the account checklist:', error?.code ?? 'unexpected response')
    return NextResponse.json({ error: 'The checklist could not be closed. Try again.' }, { status: 503, headers: noStore })
  }
  return NextResponse.json({ dismissed: true }, { headers: noStore })
}
