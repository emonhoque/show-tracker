'use client'

import { useState } from 'react'

/**
 * Whether a dialog has been opened yet. A list draws dozens of cards that each own several dialogs, and most are never opened: a card
 * mounts one with its first opening, then keeps it, so closing still plays its exit.
 */
export function useOnceOpen(open: boolean) {
  const [opened, setOpened] = useState(open)
  if (open && !opened) setOpened(true)
  return opened || open
}
