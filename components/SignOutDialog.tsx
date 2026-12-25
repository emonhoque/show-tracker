'use client'

import type { ComponentProps } from 'react'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'

/**
 * The confirmation before signing out (FT-0354). It says what will happen: this device only. With unsaved Settings text it is the
 * "discard changes" question instead, so a member is never asked twice.
 */
export function SignOutDialog({ open, onOpenChange, onConfirm, loading, error, unsaved = false, onCloseAutoFocus }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  loading: boolean
  error?: string
  unsaved?: boolean
  onCloseAutoFocus?: ComponentProps<typeof ConfirmDialog>['onCloseAutoFocus']
}) {
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      tone="default"
      title={unsaved ? 'Discard changes and sign out?' : 'Sign out of this device?'}
      description={unsaved
        ? 'Your profile has changes that are not saved. You will be signed out on this device only; your other devices stay signed in.'
        : 'You will be signed out on this device only. Your other devices stay signed in.'}
      confirmLabel={unsaved ? 'Discard changes and sign out' : 'Sign out'}
      loadingLabel="Signing out…"
      cancelLabel={unsaved ? 'Keep editing' : 'Cancel'}
      loading={loading}
      error={error}
      onCloseAutoFocus={onCloseAutoFocus}
      onConfirm={onConfirm}
    />
  )
}
