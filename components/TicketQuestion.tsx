'use client'

import { useId, useState } from 'react'
import { ActionButton } from '@/components/ui/button'

export type TicketAnswer = 'yes' | 'not_yet' | 'dismiss'

/**
 * The one-time "Have you secured your ticket?" prompt (Phase 4A, P4A-05), shown inline beneath the RSVP
 * controls right after the member selects Going on an upcoming show. It never blocks the RSVP, which is already
 * saved when this appears. The parent hides it once the answer is stored; if saving fails the prompt stays, says
 * so, and the same buttons retry. Nothing is shown as saved until the server confirms it.
 */
export function TicketQuestion({ onAnswer }: { onAnswer: (answer: TicketAnswer) => Promise<void> }) {
  const [pending, setPending] = useState<TicketAnswer | null>(null)
  const [failed, setFailed] = useState(false)
  const labelId = useId()

  async function answer(value: TicketAnswer) {
    if (pending) return
    setPending(value)
    setFailed(false)
    try {
      await onAnswer(value)
    } catch {
      setFailed(true)
    } finally {
      setPending(null)
    }
  }

  return (
    <div role="group" aria-labelledby={labelId} aria-busy={pending ? true : undefined}
      className="show-ticket-question" data-slot="ticket-question">
      <p id={labelId} className="show-ticket-question-label">Have you secured your ticket?</p>
      <div className="show-ticket-question-actions">
        <ActionButton type="button" disabled={!!pending} loading={pending === 'yes'} onClick={() => void answer('yes')}>Yes</ActionButton>
        <ActionButton type="button" disabled={!!pending} loading={pending === 'not_yet'} onClick={() => void answer('not_yet')}>Not yet</ActionButton>
        <ActionButton type="button" variant="ghost" disabled={!!pending} loading={pending === 'dismiss'} onClick={() => void answer('dismiss')}>Dismiss</ActionButton>
      </div>
      {failed && <p role="alert" className="show-ticket-question-error">Your RSVP is saved, but your ticket answer was not. Try again.</p>}
    </div>
  )
}
