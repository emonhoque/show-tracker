import { NextResponse, type NextRequest } from 'next/server'
import type { EmailOtpType } from '@supabase/supabase-js'
import { createSupabaseServerClient } from '@/lib/supabase/server'
import { safeNextPath } from '@/lib/auth/redirect'
import { claimLegacyIdentities } from '@/lib/auth/claims'
import { profileSetupDestination } from '@/lib/auth/onboarding'

const ALLOWED_TYPES: readonly EmailOtpType[] = ['signup', 'email', 'recovery', 'email_change']

/**
 * Email link handler (verification, password recovery, email change).
 * Email templates must link to:
 *   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=<type>
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = request.nextUrl
  const tokenHash = searchParams.get('token_hash')
  const type = searchParams.get('type') as EmailOtpType | null

  if (tokenHash && type && ALLOWED_TYPES.includes(type)) {
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
    if (!error && data.user) {
      if (type === 'recovery') {
        return NextResponse.redirect(new URL('/auth/reset-password', origin))
      }
      await claimLegacyIdentities(supabase)
      const next = safeNextPath(searchParams.get('next'))
      return NextResponse.redirect(new URL(profileSetupDestination(data.user, next), origin))
    }
  }

  const loginUrl = new URL('/auth/login', origin)
  loginUrl.searchParams.set('error', 'link_invalid_or_expired')
  return NextResponse.redirect(loginUrl)
}
