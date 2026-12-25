'use client'

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Button, IconButton } from '@/components/ui/button'

/*
 * The "Dismissed. Undo" notice of the Notification Center (V2.2 WS-B, FT-0344, owner decision B-3). It stays for six seconds, and
 * not while the pointer is over it or focus is inside it (so it never disappears under someone reaching for it). It carries no
 * live-region role of its own: the Center announces the change in its own status region, so assistive technology hears the
 * message once. Whatever Undo would do is also available by hand afterwards (Dismissed > Restore, the row's Mark read or unread).
 */

export const UNDO_MS = 6000

export function UndoNotice({ message, working, onUndo, onClose }: { message: string; working: boolean; onUndo: () => void; onClose: () => void }) {
  const [paused, setPaused] = useState(false)
  const close = useRef(onClose)
  useEffect(() => { close.current = onClose })
  useEffect(() => {
    if (paused || working) return
    const timer = window.setTimeout(() => close.current(), UNDO_MS)
    return () => window.clearTimeout(timer)
  }, [paused, working])

  return (
    <div className="undo-notice">
      <div role="group" aria-label="Undo" className="undo-notice-card" data-slot="undo-notice"
        onPointerEnter={() => setPaused(true)} onPointerLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
        <p className="undo-notice-text">{message}</p>
        <Button variant="ghost" size="sm" className="undo-notice-action" loading={working} onClick={onUndo}>Undo</Button>
        <IconButton label="Close" size="icon-sm" onClick={onClose}><X /></IconButton>
      </div>
    </div>
  )
}
