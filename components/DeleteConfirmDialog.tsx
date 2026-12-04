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
      title="Delete Show"
      description={
        <>
          Are you sure you want to delete <strong>&ldquo;{showTitle}&rdquo;</strong>? This action cannot be undone
          and will also delete all RSVPs for this show.
        </>
      }
      confirmLabel="Delete Show"
      loadingLabel="Deleting..."
      loading={loading}
      onConfirm={onConfirm}
    />
  )
}
