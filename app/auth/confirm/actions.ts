'use server'

import { redirect } from 'next/navigation'
import { createLinkOnlyClient, createRecoveryClient } from '@/lib/supabase/link-session'
import { isLinkOnlySession } from '@/lib/auth/session-kind'
import { parseEmailLink } from '@/lib/auth/email-link'
import { rememberAddress } from '@/lib/auth/known-address'
import { safeNextPath } from '@/lib/auth/redirect'
import { isDemoMode } from '@/lib/supabase/project-guard'

const invalidLink = '/auth/login?error=link_invalid_or_expired'
/** Auth did not decide about the link, so it is still usable: stay on the page and let the member press again. */
const tryAgain = 'We couldn’t check this link just now. Try again in a moment.'

function undecided(error: { status?: number }) {
  return !error.status || error.status === 429 || error.status >= 500
}

/**
 * Uses the one-time token of an email link (verification, password recovery, email change), when the member presses the
 * button on /auth/confirm. Opening the link does nothing: mail scanners open links before the member does, and a token
 * verified on that first request would be spent (FT-0013). Next.js accepts an action only from this origin.
 *
 * An email link proves control of an email address. It never signs anyone in (AUTH-D02, Phase 9):
 * - `recovery` keeps its session in the isolated recovery cookie, which only the reset page reads, and goes to the reset form.
 * - every other type confirms the address, discards the session it created and sends the member to sign in.
 * Supabase accepts a recovery token under any link type, so the type in the URL is not trusted to decide this: whichever
 * type verified, a session that is not an ordinary sign-in is never stored where the application would read it.
 * An existing sign-in on this browser is left alone; none of this touches the ordinary session cookie.
 */
export async function confirmEmailLink(_: string, form: FormData): Promise<string> {
  if (isDemoMode()) redirect('/auth/login')
  const link = parseEmailLink(form.get('token_hash'), form.get('type'))
  if (!link) redirect(invalidLink, 'replace')
  const { tokenHash, type } = link

  if (type === 'recovery') {
    const supabase = await createRecoveryClient()
    const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
    if (error && undecided(error)) return tryAgain
    if (!error && data.user) {
      const { data: claims } = await supabase.auth.getClaims()
      if (isLinkOnlySession(claims?.claims)) redirect('/auth/reset-password', 'replace')
      // Not a link session after all: never keep it, in either cookie.
      await supabase.auth.signOut({ scope: 'local' })
    }
    redirect(invalidLink, 'replace')
  }

  const supabase = createLinkOnlyClient()
  const { data, error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash })
  if (error && undecided(error)) return tryAgain
  // A secure email change needs both addresses: the first link verifies without returning a user, and the second completes it.
  const pending = !error && !data.user && type === 'email_change'
  if (error || (!data.user && !pending)) redirect(invalidLink, 'replace')
  if (data.user) {
    await supabase.auth.signOut({ scope: 'local' })
    await rememberAddress(data.user.email)
  }
  const query = new URLSearchParams({ notice: pending ? 'email_change_pending' : type === 'email_change' ? 'email_changed' : 'email_confirmed' })
  const next = form.get('next')
  const destination = safeNextPath(typeof next === 'string' ? next : null)
  if (destination !== '/') query.set('next', destination)
  redirect(`/auth/login?${query}`, 'replace')
}
