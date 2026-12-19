'use client'

import { Ellipsis, LogIn } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import * as DropdownMenu from '@/components/ui/dropdown-menu'

/*
 * "I'm Here" (Live Mode, FT-0320). Before the member arrives it is one large button with a line saying what it does. Once they
 * have, it is only a checked state, so it leaves the screen: it becomes a checked item in the header's overflow menu, and
 * choosing it undoes the check-in at once, no question asked. Neither reads or sends a location. The button is at least 44px
 * tall for a thumb; the menu item is a checkbox menu item, so assistive technology announces "I'm Here, checked", never colour alone.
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

export function ArrivalMenu({ onUndo, busy = false }: { onUndo: () => void; busy?: boolean }) {
  return (
    <DropdownMenu.DropdownMenu>
      <DropdownMenu.DropdownMenuTrigger asChild>
        <ActionButton type="button" iconOnly variant="ghost" className="companion-hero-menu" aria-label="More options">
          <Ellipsis aria-hidden="true" />
        </ActionButton>
      </DropdownMenu.DropdownMenuTrigger>
      <DropdownMenu.DropdownMenuContent align="end">
        <DropdownMenu.DropdownMenuCheckboxItem checked disabled={busy} onCheckedChange={() => onUndo()}>
          <span className="grid gap-0.5">
            <span className="font-semibold">I’m Here</span>
            <span className="text-xs text-muted-foreground">You’re checked in. Select to undo.</span>
          </span>
        </DropdownMenu.DropdownMenuCheckboxItem>
      </DropdownMenu.DropdownMenuContent>
    </DropdownMenu.DropdownMenu>
  )
}
