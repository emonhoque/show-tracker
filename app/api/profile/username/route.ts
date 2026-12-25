import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/supabase/server'
import { memberGet } from '@/lib/supabase/member-get'
import { normalizeUsername, usernameSaveError, type UsernameAvailability } from '@/lib/username'
import { isProfileSetupComplete, usernameGateCookie } from '@/lib/username-gate'
import { signInNotChecked } from '@/lib/auth/refusal'

// The member's own username (MAINT-01, DEC-137), always through the member's session.
//   GET ?u=name  availability: available, current (already yours), taken, reserved or invalid. It answers only that;
//                never who holds a name, an email or anything else about another account.
//   POST         { username } claims it through public.set_my_username, which enforces format, reserved names,
//                single ownership of every name ever held and the per-account limit in one transaction.

const PRIVATE = { 'Cache-Control': 'private, no-store' }

export const GET = memberGet(async ({ supabase, user }, request: NextRequest) => {
  const check = normalizeUsername(new URL(request.url).searchParams.get('u'))
  if (!check.ok) return NextResponse.json({ status: check.reason satisfies UsernameAvailability, message: check.message }, { headers: PRIVATE })

  const { data, error } = await supabase.from('member_usernames').select('user_id').eq('username', check.username).maybeSingle()
  if (error) return NextResponse.json({ error: 'Could not check that username. Try again.' }, { status: 503, headers: PRIVATE })
  const status: UsernameAvailability = !data ? 'available' : data.user_id === user.id ? 'current' : 'taken'
  const message = status === 'available' ? 'Available.' : status === 'current' ? 'This username is yours.' : 'That username is taken. Choose another.'
  return NextResponse.json({ status, message, username: check.username }, { headers: PRIVATE })
})

export async function POST(request: NextRequest) {
  const { supabase, user } = await getAuthenticatedUser()
  if (!user) return signInNotChecked(supabase) ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const body = await request.json().catch(() => null)
  const check = normalizeUsername(body?.username)
  if (!check.ok) return NextResponse.json({ error: check.message }, { status: 400, headers: PRIVATE })

  const { data, error } = await supabase.rpc('set_my_username', { p_username: check.username })
  if (error) {
    const status = error.code === '23505' || error.code === '40001' ? 409
      : error.code === '42501' ? 403 : error.code === 'P0002' ? 404 : error.code === '54000' ? 429
      : error.code === '22023' || error.code === '23514' ? 400 : 500
    if (status === 500) console.error('Error saving username:', error)
    return NextResponse.json({ error: usernameSaveError(error) }, { status, headers: PRIVATE })
  }
  const response = NextResponse.json({ username: data as string }, { headers: PRIVATE })
  // The member now has a username: once profile setup is also complete, the onboarding gate can stop checking (B-63).
  if (isProfileSetupComplete(user.user_metadata)) {
    const cookie = usernameGateCookie(user.id)
    response.cookies.set(cookie.name, cookie.value, cookie.options)
  }
  return response
}
