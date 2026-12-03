import { NextResponse, type NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/redirect'
import { claimLegacyIdentities } from '@/lib/auth/claims'
import { profileSetupDestination } from '@/lib/auth/onboarding'

/**
 * OAuth (Google) and PKCE callback: exchanges the one-time code for a
 * session cookie. Signups rejected by the invite-only hook arrive here with
 * an `error` parameter instead of a code.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')
  const next = safeNextPath(searchParams.get('next') ?? request.cookies.get('oauth_return_to')?.value)
  const cookieStore = await cookies()
  cookieStore.set('oauth_return_to', '', { path: '/auth/callback', maxAge: 0 })

  if (code) {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error && data.user) {
      await claimLegacyIdentities(supabase)
      return NextResponse.redirect(new URL(profileSetupDestination(data.user, next), origin))
    }
  }

  const loginUrl = new URL('/auth/login', origin)
  loginUrl.searchParams.set('error', searchParams.get('error') ? 'signup_not_allowed' : 'auth_callback_failed')
  return NextResponse.redirect(loginUrl)
}
