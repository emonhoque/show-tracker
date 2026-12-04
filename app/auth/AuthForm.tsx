'use client'

import { useActionState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { forgotPassword, google, login, resetPassword, signup } from './actions'

const modes = {
  login: { title: 'Sign in', submit: 'Sign in', action: login },
  signup: { title: 'Accept your invitation', submit: 'Create account', action: signup },
  forgot: { title: 'Forgot your password?', submit: 'Send reset link', action: forgotPassword },
  reset: { title: 'Choose a new password', submit: 'Save password', action: resetPassword },
}

export function AuthForm({ mode, token, next = '/', notice }: {
  mode: keyof typeof modes
  token?: string
  next?: string
  notice?: string
}) {
  const { title, submit, action } = modes[mode]
  const [error, submitForm, pending] = useActionState(action, '')
  const [oauthError, submitGoogle, oauthPending] = useActionState(google, '')
  return (
    <>
      <h1 className="text-2xl font-semibold">{title}</h1>
      {notice && <Alert tone="info">{notice}</Alert>}
      {mode === 'signup' && <p>Use the email address on your invitation.</p>}
      {mode === 'signup' && !token ? <p>Open your invitation link to register with a password.</p> : (
        <form action={submitForm} className="space-y-4">
          {mode === 'signup' && <input type="hidden" name="token" value={token} />}
          {mode === 'login' && <input type="hidden" name="next" value={next} />}
          {mode !== 'reset' && <Field label="Email" required><Input required type="email" name="email" autoComplete="email" /></Field>}
          {mode !== 'forgot' && (
            <Field label="Password" required>
              <Input required type="password" name="password"
                minLength={mode === 'login' ? 1 : 8} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            </Field>
          )}
          {mode === 'reset' && <Field label="Confirm password" required><Input required type="password" name="confirmation" autoComplete="new-password" /></Field>}
          {error && <Alert tone="danger">{error}</Alert>}
          <Button className="w-full" disabled={pending || oauthPending}>{pending ? 'Please wait…' : submit}</Button>
        </form>
      )}
      {(mode === 'login' || mode === 'signup') && (
        <form action={submitGoogle} className="space-y-3">
          <input type="hidden" name="next" value={next} />
          {oauthError && <Alert tone="danger">{oauthError}</Alert>}
          <Button variant="outline" className="w-full" disabled={pending || oauthPending}>Continue with Google</Button>
        </form>
      )}
      <nav className="flex flex-wrap gap-4 text-sm underline">
        {mode !== 'login' && <Link href="/auth/login">Back to sign in</Link>}
        {(mode === 'login' || mode === 'reset') && <Link href="/auth/forgot-password">Request a password reset</Link>}
        {mode === 'login' && <Link href="/auth/signup">Use an invitation</Link>}
      </nav>
    </>
  )
}
