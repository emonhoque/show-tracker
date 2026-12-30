'use client'

import { useEffect, useState, useTransition, type FormEvent } from 'react'
import { unstable_rethrow } from 'next/navigation'
import { KeyRound } from 'lucide-react'
import Link from '@/components/PressLink'
import { CodeStep } from '@/components/accounts/CodeStep'
import { confirmMethodCode, continueToProvider, finishConnection, sendMethodCode, type MethodChange } from '@/app/auth/methods'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ProviderMark } from '@/components/ui/oauth-provider-button'
import { useToast } from '@/components/ui/toast'
import { CONNECTION_MESSAGES, CONNECTION_PARAM, connectionResult, type HeldConnection, type SignInMethods as Methods } from '@/lib/accounts/methods'
import type { AccountOutcome } from '@/lib/accounts/words'
import { NOT_CONNECTED } from '@/lib/hooks/use-connected-submit'
import './accounts.css'

const NAMES = { google: 'Google', discord: 'Discord' } as const
type Provider = keyof typeof NAMES
const FAILED: AccountOutcome<never> = { ok: false, error: 'That didn’t work just now. Try again in a moment.' }

/** How a member signs in, and the way to change it: a code from their email first, always. The server and the database decide everything again. */
export function SignInMethods({ methods, held, onChanged }: { methods: Methods; held: HeldConnection | null; onChanged: () => Promise<unknown> }) {
  const { showToast } = useToast()
  const [change, setChange] = useState<MethodChange | null>(null)
  const [error, setError] = useState('')
  const [asked, setAsked] = useState<HeldConnection | null>(held)
  const [answering, startAnswer] = useTransition()
  const count = methods.connections.length + (methods.password ? 1 : 0)

  // Back from Google or Discord. The address says once how it went; it is taken out, so that a reload does not say it again.
  useEffect(() => {
    const url = new URL(window.location.href), result = connectionResult(url.searchParams.get(CONNECTION_PARAM))
    if (!result) return
    url.searchParams.delete(CONNECTION_PARAM)
    window.history.replaceState(window.history.state, '', url)
    if (result !== 'ready' || !held) showToast({ title: CONNECTION_MESSAGES[result === 'ready' ? 'expired' : result], type: result === 'cancelled' ? 'info' : 'error' })
  }, [held, showToast])

  const answer = (accept: boolean) => startAnswer(async () => {
    setError('')
    const outcome = await finishConnection(accept).catch(() => FAILED)
    if (!outcome.ok) { setError(outcome.error); return }
    setAsked(null)
    if (outcome.method) showToast({ title: `${outcome.method} connected`, description: 'You can sign in with it from now on.', type: 'success' })
    await onChanged()
  })

  return (
    <div className="settings-item signin-methods" role="group" aria-labelledby="settings-methods-heading">
      <span className="settings-item-icon" aria-hidden="true"><KeyRound /></span>
      <div className="settings-item-text">
        <h3 id="settings-methods-heading" className="settings-item-title">Sign-in methods</h3>
        <p className="settings-item-body">{count === 1 ? 'This is your only way to sign in, so it can’t be removed. Connect another one first.' : 'Each of them opens this account.'}</p>
      </div>
      <ul className="signin-method-list">
        {(Object.keys(NAMES) as Provider[]).map((provider) => {
          const connection = methods.connections.find((one) => one.provider === provider)
          return (
            <li key={provider} className="signin-method">
              <ProviderMark provider={provider} />
              <span className="signin-method-text"><b>{NAMES[provider]}</b><small>{connection ? connection.email ?? connection.name ?? 'Connected' : 'Not connected'}</small></span>
              {connection
                ? count > 1 && <Button type="button" variant="ghost" size="sm" aria-label={`Remove ${NAMES[provider]}`} onClick={() => setChange({ action: 'remove', method: provider })}>Remove</Button>
                : <Button type="button" variant="outline" size="sm" aria-label={`Connect ${NAMES[provider]}`} onClick={() => setChange({ action: 'connect', method: provider })}>Connect</Button>}
            </li>
          )
        })}
        <li className="signin-method">
          <span className="signin-method-key" aria-hidden="true"><KeyRound /></span>
          <span className="signin-method-text"><b>Email and password</b>{!methods.password && <small>No password yet</small>}</span>
          <Button asChild variant="ghost" size="sm"><Link href="/auth/forgot-password">{methods.password ? 'Change password' : 'Set password'}</Link></Button>
        </li>
      </ul>
      {change && <MethodDialog change={change} onClose={() => setChange(null)} onRemoved={async () => {
        setChange(null)
        showToast({ title: `${NAMES[change.method]} removed`, description: 'Your other devices were signed out.', type: 'success' })
        await onChanged()
      }} />}
      {asked && (
        <Dialog open onOpenChange={(open) => { if (!open && !answering) answer(false) }}>
          <DialogContent size="form" busy={answering}>
            <DialogHeader>
              <DialogTitle>Connect this {NAMES[asked.provider]} account?</DialogTitle>
              <DialogDescription>From now on it can open your Show Tracker account. Your other devices stay signed in.</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <p className="signin-method signin-returned"><ProviderMark provider={asked.provider} />
                <span className="signin-method-text"><b>{asked.name ?? asked.email}</b>{asked.name && asked.email && <small>{asked.email}</small>}</span></p>
              {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            </DialogBody>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={answering} onClick={() => answer(false)}>Don’t connect</Button>
              <Button type="button" loading={answering} onClick={() => answer(true)}>{answering ? 'One moment…' : 'Connect'}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}

/** A code, then either gone or on the way to Google or Discord. */
function MethodDialog({ change, onClose, onRemoved }: { change: MethodChange; onClose: () => void; onRemoved: () => Promise<void> }) {
  const name = NAMES[change.method], connecting = change.action === 'connect'
  const [step, setStep] = useState<'start' | 'code' | 'go'>('start')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [busy, start] = useTransition()
  const run = (work: () => Promise<AccountOutcome<object>>, then: (outcome: { ok: true; email?: string }) => unknown) => {
    if (!navigator.onLine) { setError(NOT_CONNECTED); return }
    setError('')
    start(async () => {
      const outcome = await work().catch((failure: unknown) => { unstable_rethrow(failure); return FAILED })
      if (outcome.ok) await then(outcome)
      else setError(outcome.error)
    })
  }
  const send = () => run(() => sendMethodCode(change), (outcome) => { setEmail(outcome.email ?? ''); setStep('code') })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (step === 'start') send()
    else if (step === 'code') run(() => confirmMethodCode(change, code), () => (connecting ? setStep('go') : onRemoved()))
    else run(() => continueToProvider(change.method), () => undefined)
  }
  return (
    <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose() }}>
      <DialogContent size="form" busy={busy}>
        <form onSubmit={submit} aria-busy={busy || undefined} className="contents">
          <DialogHeader>
            <DialogTitle>{step === 'code' ? 'Check your email' : connecting ? `Connect ${name}` : `Remove ${name}?`}</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              {step === 'code' ? <>Enter the 6-digit code we sent to <b className="font-semibold text-foreground">{email}</b>.</>
                : step === 'go' ? `Sign in to ${name} next. You’ll see which account it is before anything is connected.`
                  : connecting ? 'We’ll email you a code first, to make sure it’s you. The account can use a different email address.'
                    : `You won’t be able to sign in with ${name} anymore, and your other devices will be signed out. We’ll email you a code first.`}
            </DialogDescription>
          </DialogHeader>
          {(step === 'code' || error) && (
            <DialogBody>
              {step === 'code' && <CodeStep value={code} onValueChange={setCode} disabled={busy} invalid={Boolean(error)} resend={() => sendMethodCode(change)} />}
              {error && <p role="alert" className="text-sm text-danger">{error}</p>}
            </DialogBody>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={connecting || step === 'start' ? 'default' : 'destructive'} loading={busy}>
              {busy ? 'One moment…' : step === 'start' ? 'Email me a code' : step === 'go' ? `Continue to ${name}` : connecting ? 'Confirm' : `Remove ${name}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
