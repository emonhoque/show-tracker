import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { AuthForm } from '../AuthForm'
import { readInvitation } from '@/lib/auth/invitation.server'
import { verifiedEmailRequired } from '@/lib/auth/registration'
import { getRegistrationMode } from '@/lib/auth/registration.server'
import { EMAIL_GROUP } from '@/lib/email/layout'
import { InvitationState } from './InvitationState'

export const metadata: Metadata = { title: 'Sign Up' }

/** Why Google or Discord sent the member back to their invitation (app/auth/callback). */
const returned = (email: string): Record<string, string> => ({
  invitation_required: `That Google or Discord account uses a different address. Your invitation is for ${email}: choose that account, or create a password.`,
  oauth_cancelled: 'Sign-in was cancelled. Choose a way to join and try again.',
  oauth_email_required: verifiedEmailRequired,
})

export default async function Signup({ searchParams }: PageProps<'/auth/signup'>) {
  // Demo Mode (TD-01b): no sign-up, password or email flows; visitors choose a demo account on the sign-in page.
  if (isDemoMode()) redirect('/auth/login')
  const { token: given, error } = await searchParams
  const token = typeof given === 'string' ? given.trim() : ''
  const [registrationMode, invitation] = await Promise.all([getRegistrationMode(), token ? readInvitation(token) : null])

  // Registration closed or unreadable is said first: no invitation opens it.
  if (invitation && (registrationMode === 'invite_only' || registrationMode === 'open')) {
    if (invitation.state === 'valid') {
      const notices = returned(invitation.email)
      return <AuthForm mode="signup" registrationMode={registrationMode} token={token}
        notice={typeof error === 'string' && Object.hasOwn(notices, error) ? notices[error] : undefined}
        invitation={{ group: EMAIL_GROUP, inviter: invitation.inviter, email: invitation.email, openUntil: invitation.openUntil }} />
    }
    // While anyone can join, a link that opens nothing is no obstacle; an account it already created still is worth saying.
    if (registrationMode === 'invite_only' || invitation.state === 'used' || invitation.state === 'pending') {
      return <AuthForm mode="signup" registrationMode={registrationMode} token={token} instead={<InvitationState group={EMAIL_GROUP} invitation={invitation} />} />
    }
  }
  return <AuthForm mode="signup" registrationMode={registrationMode} token={token || undefined} />
}
