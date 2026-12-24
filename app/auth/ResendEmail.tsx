'use client'

import { useActionState, useEffect, useState } from 'react'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useConnectedSubmit } from '@/lib/hooks/use-connected-submit'
import { countdown, RESEND_WAIT_SECONDS, type EmailPurpose, type ResendOutcome } from '@/lib/auth/email-request'
import { resendEmail } from './actions'

/**
 * Asks for the email again. `sentAt` is when the page's first email went out (epoch ms), if one just did: a press inside Auth's own
 * limit is not sent at all, it starts the countdown to when another can be. `onSent` hears of each email that went out.
 */
export function ResendEmail({ email, purpose, label, sentAt, onSent, primary = false }: {
  email: string
  purpose: EmailPurpose
  label: string
  sentAt?: number
  onSent?: () => void
  /** The page's main action rather than a way out. */
  primary?: boolean
}) {
  const [last, setLast] = useState(sentAt ?? 0)
  const [now, setNow] = useState(0)
  const [early, setEarly] = useState(false)
  const { notConnected, onSubmit } = useConnectedSubmit()
  const [outcome, submit, pending] = useActionState(async (previous: ResendOutcome | null, form: FormData) => {
    const answer = await resendEmail(previous, form)
    if (answer.ok) { setEarly(false); setLast(Date.now()); setNow(Date.now()); onSent?.() }
    return answer
  }, null)
  const waiting = now > 0 && now < last + RESEND_WAIT_SECONDS * 1000

  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waiting])

  if (waiting) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        {/* The sentence is announced once; the ticking figure is only seen. */}
        <span role="status">{early ? 'The email is on its way.' : outcome?.message} You can send another in <span className="sr-only">a minute.</span></span>
        <span aria-hidden="true" className="tabular-nums">{countdown((last + RESEND_WAIT_SECONDS * 1000 - now) / 1000)}.</span>
      </p>
    )
  }
  return (
    <form action={submit} className="grid gap-3" onSubmit={(event) => {
      const pressed = Date.now()
      if (pressed < last + RESEND_WAIT_SECONDS * 1000) {
        event.preventDefault()
        setEarly(true)
        setNow(pressed)
      } else onSubmit(event)
    }}>
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="purpose" value={purpose} />
      {(notConnected || (outcome && !outcome.ok)) && <Alert tone="danger">{notConnected || outcome?.message}</Alert>}
      <Button type="submit" variant={primary ? 'default' : 'outline'} className="w-full" loading={pending}>{pending ? 'Sending…' : label}</Button>
    </form>
  )
}
