'use client'

import { useState, useTransition, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import Link from '@/components/PressLink'
import { AppealForm, AppealSent } from '@/components/accounts/AppealForm'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { CodeInput } from '@/components/ui/code-input'
import { Field } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import type { AccountStatus } from '@/lib/accounts/status'
import type { AccountOutcome } from '@/lib/accounts/words'
import { EMAIL_CODE_LENGTH } from '@/lib/auth/email-request'
import { NOT_CONNECTED } from '@/lib/hooks/use-connected-submit'
import { appealSuspension, enterAppealCode, keepSuspendedAccount, leaveSuspended, sendAppealCode } from './actions'
import '@/components/accounts/accounts.css'

const FAILED = 'That didn’t work just now. Try again in a moment.'

/** Without a pass: the address, then the code from its mailbox. With one: the appeal, and what became of it. */
export function Suspended({ status }: { status: AccountStatus | null }) {
  const router = useRouter()
  const [step, setStep] = useState<'start' | 'address' | 'code'>('start')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, start] = useTransition()
  const run = (work: () => Promise<AccountOutcome>, then: () => void) => {
    if (!navigator.onLine) { setError(NOT_CONNECTED); return }
    setError('')
    setNote('')
    start(async () => {
      const outcome = await work().catch((): AccountOutcome => ({ ok: false, error: FAILED }))
      if (outcome.ok) then()
      else setError(outcome.error)
    })
  }
  const back = (
    <nav aria-label="Account options" className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1">
      <Button asChild variant="link" className="min-h-9"><Link href="/auth/login" onClick={() => { if (status) void leaveSuspended() }}><ArrowLeft aria-hidden="true" /> Back to sign in</Link></Button>
    </nav>
  )
  if (status) {
    return (
      <>
        {status.appeal && <AppealSent appeal={status.appeal} />}
        {status.can_appeal && <AppealForm startOpen={!status.appeal} send={appealSuspension} onSent={() => router.refresh()} />}
        {status.deletion?.by_member && (
          <Button type="button" variant="outline" className="w-full" loading={busy} onClick={() => run(keepSuspendedAccount, () => router.refresh())}>{busy ? 'One moment…' : 'Don’t delete my account'}</Button>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        {back}
      </>
    )
  }
  const send = (again: boolean) => run(() => sendAppealCode(email), () => { setCode(''); setStep('code'); if (again) setNote('If the address belongs to a suspended account, a new code is on its way. You can ask for 3 in an hour.') })
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (step === 'code') run(() => enterAppealCode(email, code), () => router.refresh())
    else send(false)
  }
  if (step === 'start') return <><Button type="button" className="w-full" onClick={() => setStep('address')}>Appeal decision</Button>{back}</>
  return (
    <>
      <form onSubmit={submit} className="grid gap-4" aria-busy={busy || undefined}>
        {step === 'address' ? (
          <Field label="Your account’s email" required description="We send a code there, so that only you can appeal.">
            <Input required autoFocus type="email" name="email" autoComplete="email" inputMode="email" autoCapitalize="none" maxLength={254} disabled={busy} value={email} onChange={(event) => setEmail(event.target.value)} />
          </Field>
        ) : (
          <>
            <p className="text-center text-sm text-muted-foreground">If <b className="font-semibold break-words text-foreground">{email}</b> belongs to a suspended account, we sent it a {EMAIL_CODE_LENGTH}-digit code. It works for 10 minutes.</p>
            <CodeInput key="code" autoFocus value={code} onValueChange={setCode} aria-invalid={Boolean(error) || undefined} />
          </>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        {note && <Alert>{note}</Alert>}
        <Button type="submit" className="w-full" loading={busy}>{busy ? 'One moment…' : step === 'code' ? 'Continue' : 'Send code'}</Button>
        {step === 'code' && (
          <div className="flex flex-wrap justify-center gap-x-5 gap-y-1">
            <Button type="button" variant="link" className="min-h-9" disabled={busy} onClick={() => send(true)}>Send a new code</Button>
            <Button type="button" variant="link" className="min-h-9" disabled={busy} onClick={() => { setError(''); setNote(''); setStep('address') }}>Use a different address</Button>
          </div>
        )}
      </form>
      {back}
    </>
  )
}
