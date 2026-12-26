import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { signInNotChecked } from '@/lib/auth/refusal'
import { FEATURE_IDS, featureChoices } from '@/lib/features'

// Shows or hides one optional feature for the signed-in member (FT-0384). The choice is display only and private: it is stored in
// public.member_preferences (owner-only by RLS), the function always writes the caller's own row, and nothing else is changed.
// It is read with the account by the application's frame (lib/own-account.ts), so there is no GET.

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
  return NextResponse.json({ features: featureChoices(data) }, { headers: { 'Cache-Control': 'private, no-store' } })
}
