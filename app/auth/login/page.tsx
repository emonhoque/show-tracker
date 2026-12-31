import type { Metadata } from 'next'
import { AuthForm } from '../AuthForm'
import { readKnownAddress } from '@/lib/auth/known-address'
import { safeNextPath } from '@/lib/auth/redirect'
import { getRegistrationMode } from '@/lib/auth/registration.server'
import { registrationUnavailable, verifiedEmailRequired } from '@/lib/auth/registration'
import { isDemoMode } from '@/lib/supabase/project-guard'
import { DemoChooser } from '../DemoChooser'

const messages: Record<string, string> = {
  link_invalid_or_expired: 'This email link is invalid or has expired.',
  invitation_required: 'There’s no account or invitation for that address. Use the address your invitation was sent to.',
  registration_unavailable: registrationUnavailable,
  signup_not_allowed: 'New registrations are unavailable. Existing members can still sign in.',
  oauth_cancelled: 'Sign-in was cancelled. Choose a sign-in method to try again.',
  oauth_email_required: verifiedEmailRequired,
  method_not_connected: 'That account isn’t connected to Show Tracker yet. Sign in the way you usually do, then connect it in Settings.',
  auth_callback_failed: 'Sign-in could not be completed. Try again.',
}

const successes: Record<string, string> = {
  password_updated: 'Password updated. Sign in with it here, and in the Show Tracker app if you use one.',
  email_confirmed: 'Email confirmed. Sign in to finish setting up.',
  email_changed: 'Your email address has been updated. Sign in with it to continue.',
  email_change_pending: 'Confirmed. Open the confirmation link sent to your other address to finish changing your email.',
}

// Demo Mode (TD-01b) only.
const demoMessages: Record<string, string> = {
  demo_unavailable: 'The demo could not start just now. Try again in a moment.',
}
const demoSuccesses: Record<string, string> = {
  demo_reset: 'The demo was reset. Everything is back the way it started.',
}

export const metadata: Metadata = { title: 'Sign In' }

export default async function Login({ searchParams }: PageProps<'/auth/login'>) {
  if (isDemoMode()) {
    const [{ next, error, notice }, { demoMeta }] = await Promise.all([searchParams, import('@/lib/demo/engine')])
    return <DemoChooser next={safeNextPath(typeof next === 'string' ? next : null)} version={demoMeta().appVersion}
      success={typeof notice === 'string' && Object.hasOwn(demoSuccesses, notice) ? demoSuccesses[notice] : undefined}
      notice={typeof error === 'string' && Object.hasOwn(demoMessages, error) ? demoMessages[error] : undefined} />
  }
  const [{ next, error, notice }, registrationMode, knownAddress] = await Promise.all([searchParams, getRegistrationMode(), readKnownAddress()])
  return <AuthForm mode="login" knownAddress={knownAddress} next={safeNextPath(typeof next === 'string' ? next : null)}
    registrationMode={registrationMode} linkExpired={error === 'link_invalid_or_expired'}
    success={typeof notice === 'string' && Object.hasOwn(successes, notice) ? successes[notice] : undefined}
    notice={typeof error === 'string' && Object.hasOwn(messages, error) ? messages[error] : undefined} />
}
