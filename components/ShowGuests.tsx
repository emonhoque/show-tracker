'use client'

// The member's own guest count on a show they are Going to (FT-0315): one quiet line near the ticket status, "Bringing guests"
// with a minus and a plus, that saves each press. A count only: no names, no guest accounts, and never attendance.

import { useId, useState } from 'react'
import { Minus, Plus, UserPlus } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'
import { MAX_GUESTS, guestsText } from '@/lib/show-guests'

export interface GuestControl {
  /** The member's current count, 0 for none. */
  count: number
  /** Saves a new count (0 clears it). Throws a readable Error on failure. */
  onChange: (count: number) => Promise<void>
}

export function ShowGuests({ title, count, onChange }: GuestControl & { title: string }) {
  const [busy, setBusy] = useState(false)
  const { showToast } = useToast()
  const statusId = useId()

  const change = async (next: number) => {
    if (busy || next < 0 || next > MAX_GUESTS) return
    setBusy(true)
    try {
      await onChange(next)
    } catch (error) {
      showToast({ title: 'Guests not saved', description: error instanceof Error ? error.message : 'Could not save guests', type: 'error', duration: 4000 })
    } finally {
      setBusy(false)
    }
  }

  if (count === 0) {
    return (
      <div className="show-guests">
        <ActionButton type="button" variant="ghost" className="show-guests-add" disabled={busy} aria-label={`Bring guests to ${title}`} onClick={() => void change(1)}>
          <UserPlus aria-hidden="true" />Bringing guests?
        </ActionButton>
      </div>
    )
  }
  return (
    <div className="show-guests" role="group" aria-label={`Guests you are bringing to ${title}`}>
      <span className="show-guests-label">Bringing guests</span>
      <span className="show-guests-stepper">
        <ActionButton type="button" iconOnly className="show-guests-step" disabled={busy} aria-label="One fewer guest" onClick={() => void change(count - 1)}>
          <Minus aria-hidden="true" />
        </ActionButton>
        <span id={statusId} className="show-guests-count" role="status" aria-live="polite">{guestsText(count)}</span>
        <ActionButton type="button" iconOnly className="show-guests-step" disabled={busy || count >= MAX_GUESTS} aria-label="One more guest" onClick={() => void change(count + 1)}>
          <Plus aria-hidden="true" />
        </ActionButton>
      </span>
    </div>
  )
}
