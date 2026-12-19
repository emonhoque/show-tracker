'use client'

import { Check, LogIn } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'

/*
 * "I'm Here" (Live Mode, FT-0320). Before the member arrives it is one large button with a line saying what it does; once they
 * have, it shrinks to a compact green pill that stays in the header and undoes the check-in with one press, no question asked.
 * Neither reads or sends a location. Both are plain buttons, at least 44px tall for a thumb, never colour alone: the pill says
 * "I'm Here" with a check and is announced as pressed.
 */

export function ArrivalCall({ onCheckIn, busy = false }: { onCheckIn: () => void; busy?: boolean }) {
  return (
    <div className="companion-arrive">
      <ActionButton type="button" className="companion-arrive-button" disabled={busy} onClick={onCheckIn}>
        <LogIn aria-hidden="true" />I’m Here
      </ActionButton>
      <p className="companion-arrive-hint">Let your friends know you’ve arrived and switch to live view.</p>
    </div>
  )
}

export function ArrivalPill({ onUndo, busy = false }: { onUndo: () => void; busy?: boolean }) {
  return (
    <button type="button" className="companion-pill" aria-pressed="true" disabled={busy} onClick={onUndo}>
      <Check aria-hidden="true" />I’m Here
      <span className="sr-only">. You are checked in. Press to undo.</span>
    </button>
  )
}
