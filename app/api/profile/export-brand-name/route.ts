import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'

// Whether the images the member exports carry the "Show Tracker" name (FT-0388). Stored in public.member_preferences, which is
// owner-only (RLS); the save function always writes the caller's own row. A missing row means the default: the name is written.

const patchSchema = z.strictObject({ export_brand_name: z.boolean() })
const noStore = { 'Cache-Control': 'private, no-store' }

export const GET = memberGet(async ({ supabase, user }) => {
  const { data, error } = await supabase.from('member_preferences')
    .select('export_brand_name').eq('user_id', user.id).maybeSingle()
  if (error) {
    console.error('Error reading the export name preference:', error)
    return NextResponse.json({ error: 'Your preference could not be loaded.' }, { status: 503 })
  }
  return NextResponse.json({ export_brand_name: data?.export_brand_name !== false }, { headers: noStore })
})

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid preference.' }, { status: 400 })
  const { data, error } = await supabase.rpc('set_my_export_brand_name', { p_show: parsed.data.export_brand_name })
  if (error || typeof data !== 'boolean') {
    console.error('Error saving the export name preference:', error)
    return NextResponse.json({ error: 'Your preference could not be saved. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ export_brand_name: data }, { headers: noStore })
}
