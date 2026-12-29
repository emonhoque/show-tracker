'use client'

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Info } from 'lucide-react'
import { closesWithBack } from '@/lib/back-closes'

/**
 * A small information button that opens a short note beside it. A tap or click opens it, so it works on a phone (a hover tooltip
 * does not); Escape or a press outside closes it, and the note is tied to the button with aria-expanded and aria-controls.
 */
export function InfoPopover({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const root = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      root.current?.querySelector('button')?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <span ref={root} className="info-popover">
      <button type="button" className="info-popover-button" aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((value) => !value)}>
        <Info aria-hidden="true" />
      </button>
      {open && <span ref={closesWithBack} id={id} role="note" className="info-popover-panel">{children}</span>}
    </span>
  )
}
