import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { bioSchema } from '@/lib/member-profile'
import { signInNotChecked } from '@/lib/auth/refusal'

// The member's own biography (Phase 6A). Written through the member's session to their own profile row only; the
// column grant and RLS (own row) decide, and the database repeats the length and character rules.
export async function PUT(request: NextRequest) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => null)
  const parsed = bioSchema.safeParse(body && typeof body === 'object' ? (body as { bio?: unknown }).bio ?? null : undefined)
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid bio.' }, { status: 400 })

  const { data, error } = await supabase.from('profiles').update({ bio: parsed.data }).eq('id', user.id).select('bio').maybeSingle()
  if (error) {
    if (error.code === '23514') return NextResponse.json({ error: 'Keep your bio to 280 characters of plain text.' }, { status: 400 })
    console.error('Error saving bio:', error)
    return NextResponse.json({ error: 'Could not save your bio. Try again.' }, { status: 500 })
  }
  if (!data) return NextResponse.json({ error: 'Profile not found' }, { status: 404 })
  return NextResponse.json({ bio: data.bio }, { headers: { 'Cache-Control': 'private, no-store' } })
}
