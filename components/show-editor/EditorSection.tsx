'use client'

import { useId, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { DialogSection } from '@/components/ui/dialog'

/** A section of the show form that most shows do not need: closed until it is opened, holds something, or has a problem. */
export function EditorSection({ title, status, open, onOpenChange, children }: {
  title: string
  /** Said while it is closed, so nothing typed inside is forgotten. */
  status?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  const panel = useId()
  return (
    <DialogSection className="show-editor-optional">
      <h3>
        <button type="button" className="show-editor-toggle" aria-expanded={open} aria-controls={panel} onClick={() => onOpenChange(!open)}>
          <span>{title}</span>
          {status && !open && <span className="show-editor-status">{status}</span>}
          <ChevronDown aria-hidden="true" data-open={open ? '' : undefined} />
        </button>
      </h3>
      <div id={panel} hidden={!open}>{children}</div>
    </DialogSection>
  )
}
