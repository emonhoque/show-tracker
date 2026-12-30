"use client"

import * as React from "react"
import { AlertTriangle } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useUnsavedWork } from "@/lib/hooks/use-unsaved-work"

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
    <Dialog open={open} onOpenChange={(next) => { if (!loading) onOpenChange(next) }}>
      <DialogContent
        size="confirm"
        busy={loading}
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
        <DialogFooter error={error}>
          <Button
            type="button"
            variant="outline"
            ref={cancelRef}
            onClick={() => onOpenChange(false)}
            disabled={loading}
          >
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === "destructive" ? "destructive" : "default"}
            onClick={onConfirm}
            loading={loading}
          >
            {loading && loadingLabel ? loadingLabel : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export type DiscardSubject =
  | "show"
  | "item"
  | "artist"
  | "venue"
  | "group"
  | "ticket"
  | "presale"
  | "profile"
  | "badge"
  | "goal"
  | "schedule"
  | "entry"
  | "information"
  | "guide"
  | "timetable"
  | "list"

/**
 * Shared confirmation shown when closing a modified Edit dialog.
 * "Keep editing" restores focus inside the form; "Discard" lets the parent
 * dialog return focus to its original page trigger.
 */
function DiscardConfirmDialog({
  open,
  onOpenChange,
  subject,
  extra,
  unsaved = false,
  onDiscard,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  subject: DiscardSubject
  extra?: string
  /** Whether the editor this belongs to has something unsaved now, so that a sign-out, in any tab, asks first. */
  unsaved?: boolean
  onDiscard: () => void
}) {
  useUnsavedWork(unsaved)
  const discarding = React.useRef(false)
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) discarding.current = false
        onOpenChange(next)
      }}
      title="Discard changes?"
      description={
        extra ? (
          <>
            Your changes to this {subject} have not been saved.{" "}
            <span className="mt-1 block">{extra}</span>
          </>
        ) : (
          `Your changes to this ${subject} have not been saved.`
        )
      }
      cancelLabel="Keep editing"
      confirmLabel="Discard"
      tone="destructive"
      onConfirm={() => {
        discarding.current = true
        onOpenChange(false)
        onDiscard()
      }}
      onCloseAutoFocus={(event) => {
        if (discarding.current) {
          discarding.current = false
          event.preventDefault()
        }
      }}
    />
  )
}

export { ConfirmDialog, DiscardConfirmDialog }
