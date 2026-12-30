import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'
import { whileOn } from '@/lib/feature-gate.server'

// The Passport stamps a member has already watched being pressed (FT-0381). Their own row of public.member_preferences, which is
// owner-only (RLS). It decides only what the booklet animates.

const bodySchema = z.strictObject({ keys: z.array(z.string().min(1).max(300)).min(1).max(500) })
const noStore = { 'Cache-Control': 'private, no-store' }

export const GET = whileOn('passport', memberGet(async ({ supabase, user }) => {
  const { data, error } = await supabase.from('member_preferences')
    .select('passport_stamped').eq('user_id', user.id).maybeSingle()
  if (error) {
    console.error('Error reading the Passport stamp record:', error)
    return NextResponse.json({ error: 'The Passport record could not be loaded.' }, { status: 503 })
  }
  return NextResponse.json({ stamped: data?.passport_stamped ?? [] }, { headers: noStore })
}))

export const POST = whileOn('passport', async function (request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })
  const { error } = await supabase.rpc('add_my_passport_stamps', { p_keys: parsed.data.keys })
  if (error) {
    console.error('Error saving the Passport stamp record:', error)
    return NextResponse.json({ error: 'The Passport record could not be saved.' }, { status: 503 })
  }
  return NextResponse.json({ saved: true }, { headers: noStore })
})
