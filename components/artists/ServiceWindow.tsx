'use client'

// DR-493: one window at a time. A streaming service's panel is either the content of its own dialog (opened from a list row) or
// a step inside a dialog that is already open (Streaming profiles, Edit artist), with a way back.

import { ArrowLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'

export function ServiceHeader({ title, artistName, onBack }: { title: string; artistName: string; onBack?: () => void }) {
  return (
    <DialogHeader>
      <div className="flex items-start gap-1 text-left">
        {onBack && (
          <Button type="button" variant="ghost" size="icon" className="-ms-2 -mt-2 flex-none" aria-label="Back to streaming profiles" autoFocus onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{artistName}</DialogDescription>
        </div>
      </div>
    </DialogHeader>
  )
}

export interface ServicePanelProps<T, R> {
  artist: T
  /** Called with the updated artist and a sentence describing what changed. */
  onDone: (artist: R, message: string) => void
  /** Leaves this service: closes its own dialog, or goes back to the list. */
  onClose: () => void
  /** true when it is a step inside another dialog. */
  stepped?: boolean
  /** A link to begin with: what a correction proposes. */
  proposed?: string | null
  /** Tells the surrounding dialog that a save is running, so it cannot be dismissed. */
  onBusy?: (busy: boolean) => void
}
