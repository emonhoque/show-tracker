"use client"

import * as React from "react"
import { AlertTriangle } from "lucide-react"

import { Alert } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/**
 * The canonical confirmation dialog: title with a warning icon, a short
 * consequence statement, and Cancel + confirm actions. Destructive confirms
 * use the destructive button; Cancel receives initial focus so a stray Enter
 * cannot delete anything. Built on the shared Dialog (Radix: focus trap,
 * Escape, focus return).
 */
function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  loadingLabel,
  cancelLabel = "Cancel",
  tone = "destructive",
  loading = false,
  error,
  onConfirm,
  onCloseAutoFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: React.ReactNode
  confirmLabel: string
  /** Replaces the confirm label while `loading` (e.g. "Deleting..."). */
  loadingLabel?: string
  cancelLabel?: string
  tone?: "destructive" | "default"
  loading?: boolean
  /** An operation error stays next to its confirmation so the user can retry. */
  error?: string
  onConfirm: () => void
  /** Restore focus when the invoking action is outside the dialog or its record was removed. */
  onCloseAutoFocus?: React.ComponentProps<typeof DialogContent>["onCloseAutoFocus"]
}) {
  const cancelRef = React.useRef<HTMLButtonElement>(null)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] w-[95vw] max-w-md overflow-y-auto"
        onCloseAutoFocus={onCloseAutoFocus}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          cancelRef.current?.focus()
        }}
      >
        <DialogHeader>
          <div className="flex items-center gap-2">
            {tone === "destructive" && <AlertTriangle aria-hidden="true" className="size-5 shrink-0 text-danger" />}
            <DialogTitle>{title}</DialogTitle>
          </div>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error && <Alert tone="danger">{error}</Alert>}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            ref={cancelRef}
            onClick={() => onOpenChange(false)}
            disabled={loading}
            className="w-full sm:w-auto"
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === "destructive" ? "destructive" : "default"}
            onClick={onConfirm}
            loading={loading}
            className="w-full sm:w-auto"
          >
            {loading && loadingLabel ? loadingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export { ConfirmDialog }
