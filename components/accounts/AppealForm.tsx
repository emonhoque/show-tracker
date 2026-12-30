'use client'

import { useId, useState, useTransition, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Alert } from '@/components/ui/alert'
import { Field } from '@/components/ui/form'
import { Textarea } from '@/components/ui/input'
import { NOT_CONNECTED } from '@/lib/hooks/use-connected-submit'
import { useUnsavedWork } from '@/lib/hooks/use-unsaved-work'
import { APPEAL_MAX, APPEAL_STATES, appealDay, type AccountStatus } from '@/lib/accounts/status'
import type { AccountOutcome } from '@/lib/accounts/words'

/** One appeal: opened by its button, written and sent on the same page. `onSent` draws the page again. */
export function AppealForm({ send, onSent, startOpen = false }: { send: (message: string) => Promise<AccountOutcome>; onSent: () => void; startOpen?: boolean }) {
  const [open, setOpen] = useState(startOpen)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [sending, start] = useTransition()
  useUnsavedWork(open && message.trim() !== '')
  if (!open) return <Button type="button" className="w-full" onClick={() => setOpen(true)}>Appeal decision</Button>
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!navigator.onLine) { setError(NOT_CONNECTED); return }
    setError('')
    start(async () => {
      const outcome = await send(message).catch((): AccountOutcome => ({ ok: false, error: 'Your appeal could not be sent. Try again.' }))
      if (!outcome.ok) { setError(outcome.error); return }
      setMessage('')
      onSent()
    })
  }
  return (
    <form onSubmit={submit} className="grid gap-4" aria-busy={sending || undefined}>
      <Field label="Your appeal" required description={`Say why the decision should change. An administrator answers by email. ${message.length > APPEAL_MAX * 0.8 ? `${message.length} of ${APPEAL_MAX} characters.` : ''}`}>
        <Textarea required name="message" rows={5} maxLength={APPEAL_MAX} autoFocus={!startOpen} disabled={sending} value={message} onChange={(event) => setMessage(event.target.value)} />
      </Field>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button type="submit" className="w-full" loading={sending} disabled={!message.trim()}>{sending ? 'Sending…' : 'Send appeal'}</Button>
    </form>
  )
}

/** The appeal that was sent, and its answer. */
export function AppealSent({ appeal }: { appeal: NonNullable<AccountStatus['appeal']> }) {
  const id = useId()
  return (
    <section className="account-appeal" aria-labelledby={id}>
      <h2 id={id}>Your appeal <span>{APPEAL_STATES[appeal.state]}</span></h2>
      <p>{appeal.message}</p>
      <p className="account-appeal-day">Sent {appealDay(appeal.sent_at)}</p>
      {appeal.answer && <><h3>Answer</h3><p>{appeal.answer}</p></>}
    </section>
  )
}
