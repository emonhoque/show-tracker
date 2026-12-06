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
      title="Delete show?"
      description={
        <>
          <strong>&ldquo;{showTitle}&rdquo;</strong> and all of its RSVPs will be deleted. This cannot be undone.
        </>
      }
      confirmLabel="Delete show"
      loadingLabel="Deleting…"
      loading={loading}
      onConfirm={onConfirm}
    />
  )
}
