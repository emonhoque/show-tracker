import { publicOrigin } from '@/lib/auth/public-origin'
import { NextResponse, type NextRequest } from 'next/server'
import { cookies } from 'next/headers'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/redirect'
import { hasPrimaryCredential } from '@/lib/auth/session-kind'
import { claimLegacyIdentities } from '@/lib/auth/claims'
import { profileSetupDestination } from '@/lib/auth/onboarding'
import { invitationTokenSchema, oauthFailureNotice } from '@/lib/auth/registration'
import { CONNECTING_COOKIE, connectingOptions, connectionReturned } from '@/lib/accounts/connecting.server'
import { CONNECTION_PARAM } from '@/lib/accounts/methods'
import { settingsHref } from '@/lib/settings-sections'
import { HELD_PATHS, isLeaving } from '@/lib/account-state'

/**
 * Exchanges a Supabase OAuth PKCE code for a session cookie, or, when the member left to connect another way to sign in, hands that over.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const origin = publicOrigin(request)
  const code = searchParams.get('code')
  const next = safeNextPath(searchParams.get('next') ?? request.cookies.get('oauth_return_to')?.value)
  const cookieStore = await cookies()
  if (request.cookies.has(CONNECTING_COOKIE)) {
    cookieStore.set(CONNECTING_COOKIE, '', { ...connectingOptions, maxAge: 0 })
    return NextResponse.redirect(new URL(`${settingsHref('account')}?${CONNECTION_PARAM}=${await connectionReturned(request)}`, origin))
  }
  cookieStore.set('oauth_return_to', '', { path: '/auth/callback', maxAge: 0 })
  const invitation = invitationTokenSchema.safeParse(request.cookies.get('oauth_invitation')?.value)
  if (invitation.success) cookieStore.set('oauth_invitation', '', { path: '/auth/callback', maxAge: 0 })

  if (code && !searchParams.has('error')) {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error && data.user) {
      // A code that did not come from a provider sign-in (an email link sent through the PKCE flow) is not a sign-in
      // (AUTH-D02): refuse it rather than keep a link session as an ordinary one.
      const { data: claims } = await supabase.auth.getClaims()
      if (!hasPrimaryCredential(claims?.claims)) {
        await supabase.auth.signOut({ scope: 'local' })
        const loginUrl = new URL('/auth/login', origin)
        loginUrl.searchParams.set('error', 'auth_callback_failed')
        return NextResponse.redirect(loginUrl)
      }
      if (isLeaving(data.user)) return NextResponse.redirect(new URL(HELD_PATHS.leaving, origin))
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

  // Auth says so after the provider has proved who it is.
  if (searchParams.get('error_code') === 'user_banned') return NextResponse.redirect(new URL(HELD_PATHS.suspended, origin))
  const notice = oauthFailureNotice(searchParams)
  // Someone who came from their invitation goes back to it: another account, or a password, is chosen there.
  if (invitation.success && ['invitation_required', 'oauth_cancelled', 'oauth_email_required'].includes(notice)) {
    const invitationUrl = new URL('/auth/signup', origin)
    invitationUrl.searchParams.set('token', invitation.data)
    invitationUrl.searchParams.set('error', notice)
    return NextResponse.redirect(invitationUrl)
  }
  const loginUrl = new URL('/auth/login', origin)
  loginUrl.searchParams.set('error', notice)
  if (next !== '/') loginUrl.searchParams.set('next', next)
  return NextResponse.redirect(loginUrl)
}
