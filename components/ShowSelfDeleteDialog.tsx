'use client'

import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { SELF_DELETE_MESSAGES, SELF_DELETE_WINDOW_MINUTES } from '@/lib/show-self-delete'

// FT-0058: what the member who added a show sees when they choose Delete. Either a confirmation (the show goes to the recycling
// bin, where only an administrator can bring it back) or, when another member has since added their own information, a short
// explanation. It never says what was added or by whom. The server decides again when the member confirms.

export function ShowSelfDeleteDialog({ open, onOpenChange, showTitle, blocked, onConfirm, loading = false, onCloseAutoFocus }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  showTitle: string
  /** Another member has added their own information: explain instead of offering the deletion. */
  blocked: boolean
  onConfirm: () => void
  loading?: boolean
  onCloseAutoFocus?: (event: Event) => void
}) {
  if (blocked) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent size="confirm">
          <DialogHeader>
            <DialogTitle>This show can no longer be deleted by you</DialogTitle>
            <DialogDescription>
              <strong>&ldquo;{showTitle}&rdquo;</strong>: {SELF_DELETE_MESSAGES.others_have_data} Ask an administrator if it should go.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => onOpenChange(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Delete this show?"
      description={
        <>
          <strong>&ldquo;{showTitle}&rdquo;</strong> will be removed for everyone right away. You can delete a show you added for {SELF_DELETE_WINDOW_MINUTES} minutes
          after adding it, as long as nobody else has added anything to it. It is kept in the recycling bin, and only an administrator can restore it.
        </>
      }
      confirmLabel="Delete show"
      loadingLabel="Deleting…"
      loading={loading}
      onConfirm={onConfirm}
      onCloseAutoFocus={onCloseAutoFocus}
    />
  )
}
