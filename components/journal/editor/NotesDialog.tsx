'use client'

import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/input'
import { LIMITS } from '@/lib/journal/document'

/** The words on the back of a card. In the editor they are part of the draft and need no button to keep them. */
export function NotesDialog({ open, value, onChange, onClose, actions, error }: {
  open: boolean; value: string; onChange: (value: string) => void; onClose: () => void
  /** Instead of the one button that closes it. */
  actions?: ReactNode
  error?: string
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>On the back</DialogTitle>
          <DialogDescription>Longer thoughts about this night. Only you can read them.</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Textarea aria-label="Your words on the back" className="min-h-60" maxLength={LIMITS.notes} value={value} placeholder="Who you went with, what they played, what you want to remember" onChange={(event) => onChange(event.target.value)} />
        </DialogBody>
        <DialogFooter error={error}>{actions ?? <Button onClick={onClose}>Close</Button>}</DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
