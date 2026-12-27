'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Check, Minus, Plus } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { MAX_GUESTS, guestsText } from '@/lib/show-guests'

export type GuestAnswer = 'no' | 'dismiss'

/**
 * "Bringing any guests?" (FT-0315): the follow-up to the ticket question, shown inline beneath the RSVP controls once the member
 * who just selected Going has dealt with the ticket question (whatever the answer). It never blocks, changes or undoes the RSVP
 * or the ticket answer. Yes opens a counter that starts at one; nothing is saved until the checkmark is pressed. No and Dismiss
 * close the question without creating a guest record. If saving fails the counter stays, says so, and the checkmark retries.
 */
export function GuestQuestion({ onAnswer, onSave }: {
  /** No or Dismiss: closes the question; nothing is stored about guests. */
  onAnswer: (answer: GuestAnswer) => void
  /** Saves the chosen count (1 to 5). Throws on failure so the counter stays open. */
  onSave: (count: number) => Promise<void>
}) {
  const [counting, setCounting] = useState(false)
  const [count, setCount] = useState(1)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const labelId = useId()
  const plus = useRef<HTMLButtonElement>(null)
  const confirm = useRef<HTMLButtonElement>(null)

  // Yes replaces its own button with the counter: keyboard focus moves to the plus button instead of being lost.
  useEffect(() => { if (counting) plus.current?.focus() }, [counting])

  async function save() {
    if (saving) return
    setSaving(true)
    setFailed(false)
    try {
      await onSave(count)
    } catch {
      setFailed(true)
      setSaving(false)
      // The checkmark was disabled while saving, which drops keyboard focus: give it back so the retry is one key away.
      requestAnimationFrame(() => confirm.current?.focus())
    }
  }

  return (
    <div role="group" aria-labelledby={labelId} aria-busy={saving ? true : undefined}
      className="show-ticket-question show-guest-question" data-slot="guest-question">
      <p id={labelId} className="show-ticket-question-label">{counting ? 'How many guests?' : 'Bringing any guests?'}</p>
      {counting ? (
        <div className="show-ticket-question-actions show-guest-counter">
          <span className="show-guests-stepper" role="group" aria-label="Number of guests">
            <ActionButton type="button" iconOnly className="show-guests-step" disabled={saving || count <= 1} aria-label="One fewer guest" onClick={() => setCount(count - 1)}>
              <Minus aria-hidden="true" />
            </ActionButton>
            {/* The question above already says "guests": the number alone is shown, and the word is kept for screen readers. */}
            <span className="show-guests-count" role="status" aria-live="polite">{count}<span className="sr-only"> {count === 1 ? 'guest' : 'guests'}</span></span>
            <ActionButton ref={plus} type="button" iconOnly className="show-guests-step" disabled={saving || count >= MAX_GUESTS} aria-label="One more guest" onClick={() => setCount(count + 1)}>
              <Plus aria-hidden="true" />
            </ActionButton>
          </span>
          <ActionButton ref={confirm} type="button" iconOnly className="show-guests-confirm" loading={saving} aria-label={`Save ${guestsText(count)}`} onClick={() => void save()}>
            <Check aria-hidden="true" />
          </ActionButton>
          <ActionButton type="button" variant="ghost" className="show-guest-dismiss" disabled={saving} onClick={() => onAnswer('dismiss')}>Dismiss</ActionButton>
        </div>
      ) : (
        <div className="show-ticket-question-actions">
          <ActionButton type="button" onClick={() => setCounting(true)}>Yes</ActionButton>
          <ActionButton type="button" onClick={() => onAnswer('no')}>No</ActionButton>
          <ActionButton type="button" variant="ghost" onClick={() => onAnswer('dismiss')}>Dismiss</ActionButton>
        </div>
      )}
      {/* Every place that asks this is a polite live region, which reads the line once; a role of its own would say it twice (DR-410). */}
      {failed && <p className="show-ticket-question-error">Your RSVP is saved, but your guests were not. Try again.</p>}
    </div>
  )
}
