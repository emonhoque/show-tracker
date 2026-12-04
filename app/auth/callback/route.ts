import { NextResponse, type NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/redirect'
import { claimLegacyIdentities } from '@/lib/auth/claims'
import { profileSetupDestination } from '@/lib/auth/onboarding'
import { oauthFailureNotice } from '@/lib/auth/registration'

/**
 * Exchanges a Supabase OAuth PKCE code for a session cookie.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const code = searchParams.get('code')
  const next = safeNextPath(searchParams.get('next') ?? request.cookies.get('oauth_return_to')?.value)
  const cookieStore = await cookies()
  cookieStore.set('oauth_return_to', '', { path: '/auth/callback', maxAge: 0 })

  if (code && !searchParams.has('error')) {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error && data.user) {
      if (data.user.email && data.user.email_confirmed_at) {
        await claimLegacyIdentities(supabase)
        return NextResponse.redirect(new URL(profileSetupDestination(data.user, next), origin))
      }
      await supabase.auth.signOut({ scope: 'local' })
      const loginUrl = new URL('/auth/login', origin)
      loginUrl.searchParams.set('error', 'oauth_email_required')
      if (next !== '/') loginUrl.searchParams.set('next', next)
      return NextResponse.redirect(loginUrl)
    }
  }

  const loginUrl = new URL('/auth/login', origin)
  loginUrl.searchParams.set('error', oauthFailureNotice(searchParams))
  if (next !== '/') loginUrl.searchParams.set('next', next)
  return NextResponse.redirect(loginUrl)
}
