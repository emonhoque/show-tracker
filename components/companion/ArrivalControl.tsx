'use client'

import { Check, LogIn } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'

/*
 * "I'm Here" (Live Mode, FT-0320). Before the member arrives it is one large button with a line saying what it does. Once they
 * have, it is only a checked state, so it leaves the always-visible header: it moves into the details that the title opens
 * (the chevron beside the event's name), as a pressed toggle, and pressing it undoes the check-in at once, no question asked.
 * Neither reads or sends a location. Both are plain buttons at least 44px tall for a thumb, never colour alone: the toggle says
 * "I'm Here" with a check and is announced as pressed.
 */

export function ArrivalCall({ onCheckIn, busy = false }: { onCheckIn: () => void; busy?: boolean }) {
  return (
    <div className="companion-arrive">
      <ActionButton type="button" variant="default" className="companion-arrive-button" aria-disabled={busy || undefined} onClick={() => { if (!busy) onCheckIn() }}>
        <LogIn aria-hidden="true" />I’m Here
      </ActionButton>
      <p className="companion-arrive-hint">Let your friends know you’ve arrived and switch to live view.</p>
    </div>
  )
}

export function ArrivalToggle({ onUndo, busy = false }: { onUndo: () => void; busy?: boolean }) {
  return (
    <div className="companion-arrived">
      <ActionButton type="button" variant="outline" className="companion-arrived-toggle" aria-pressed="true" aria-disabled={busy || undefined} onClick={() => { if (!busy) onUndo() }}>
        <Check aria-hidden="true" />I’m Here
        <span className="sr-only">. You are checked in. Press to undo.</span>
      </ActionButton>
      <span className="companion-arrived-hint" aria-hidden="true">Press to undo.</span>
    </div>
  )
}
