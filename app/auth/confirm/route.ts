import { publicOrigin } from '@/lib/auth/public-origin'
import { NextResponse, type NextRequest } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createLinkOnlyClient, createRecoveryClient } from '@/lib/supabase/link-session'
import { isLinkOnlySession } from '@/lib/auth/session-kind'
import { safeNextPath } from '@/lib/auth/redirect'

const ALLOWED_TYPES: readonly EmailOtpType[] = ['signup', 'email', 'recovery', 'email_change']

/**
 * Email link handler (verification, password recovery, email change).
 * Email templates must link to:
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<type>
 *
 * An email link proves control of an email address. It never signs anyone in (AUTH-D02, Phase 9):
 * - `recovery` keeps its session in the isolated recovery cookie, which only the reset page reads, and goes to the reset form.
 * - every other type confirms the address, discards the session it created and sends the member to sign in.
 * Supabase accepts a recovery token under any link type, so the type in the URL is not trusted to decide this: whichever
 * type verified, a session that is not an ordinary sign-in is never stored where the application would read it.
 * An existing sign-in on this browser is left alone; none of this touches the ordinary session cookie.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const origin = publicOrigin(request)
  const tokenHash = searchParams.get('token_hash')
  const type = searchParams.get('type') as EmailOtpType | null

  if (tokenHash && type && ALLOWED_TYPES.includes(type)) {
    if (type === 'recovery') {
      const supabase = await createRecoveryClient()
      const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      if (!error && data.user) {
        const { data: claims } = await supabase.auth.getClaims()
        if (isLinkOnlySession(claims?.claims)) return NextResponse.redirect(new URL('/auth/reset-password', origin))
        // Not a link session after all: never keep it, in either cookie.
        await supabase.auth.signOut({ scope: 'local' })
      }
    } else {
      const supabase = createLinkOnlyClient()
      const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
      // A secure email change needs both addresses: the first link verifies without returning a user, and the second completes it.
      const pending = !error && !data.user && type === 'email_change'
      if ((!error && data.user) || pending) {
        if (data.user) await supabase.auth.signOut({ scope: 'local' })
        const loginUrl = new URL('/auth/login', origin)
        loginUrl.searchParams.set('notice', pending ? 'email_change_pending' : type === 'email_change' ? 'email_changed' : 'email_confirmed')
        const next = safeNextPath(searchParams.get('next'))
        if (next !== '/') loginUrl.searchParams.set('next', next)
        return NextResponse.redirect(loginUrl)
      }
    }
  }

  const loginUrl = new URL('/auth/login', origin)
  loginUrl.searchParams.set('error', 'link_invalid_or_expired')
  return NextResponse.redirect(loginUrl)
}
