'use client'

import { useActionState, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { OAuthProviderButton } from '@/components/ui/oauth-provider-button'
import { PasswordInput } from '@/components/ui/password-input'
import { AuthScreen } from './AuthScreen'
import { AuthWelcome } from './AuthWelcome'
import { EnterCode } from './EnterCode'
import { useConnectedSubmit } from '@/lib/hooks/use-connected-submit'
import type { AuthOutcome } from '@/lib/auth/email-request'
import { MIN_PASSWORD_LENGTH, passwordRequirement } from '@/lib/auth/password-policy'
import { registrationClosed, registrationUnavailable, type RegistrationMode } from '@/lib/auth/registration'
import { ResendEmail } from './ResendEmail'
import { cancelRecovery, forgotPassword, login, resetPassword, signup, startOAuth } from './actions'

const modes = {
  login: {
    title: 'Sign in',
    description: 'Sign in to keep track of shows, new releases, and plans with your group.',
    submit: 'Sign in',
    pending: 'Signing in…',
    action: login,
  },
  signup: {
    title: 'Accept your invitation',
    description: 'Create your Show Tracker account using the email address on your invitation.',
    submit: 'Create account',
    pending: 'Creating account…',
    action: signup,
  },
  forgot: {
    title: 'Reset your password',
    description: 'Enter the email you use for Show Tracker. If it’s registered, we’ll send you a code to reset it.',
    submit: 'Send code',
    pending: 'Sending…',
    action: forgotPassword,
  },
  reset: {
    title: 'Choose a new password',
    description: `Use at least ${MIN_PASSWORD_LENGTH} characters for your new password.`,
    submit: 'Save password',
    pending: 'Saving password…',
    action: resetPassword,
  },
}

export function AuthForm({ mode, token, next = '/', notice, success, registrationMode = null, signedIn = false, knownAddress = '', linkExpired = false, invitation, instead }: {
  mode: keyof typeof modes
  token?: string
  next?: string
  notice?: string
  /** A completed step (password updated, email confirmed), shown as a success message. */
  success?: string
  registrationMode?: RegistrationMode | null
  /** A signed-in member cannot reach sign-in (they are sent Home), so the way back says Home. */
  signedIn?: boolean
  /** The address just confirmed or reset on this device (lib/auth/known-address.ts). */
  knownAddress?: string
  /** An email link could not be used: offer the way to a new one, whichever email it was. */
  linkExpired?: boolean
  /** The invitation this page was opened with, while it can still create an account. The database checks it again at sign-up. */
  invitation?: { group: string; inviter: string | null; email: string; openUntil: string }
  /**
   * What the page shows when its invitation cannot create an account (any more). Signing up uses the invitation, so if this page is drawn
   * again after it, that goes through this form: the code step below keeps its place, and the password it needs.
   */
  instead?: ReactNode
}) {
  const details = modes[mode]
  const [email, setEmail] = useState(knownAddress)
  const [outcome, submitForm, pending] = useActionState<AuthOutcome, FormData>(details.action, '')
  const [answered, setAnswered] = useState<AuthOutcome>('')
  // Kept in memory only, for the code step on this page: the code confirms the address, and this signs the member in.
  const [password, setPassword] = useState('')
  const [resent, setResent] = useState('')
  const [oauthError, submitOAuth, oauthPending] = useActionState(startOAuth, '')
  const { notConnected, onSubmit } = useConnectedSubmit()
  const isSignup = mode === 'signup'
  const isOpen = registrationMode === 'open'
  const isInviteOnly = registrationMode === 'invite_only'
  const registrationNotice = registrationMode === 'closed' ? registrationClosed
    : registrationMode === null ? registrationUnavailable : null
  const blockedSignup = isSignup && Boolean(registrationNotice)
  const needsInvitationLink = isSignup && isInviteOnly && !token?.trim()
  const supportsOAuth = mode === 'login' || (isSignup && !blockedSignup)
  const error = typeof outcome === 'string' ? outcome : ''
  const unconfirmed = typeof outcome === 'object' && 'unconfirmed' in outcome ? outcome.unconfirmed : null

  // The step after sending, on the same page. "Use a different address" puts the form back; an invitation has only the one.
  if (typeof outcome === 'object' && 'sent' in outcome && outcome !== answered) {
    return <EnterCode email={outcome.sent} purpose={mode === 'forgot' ? 'recovery' : 'signup'} password={mode === 'signup' ? password : undefined}
      signedIn={signedIn} onChangeAddress={invitation || instead ? undefined : () => setAnswered(outcome)} />
  }
  if (instead) return instead
  if (resent) return <EnterCode email={resent} purpose="signup" password={password} onChangeAddress={() => setResent('')} />

  const title = blockedSignup
    ? registrationMode === 'closed' ? 'Registration closed' : 'Registration unavailable'
    : invitation ? 'Join the group' : isSignup && isOpen ? 'Create your account' : details.title
  const description = invitation ? `Your invitation is for this address. It’s open until ${invitation.openUntil}.` : isSignup && isOpen
    ? 'Join Show Tracker with email, Google, or Discord.'
    : blockedSignup ? 'Already a member? You can still sign in.' : details.description

  const providers = supportsOAuth && (
    <form action={submitOAuth} onSubmit={onSubmit} className="grid gap-3" aria-busy={oauthPending}>
      <input type="hidden" name="next" value={next} />
      {invitation && <input type="hidden" name="token" value={token} />}
      {!needsInvitationLink && !invitation && <p className="auth-method-divider">or</p>}
      {(oauthError || (needsInvitationLink && notConnected)) && <Alert tone="danger">{notConnected || oauthError}</Alert>}
      {oauthPending && <p role="status" className="sr-only">Opening your sign-in provider…</p>}
      <OAuthProviderButton provider="google" disabled={pending} />
      <OAuthProviderButton provider="discord" disabled={pending} />
      {invitation && <p className="text-center text-sm text-muted-foreground">Use the Google or Discord account with this address.</p>}
    </form>
  )

  const screen = (
    <AuthScreen title={title} description={description}>
      <div className="grid gap-4">
        {invitation && <p className="auth-address"><Mail aria-hidden="true" /><span>{invitation.email}</span></p>}
        {success && <Alert tone="success">{success}</Alert>}
        {notice && (
          <Alert tone="danger">
            {notice}
            {linkExpired && <> If you were creating an account, <Link href="/auth/verify-email" className="font-semibold underline underline-offset-4">get a new code</Link>.</>}
          </Alert>
        )}
        {mode === 'login' && registrationNotice && <Alert>{registrationNotice} Existing members can still sign in.</Alert>}
        {needsInvitationLink && (
          <Alert>Open the link from your invitation to create an account with a password. You can also use Google or Discord with the email address on your invitation.</Alert>
        )}
        {unconfirmed && (
          <>
            <Alert tone="danger">Your email isn’t confirmed yet. We can send a new code to {unconfirmed}.</Alert>
            <ResendEmail key={unconfirmed} email={unconfirmed} purpose="signup" label="Send a new code" onSent={() => setResent(unconfirmed)} />
          </>
        )}
        {invitation && <>{providers}<p className="auth-method-divider">or choose a password</p></>}
        {!needsInvitationLink && !blockedSignup && (
          <form action={submitForm} className="grid gap-4" onSubmit={(event) => {
            const typed = event.currentTarget.elements.namedItem('password')
            setPassword((typed as HTMLInputElement | null)?.value ?? '')
            onSubmit(event)
          }}>
            {mode === 'signup' && <input type="hidden" name="token" value={token} />}
            {mode === 'login' && <input type="hidden" name="next" value={next} />}
            {/* For password managers, which file the new password under it. */}
            {invitation && <input type="email" name="email" autoComplete="username" value={invitation.email} readOnly tabIndex={-1} aria-hidden="true" className="sr-only" />}
            {mode !== 'reset' && !invitation && (
              <Field label="Email" required description={knownAddress && email === knownAddress ? 'Filled in from this device.' : undefined}>
                <Input required type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none"
                  value={email} onChange={(event) => setEmail(event.target.value)} />
              </Field>
            )}
            {mode !== 'forgot' && (
              <div className="grid gap-1">
                <Field label="Password" required description={invitation ? `${passwordRequirement} A password manager can save it for you.` : mode === 'signup' ? passwordRequirement : undefined}>
                  <PasswordInput required name="password" minLength={mode === 'login' ? 1 : MIN_PASSWORD_LENGTH}
                    autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
                </Field>
                {mode === 'login' && (
                  <Button asChild variant="link" className="min-h-9 justify-self-end">
                    <Link href="/auth/forgot-password">Forgot your password?</Link>
                  </Button>
                )}
              </div>
            )}
            {mode === 'reset' && (
              <Field label="Confirm password" required>
                <PasswordInput required name="confirmation" autoComplete="new-password" visibilityLabel="password confirmation" />
              </Field>
            )}
            {(notConnected || error) && <Alert tone="danger">{notConnected || error}</Alert>}
            <Button type="submit" className="w-full" disabled={oauthPending} loading={pending}>
              {pending ? details.pending : details.submit}
            </Button>
          </form>
        )}
        {!invitation && providers}
      </div>
      <nav aria-label="Account options" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
        {mode === 'reset' && (
          // Ends the recovery session before leaving: the reset form is the only place that session works (AUTH-D02).
          <form action={cancelRecovery}>
            <Button type="submit" variant="link" className="min-h-9"><ArrowLeft aria-hidden="true" /> Back to sign in</Button>
          </form>
        )}
        {mode !== 'login' && mode !== 'reset' && (
          <Button asChild variant="link" className="min-h-9">
            {invitation
              ? <Link href="/auth/login">Already a member? Sign in</Link>
              : <Link href={signedIn ? '/' : '/auth/login'}><ArrowLeft aria-hidden="true" /> {signedIn ? 'Back to Home' : 'Back to sign in'}</Link>}
          </Button>
        )}
        {mode === 'reset' && (
          <Button asChild variant="link" className="min-h-9">
            <Link href="/auth/forgot-password">Request a new reset link</Link>
          </Button>
        )}
        {mode === 'login' && (isOpen || isInviteOnly) && (
          <Button asChild variant="link" className="min-h-9">
            <Link href="/auth/signup">{isOpen ? 'Create account' : 'Use an invitation'}</Link>
          </Button>
        )}
      </nav>
    </AuthScreen>
  )
  if (invitation) {
    const { group } = invitation
    return (
      <>
        <AuthWelcome name={invitation.inviter ? `${invitation.inviter} invited you` : 'You’re invited'} detail={`to ${group} on Show Tracker`}
          headline={invitation.inviter ? `${invitation.inviter} invited you to ${group}` : `You’re invited to ${group}`}
          text="Show Tracker is where the group keeps track of the shows it goes to together: plans, tickets, new music and every night you were there." />
        {screen}
      </>
    )
  }
  if (mode !== 'login') return screen
  return (
    <>
      <AuthWelcome name="Show Tracker" headline="Every show, kept together"
        inApp={{ name: 'Welcome to the app', detail: 'Sign in once. The app keeps you signed in, separately from your browser.' }}
        text="Plans, tickets, new music and every night you were there, for the members of your group." />
      {screen}
    </>
  )
}
