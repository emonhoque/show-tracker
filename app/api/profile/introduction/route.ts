import { NextResponse } from 'next/server'
import type { IntroductionClaim } from '@/lib/introduction'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { isProfileSetupComplete } from '@/lib/username-gate'
import { signInNotChecked } from '@/lib/auth/refusal'

// The one-time welcome introduction (MAINT-16, DEC-278). POST claims the signed-in member's introduction for
// presentation: the database answers true to exactly one claim per account, ever (public.claim_introduction, MIG-044),
// so only the session that receives "claimed" shows it. Identity comes from the verified session; there is no input.
// Required onboarding comes first: before profile setup and a username exist, nothing is written ("not-ready").
// Errors carry no detail; the application treats every one as "show nothing".

const noStore = { 'Cache-Control': 'private, no-store' }
const answer = (status: IntroductionClaim) => NextResponse.json({ status }, { headers: noStore })
const unavailable = () => NextResponse.json({ error: 'Introduction unavailable' }, { status: 503, headers: noStore })

export async function POST() {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: noStore })
  if (!isProfileSetupComplete(user.user_metadata)) return answer('not-ready')

  const { data: profile, error: profileError } = await supabase.from('profiles').select('username').eq('id', user.id).maybeSingle()
  if (profileError) return unavailable()
  if (!profile?.username) return answer('not-ready')

  const { data, error } = await supabase.rpc('claim_introduction')
  if (error || typeof data !== 'boolean') {
    console.error('Introduction claim failed:', error?.code ?? 'unexpected response')
    return unavailable()
  }
  return answer(data ? 'claimed' : 'consumed')
}
