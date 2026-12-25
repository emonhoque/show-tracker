import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { signInNotChecked } from '@/lib/auth/refusal'

// The member's own "show expenses by default" preference (MAINT-07.3, MIG-032). Read and written through the member's
// session: public.member_preferences is owner-only (RLS), and the save function always writes the caller's own row.
// Presentation only: it decides whether the member's own amounts start revealed. It never changes who can read an
// expense, any calculation, or anything shared. A missing row means the default, hidden.

const patchSchema = z.strictObject({ show_expenses_by_default: z.boolean() })
const noStore = { 'Cache-Control': 'private, no-store' }

export const GET = memberGet(async ({ supabase, user }) => {
  const { data, error } = await supabase.from('member_preferences')
    .select('show_expenses_by_default').eq('user_id', user.id).maybeSingle()
  if (error) {
    console.error('Error reading the expense preference:', error)
    return NextResponse.json({ error: 'Your preference could not be loaded.' }, { status: 503 })
  }
  return NextResponse.json({ show_expenses_by_default: data?.show_expenses_by_default === true }, { headers: noStore })
})

export async function PATCH(request: Request) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const parsed = patchSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: 'Invalid preference.' }, { status: 400 })
  const { data, error } = await supabase.rpc('set_my_expense_visibility', { p_show: parsed.data.show_expenses_by_default })
  if (error || typeof data !== 'boolean') {
    console.error('Error saving the expense preference:', error)
    return NextResponse.json({ error: 'Your preference could not be saved. Try again.' }, { status: 503 })
  }
  return NextResponse.json({ show_expenses_by_default: data }, { headers: noStore })
}
