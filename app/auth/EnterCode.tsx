'use client'

import { useActionState, useEffect, useRef, useState } from 'react'
import Link from '@/components/PressLink'
import { ArrowLeft } from 'lucide-react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { PasswordInput } from '@/components/ui/password-input'
import { useConnectedSubmit } from '@/lib/hooks/use-connected-submit'
import { codeMessages, EMAIL_CODE_LENGTH, EMAIL_CODE_LIFE_MS, type EmailPurpose } from '@/lib/auth/email-request'
import { MIN_PASSWORD_LENGTH } from '@/lib/auth/password-rule'
import { confirmSignupCode, resetWithCode } from './actions'
import { AuthScreen } from './AuthScreen'
import { ResendEmail } from './ResendEmail'

/**
 * The step after an email was sent, in place of the form that asked for it: the code from that email, on the same page. The code proves the
 * address and never signs anyone in by itself (AUTH-D02), so `password`, still held by the page that asked for it, goes with it.
 */
export function EnterCode({ email, purpose, password, signedIn = false, onChangeAddress }: {
  email: string
  purpose: EmailPurpose
  /** The password just chosen for this account. Without it the member signs in after confirming. */
  password?: string
  signedIn?: boolean
  onChangeAddress?: () => void
}) {
  const recovery = purpose === 'recovery'
  const inputRef = useRef<HTMLInputElement>(null)
  const [firstSent] = useState(() => Date.now())
  const [sentAt, setSentAt] = useState(firstSent)
  const [code, setCode] = useState('')
  const [chosen, setChosen] = useState({ password: '', confirmation: '' })
  const [iphone] = useState(() => /iPhone/.test(navigator.userAgent))
  const { notConnected, onSubmit } = useConnectedSubmit()
  const [error, submit, pending] = useActionState(async (_: string, form: FormData) => {
    if (password) form.set('password', password)
    const answer = await (recovery ? resetWithCode(null, form) : confirmSignupCode(null, form))
    // Auth answers a wrong code and an old one alike; the page knows when it asked.
    return answer === 'refused' ? (Date.now() - sentAt > EMAIL_CODE_LIFE_MS ? codeMessages.expired : codeMessages.wrong) : answer
  }, '')
  const message = notConnected || error

  useEffect(() => { inputRef.current?.focus({ preventScroll: true }); window.scrollTo?.({ top: 0 }) }, [])

  return (
    <AuthScreen title={recovery ? 'Choose a new password' : 'Check your inbox'} description={recovery
      ? <>If <b className="font-semibold break-words text-foreground">{email}</b> is registered, we sent it a {EMAIL_CODE_LENGTH}-digit code. Enter it with your new password.</>
      : <>Enter the {EMAIL_CODE_LENGTH}-digit code we sent to <b className="font-semibold break-words text-foreground">{email}</b>.</>}>
      <form action={submit} onSubmit={onSubmit} className="grid gap-4">
        <input type="hidden" name="email" value={email} />
        <Input ref={inputRef} required name="code" className="auth-code" aria-label={`${EMAIL_CODE_LENGTH}-digit code`}
          aria-describedby={message ? 'auth-description auth-code-error' : 'auth-description'} aria-invalid={Boolean(error) || undefined}
          autoComplete="one-time-code" inputMode="numeric" pattern={`[0-9]{${EMAIL_CODE_LENGTH}}`} title={`The ${EMAIL_CODE_LENGTH} digits from the email`}
          value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, EMAIL_CODE_LENGTH))} />
        <p className="text-center text-sm text-muted-foreground">{iphone
          ? 'On iPhone the code can fill itself in from Mail, above the keyboard.'
          : 'The email also has a link, if you’d rather click it.'}</p>
        {recovery && (
          <>
            <Field label="New password" required description={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
              <PasswordInput required name="password" minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password"
                value={chosen.password} onChange={(event) => setChosen({ ...chosen, password: event.target.value })} />
            </Field>
            <Field label="Confirm new password" required>
              <PasswordInput required name="confirmation" autoComplete="new-password" visibilityLabel="password confirmation"
                value={chosen.confirmation} onChange={(event) => setChosen({ ...chosen, confirmation: event.target.value })} />
            </Field>
          </>
        )}
        {message && <Alert tone="danger" id="auth-code-error">{message}</Alert>}
        <Button type="submit" className="w-full" loading={pending}>
          {pending ? (recovery ? 'Saving…' : 'Confirming…') : recovery ? 'Save password' : 'Confirm and continue'}
        </Button>
      </form>
      <p className="text-center text-sm text-muted-foreground">No email? Look in spam or junk, or ask for a new one.</p>
      <ResendEmail email={email} purpose={purpose} label="Send a new code" sentAt={firstSent} onSent={() => { setSentAt(Date.now()); setCode('') }} />
      <nav aria-label="Account options" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
        {onChangeAddress && <Button type="button" variant="link" className="min-h-9" onClick={onChangeAddress}>Use a different address</Button>}
        <Button asChild variant="link" className="min-h-9">
          <Link href={signedIn ? '/' : '/auth/login'}><ArrowLeft aria-hidden="true" /> {signedIn ? 'Back to Home' : 'Back to sign in'}</Link>
        </Button>
      </nav>
    </AuthScreen>
  )
}
