'use client'

import { useEffect, useState, useTransition, type FormEvent } from 'react'
import { Mail } from 'lucide-react'
import { readEmailChange, requestEmailChange, type EmailChangeView } from '@/app/auth/email-change'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { signOutThisDevice } from '@/lib/sign-out-client'

/**
 * Account email (FT-0353). Shows the address the member signs in with and, while a change waits for its two confirmations, the new
 * address. Auth offers no way to cancel a pending change, so none is shown: a new request replaces it, and an unused one lapses.
 */
export function EmailSettings() {
  const [view, setView] = useState<EmailChangeView | null>(null)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [sent, setSent] = useState('')
  const [error, setError] = useState('')
  const [signInAgain, setSignInAgain] = useState(false)
  const [sending, startSend] = useTransition()
  const [leaving, startLeave] = useTransition()

  useEffect(() => {
    let cancelled = false
    readEmailChange().then((next) => { if (!cancelled) setView(next) }).catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true }
  }, [])

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setError('')
    startSend(async () => {
      const result = await requestEmailChange(null, data)
      if (!result.ok) { setError(result.message); setSignInAgain(Boolean(result.signInAgain)); return }
      setSent(result.pending ?? '')
      setView((previous) => previous && !previous.demo ? { ...previous, pending: result.pending } : previous)
    })
  }
  const close = (next: boolean) => {
    if (sending) return
    setOpen(next)
    if (!next) { setError(''); setSent(''); setSignInAgain(false) }
  }

  // Signing in again is the ordinary sign-out and sign-in, so the member comes back with a fresh sign-in (WS-Q, Q-01). Nothing else is offered.
  const needsSignIn = signInAgain || (view !== null && !view.demo && !view.recent)
  const signInAgainNow = () => startLeave(async () => { const failure = await signOutThisDevice(); if (failure) setError(failure) })

  const body = view?.demo
    ? 'Not available in the demo.'
    : failed ? 'Could not load your email address.' : view === null ? 'Loading…' : view.email ?? 'Not available.'

  return (
    <div className="settings-item settings-signout" role="group" aria-labelledby="settings-email-heading">
      <span className="settings-item-icon" aria-hidden="true"><Mail /></span>
      <div className="settings-item-text">
        <h3 id="settings-email-heading" className="settings-item-title">Email address</h3>
        <p className="settings-item-body [overflow-wrap:anywhere]">{body}</p>
        {view && !view.demo && view.pending && (
          <p role="status" className="settings-item-body [overflow-wrap:anywhere]">
            Waiting for confirmation: open the link sent to each address to change it to <strong>{view.pending}</strong>. Until then you keep signing in with {view.email}.
          </p>
        )}
      </div>
      {view && !view.demo && view.email && (
        <Dialog open={open} onOpenChange={close}>
          <DialogTrigger asChild><Button type="button" variant="outline">Change email</Button></DialogTrigger>
          <DialogContent size="form" busy={sending}>
            <DialogHeader>
              <DialogTitle>Change email address</DialogTitle>
              <DialogDescription>
                We send a link to your current address and one to the new address. The change happens only after you open both. Until then you keep signing in with your current address.
              </DialogDescription>
            </DialogHeader>
            {needsSignIn && !sent ? (
              <>
                <DialogBody>
                  <p role="status">For your security, sign in again before changing your email address. You need to have signed in within the last 30 minutes. Signing in again takes a moment and brings you back to the app.</p>
                  {error && !signInAgain && <p role="alert" className="text-sm text-danger">{error}</p>}
                </DialogBody>
                <DialogFooter>
                  <Button type="button" variant="outline" disabled={leaving} onClick={() => close(false)}>Cancel</Button>
                  <Button type="button" loading={leaving} onClick={signInAgainNow}>{leaving ? 'Signing out…' : 'Sign out and sign in again'}</Button>
                </DialogFooter>
              </>
            ) : sent ? (
              <>
                <DialogBody>
                  <p role="status" className="[overflow-wrap:anywhere]">Open the links sent to {view.email} and to <strong>{sent}</strong>. Opening each one asks you to confirm, then you sign in with the new address.</p>
                </DialogBody>
                <DialogFooter><Button type="button" onClick={() => close(false)}>Done</Button></DialogFooter>
              </>
            ) : (
              <form onSubmit={submit} aria-busy={sending || undefined}>
                <DialogBody>
                  <Field label="New email address" required error={error}>
                    <Input name="email" type="email" autoComplete="email" inputMode="email" required maxLength={254} disabled={sending} />
                  </Field>
                </DialogBody>
                <DialogFooter>
                  <Button type="button" variant="outline" disabled={sending} onClick={() => close(false)}>Cancel</Button>
                  <Button type="submit" loading={sending}>{sending ? 'Sending…' : 'Send confirmation links'}</Button>
                </DialogFooter>
              </form>
            )}
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
