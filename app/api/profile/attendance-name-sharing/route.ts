import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'

// The member's own "share my name" preference for what is shown outside the application: show images and Discord reminders
// (FT-0305, FT-0306). Stored in public.member_preferences, which is owner-only (RLS); the save function always writes the
// caller's own row. A missing row means the default: included. Other members' choices are never readable here; they are
// applied inside the database by show_attendance_public_summary.

const patchSchema = z.strictObject({ share_attendance_names: z.boolean() })
const noStore = { 'Cache-Control': 'private, no-store' }

export const GET = memberGet(async ({ supabase, user }) => {
  const { data, error } = await supabase.from('member_preferences')
    .select('share_attendance_names').eq('user_id', user.id).maybeSingle()
  if (error) {
    console.error('Error reading the name sharing preference:', error)
    return NextResponse.json({ error: 'Your preference could not be loaded.' }, { status: 503 })
  }
  return NextResponse.json({ share_attendance_names: data?.share_attendance_names !== false }, { headers: noStore })
})

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid preference.' }, { status: 400 })
  const { data, error } = await supabase.rpc('set_my_attendance_name_sharing', { p_share: parsed.data.share_attendance_names })
  if (error || typeof data !== 'boolean') {
    console.error('Error saving the name sharing preference:', error)
    return NextResponse.json({ error: 'Your preference could not be saved. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ share_attendance_names: data }, { headers: noStore })
}
