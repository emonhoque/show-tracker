'use client'

import { ConfirmDialog } from '@/components/ui/confirm-dialog'

interface DeleteMerchDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  itemName: string
  onConfirm: () => void
  loading?: boolean
  onCloseAutoFocus?: (event: Event) => void
}

export function DeleteMerchDialog({ open, onOpenChange, itemName, onConfirm, loading = false, onCloseAutoFocus }: DeleteMerchDialogProps) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Delete item?"
      description={
        <>
          <strong>&ldquo;{itemName}&rdquo;</strong> will be deleted. This cannot be undone.
        </>
      }
      confirmLabel="Delete item"
      loadingLabel="Deleting…"
      loading={loading}
      onConfirm={onConfirm}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
