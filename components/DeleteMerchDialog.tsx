'use client'

import { ConfirmDialog } from '@/components/ui/confirm-dialog'

interface DeleteMerchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  itemName: string
  onConfirm: () => void
  loading?: boolean
}

export function DeleteMerchDialog({ open, onOpenChange, itemName, onConfirm, loading = false }: DeleteMerchDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Delete Item"
      description={
        <>
          Are you sure you want to delete <strong>&ldquo;{itemName}&rdquo;</strong>? This action cannot be undone.
        </>
      }
      confirmLabel="Delete Item"
      loadingLabel="Deleting..."
      loading={loading}
      onConfirm={onConfirm}
    />
  )
}
