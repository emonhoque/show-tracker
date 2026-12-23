'use client'

// The member's own guest count on a show they are Going to (FT-0315): one quiet line near the ticket status, "Bringing guests"
// with a minus and a plus, that saves each press. A saved count reads as one quiet line with Edit; the minus and plus
// open only on Edit and close with the checkmark. A count only: no names, no guest accounts, and never attendance.

import { useEffect, useRef, useState } from 'react'
import { Check, Minus, Pencil, Plus, UserPlus } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'
import { failureText } from '@/lib/failure-text'
import { MAX_GUESTS, guestsText } from '@/lib/show-guests'

export interface GuestControl {
  /** The member's current count, 0 for none. */
  count: number
  /** Saves a new count (0 clears it). Throws a readable Error on failure. */
  onChange: (count: number) => Promise<void>
}

export function ShowGuests({ title, count, onChange }: GuestControl & { title: string }) {
  const [busy, setBusy] = useState(false)
  const [editing, setEditing] = useState(false)
  const { showToast } = useToast()
  // Opening, closing and emptying the count replace the pressed control: the keyboard goes to the one that takes its place.
  const line = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)
  const view = count === 0 ? 'ask' : editing ? 'edit' : 'summary'
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    line.current?.querySelector<HTMLElement>('[data-guests-next]')?.focus({ preventScroll: true })
  }, [view])

  const change = async (next: number) => {
    if (busy || next < 0 || next > MAX_GUESTS) return
    setBusy(true)
    moveFocus.current = count === 0 || next === 0
    try {
      await onChange(next)
    } catch (error) {
      moveFocus.current = false
      showToast({ title: 'Guests not saved', description: failureText(error, 'Could not save guests'), type: 'error', duration: 4000 })
    } finally {
      setBusy(false)
    }
  }

  if (count === 0) {
    return (
      <div ref={line} className="show-guests">
        <ActionButton type="button" variant="ghost" className="show-guests-add" data-guests-next="" aria-disabled={busy || undefined} aria-label={`Bringing guests? ${title}`} onClick={() => { setEditing(true); void change(1) }}>
          <UserPlus aria-hidden="true" />Bringing guests?
        </ActionButton>
      </div>
    )
  }
  if (!editing) {
    return (
      <div ref={line} className="show-guests" role="group" aria-label={`Guests you are bringing to ${title}`}>
        <span className="show-guests-label">Bringing guests</span>
        <span className="show-guests-count show-guests-summary">{guestsText(count)}</span>
        <ActionButton type="button" variant="ghost" className="show-guests-edit" data-guests-next="" aria-label={`Edit guests for ${title}`} onClick={() => { moveFocus.current = true; setEditing(true) }}>
          <Pencil aria-hidden="true" />Edit
        </ActionButton>
      </div>
    )
  }
  return (
    <div ref={line} className="show-guests" role="group" aria-label={`Guests you are bringing to ${title}`}>
      <span className="show-guests-label">Bringing guests</span>
      <span className="show-guests-stepper">
        <ActionButton type="button" iconOnly className="show-guests-step" aria-disabled={busy || undefined} aria-label="One fewer guest" onClick={() => void change(count - 1)}>
          <Minus aria-hidden="true" />
        </ActionButton>
        <span className="show-guests-count" role="status" aria-live="polite">{guestsText(count)}</span>
        <ActionButton type="button" iconOnly className="show-guests-step" data-guests-next="" aria-disabled={busy || count >= MAX_GUESTS || undefined} aria-label="One more guest" onClick={() => void change(count + 1)}>
          <Plus aria-hidden="true" />
        </ActionButton>
        <ActionButton type="button" iconOnly className="show-guests-confirm" aria-disabled={busy || undefined} aria-label="Done editing guests" onClick={() => { if (busy) return; moveFocus.current = true; setEditing(false) }}>
          <Check aria-hidden="true" />
        </ActionButton>
      </span>
    </div>
  )
}
