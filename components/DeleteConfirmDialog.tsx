'use client'

import { ConfirmDialog } from '@/components/ui/confirm-dialog'

interface DeleteConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  showTitle: string
  onConfirm: () => void
  loading?: boolean
}

export function DeleteConfirmDialog({ open, onOpenChange, showTitle, onConfirm, loading = false }: DeleteConfirmDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Move show to the recycling bin?"
      description={
        <>
          <strong>&ldquo;{showTitle}&rdquo;</strong> is hidden from every member right away. Its RSVPs, attendance, tickets and expenses are kept, and you can restore it from the recycling bin.
        </>
      }
      confirmLabel="Move to recycling bin"
      loadingLabel="Moving…"
      loading={loading}
      onConfirm={onConfirm}
    />
  )
}
