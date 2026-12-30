import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'
import { turnedOff } from '@/lib/feature-access'
import { askMyFeatures } from '@/lib/feature-access.server'
import { FEATURE_IDS, featureChoices } from '@/lib/features'

// Shows or hides one optional feature for the signed-in member (FT-0384). The choice is display only and private: it is stored in
// public.member_preferences (owner-only by RLS), the function always writes the caller's own row, and nothing else is changed.
// It is read with the account by the application's frame (lib/own-account.ts).
// GET is about something else: what is off for this member at the moment (Access Management), asked by an open page that wants to stay in step
// (components/features/FeatureSync.tsx).

const noStore = { 'Cache-Control': 'private, no-store' }

export const GET = memberGet(async ({ supabase }) => {
  const states = await askMyFeatures(supabase)
  return states ? NextResponse.json({ off: turnedOff(states) }, { headers: noStore }) : NextResponse.json({ error: 'Something went wrong. Try again.' }, { status: 503, headers: noStore })
})

const patchSchema = z.strictObject({ feature: z.enum(FEATURE_IDS), visible: z.boolean() })

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid choice.' }, { status: 400 })
  const { data, error } = await supabase.rpc('set_my_feature_visibility', { p_feature: parsed.data.feature, p_visible: parsed.data.visible })
  if (error || !data) {
    console.error('Error saving a feature choice:', error)
    return NextResponse.json({ error: 'Your choice could not be saved. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ features: featureChoices(data) }, { headers: noStore })
}
