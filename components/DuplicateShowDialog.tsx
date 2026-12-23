'use client'

import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { formatUserTime } from '@/lib/time'
import type { Show } from '@/lib/types'

/** Duplicate adds a second, separate show that every member sees, so it asks first (FT-0370). */
export function DuplicateShowDialog({ open, onOpenChange, show, onConfirm, loading, error }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  show: Show
  onConfirm: () => void
  loading: boolean
  error?: string
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      tone="default"
      title="Add a copy of this show?"
      description={
        <>
          Everyone will see a second <strong>&ldquo;{show.title}&rdquo;</strong> on {formatUserTime(show.date_time, '', show.venue_time_zone)}, with the same venue and lineup. Answers, tickets and expenses are not copied. You can then edit the copy.
        </>
      }
      confirmLabel="Add copy"
      loadingLabel="Adding…"
      loading={loading}
      error={error}
      onConfirm={onConfirm}
    />
  )
}
