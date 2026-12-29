'use client'

// Edit, delete and add-merch for a show: the three dialogs and the calls behind them, shared by the Shows list,
// the dedicated show page and the series page so none of them re-implements show management (DEC-130). The host
// supplies what to refresh afterwards. Authorization: any member edits; administrators see Delete, and so does the member who
// added a show during its first 60 minutes (FT-0058). The route and the database enforce both.

import { useRef, useState, type ReactNode } from 'react'
import { AddMerchModal } from '@/components/AddMerchModal'
import { FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog'
import { ShowSelfDeleteDialog } from '@/components/ShowSelfDeleteDialog'
import { EditShowDialog, ShowStatusDialog, useShowFormsReady } from '@/components/ShowForms'
import { useToast } from '@/components/ui/toast'
import { hasShowStarted } from '@/lib/attendance'
import { useFocusAfterShowRemoval } from '@/lib/hooks/use-focus-after-show-removal'
import { useOnceOpen } from '@/lib/hooks/use-once-open'
import { SELF_DELETE_MESSAGES, isSelfDeleteRefusal, type SelfDeleteRefusal } from '@/lib/show-self-delete'
import type { StatusShow } from '@/lib/show-editor/status-actions'
import type { Show } from '@/lib/types'

export interface ShowManagement {
  editShow: (show: Show) => void
  /** Pass the whole show where there is one: the member who added it is offered the creator's deletion from its `selfDelete`. */
  requestDelete: (show: Pick<Show, 'id' | 'title'> & Partial<Pick<Show, 'selfDelete'>>) => void
  addMerch: (show: Show) => void
  /** Administrators: postpone, cancel, reschedule or restore a show (FT-0293). */
  changeStatus: (show: StatusShow) => void
  /** Render once, anywhere in the page. */
  dialogs: ReactNode
}

export function useShowManagement({ onChanged, onDeleted, mayRecycle = false, mayGroup = false }: {
  /** A show was edited: the host reloads what it shows. */
  onChanged: () => void
  /** A show was deleted. Defaults to `onChanged`. */
  onDeleted?: (showId: string) => void
  /** Whoever may recycle any show keeps that wording and path even for a show they added. */
  mayRecycle?: boolean
  /** Whoever may change which group an existing show is in. */
  mayGroup?: boolean
}): ShowManagement {
  const { showToast } = useToast()
  const [editing, setEditing] = useState<Show | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  /** Each opening is a new form, so nothing left unsaved in an earlier one survives it. */
  const [editSession, setEditSession] = useState(0)
  /** The latest request to edit, so a slower, earlier one never opens over it. */
  const editRequest = useRef(0)
  const [deleting, setDeleting] = useState<(Pick<Show, 'id' | 'title'> & Partial<Pick<Show, 'selfDelete'>>) | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  /** Set at once on the first press, so a second press before the screen updates cannot send a second request. */
  const deleteInFlight = useRef(false)
  /** Which dialog the last Delete opened; kept after it closes so the dialog does not change its content while it fades out. */
  const [deleteMode, setDeleteMode] = useState<'admin' | 'creator' | 'blocked'>('admin')
  const [merch, setMerch] = useState<Show | null>(null)
  /** Each opening is a new dialog, on the show as it was then. */
  const [status, setStatus] = useState<{ show: StatusShow; open: boolean; session: number } | null>(null)
  const focusAfter = useFocusAfterShowRemoval()
  const editMounted = useOnceOpen(editOpen)
  useShowFormsReady()

  // The editor starts from the show as it is saved now: the host's copy can predate another member's change, or a
  // lineup this member reloaded after a conflict and then cancelled.
  const editShow = async (show: Show) => {
    const request = ++editRequest.current
    // The dialog opens at once and waits for the show, so the press is answered on a slow connection too.
    setEditing(null)
    setEditSession(request)
    setEditOpen(true)
    let saved: Show | null = null
    try {
      const response = await fetch(`/api/shows/${show.id}`, { cache: 'no-store' })
      if (response.ok) saved = await response.json() as Show
    } catch (error) {
      console.error('Error loading show:', error)
    }
    if (request !== editRequest.current) return
    if (!saved) {
      setEditOpen(false)
      showToast({ title: 'Could not open the show', description: 'Check your connection and try again.', type: 'error', duration: 5000 })
      return
    }
    setEditing(saved)
  }

  const byCreator = deleteMode !== 'admin'

  const requestDelete = (show: NonNullable<typeof deleting>) => {
    setDeleteMode(mayRecycle || !show.selfDelete ? 'admin' : show.selfDelete.blocked ? 'blocked' : 'creator')
    setDeleting(show)
  }

  const confirmDelete = async () => {
    if (!deleting || deleteInFlight.current) return
    deleteInFlight.current = true
    setDeleteBusy(true)
    try {
      const response = await fetch(`/api/shows/${deleting.id}`, { method: 'DELETE' })
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        // A refusal by the creator's rule (the time passed, or another member added something since the page loaded) means the page is
        // out of date: say so, close the dialog and read the show again so the control goes away.
        if (byCreator && isSelfDeleteRefusal(errorData.reason)) {
          showToast({ title: 'This show was not deleted', description: typeof errorData.error === 'string' ? errorData.error : SELF_DELETE_MESSAGES[errorData.reason as SelfDeleteRefusal], type: 'error', duration: 8000 })
          setDeleting(null)
          onChanged()
          return
        }
        showToast({ title: byCreator ? 'Could not delete the show' : 'Could not move the show', description: errorData.error || 'Could not delete show', type: 'error', duration: 5000 })
        return
      }
      showToast(byCreator
        ? { title: 'Show deleted', description: 'It is kept in the recycling bin, where an administrator can restore it.', type: 'success', duration: 5000 }
        : { title: 'Moved to the recycling bin', description: 'You can restore it from Settings → Administration → Shows → Recycling bin.', type: 'success', duration: 5000 })
      const id = deleting.id
      focusAfter.removed(id)
      setDeleting(null)
      if (onDeleted) onDeleted(id)
      else onChanged()
    } catch (error) {
      console.error('Error deleting show:', error)
      showToast({ title: byCreator ? 'Could not delete the show' : 'Could not move the show', description: 'Could not delete show', type: 'error', duration: 5000 })
    } finally {
      deleteInFlight.current = false
      setDeleteBusy(false)
    }
  }

  // Pre-fill with the headliner (or first artist) when adding merchandise from a show.
  const headliner = merch?.show_artists?.find(artist => artist.position === 'Headliner') || merch?.show_artists?.[0]

  const dialogs = (
    <>
      {editMounted && <EditShowDialog
        key={editSession}
        open={editOpen}
        onOpenChange={(open) => {
          // Closed while it still waits: the late answer is not wanted any more.
          if (!open) editRequest.current++
          setEditOpen(open)
        }}
        show={editing}
        mayGroup={mayGroup}
        onShowUpdated={() => {
          showToast({ title: 'Show updated', type: 'success', duration: 4000 })
          setEditOpen(false)
          onChanged()
        }}
        isPast={editing ? hasShowStarted(editing.date_time) : false}
      />}
      {byCreator ? (
        <ShowSelfDeleteDialog
          open={deleting !== null}
          onOpenChange={(open) => { if (!open) setDeleting(null) }}
          showTitle={deleting?.title ?? ''}
          blocked={deleteMode === 'blocked'}
          loading={deleteBusy}
          onConfirm={confirmDelete}
          onCloseAutoFocus={focusAfter.onCloseAutoFocus}
        />
      ) : (
        <DeleteConfirmDialog
          open={deleting !== null}
          onOpenChange={(open) => { if (!open) setDeleting(null) }}
          showTitle={deleting?.title ?? ''}
          loading={deleteBusy}
          onConfirm={confirmDelete}
          onCloseAutoFocus={focusAfter.onCloseAutoFocus}
        />
      )}
      {status && (
        <ShowStatusDialog key={status.session} show={status.show} open={status.open}
          onOpenChange={(open) => setStatus((current) => current && { ...current, open })}
          onSaved={(done) => { showToast({ title: done, description: `“${status.show.title}”`, type: 'success', duration: 5000 }); onChanged() }} />
      )}
      <FinancialPrivacyProvider>
        <AddMerchModal
          open={merch !== null}
          onOpenChange={(open) => { if (!open) setMerch(null) }}
          onItemAdded={() => setMerch(null)}
          prefillShowId={merch?.id}
          prefillShowTitle={merch?.title}
          prefillArtist={headliner?.artist || undefined}
          prefillArtistSpotifyId={headliner?.spotify_id || undefined}
        />
      </FinancialPrivacyProvider>
    </>
  )

  return {
    editShow: (show) => void editShow(show),
    requestDelete,
    addMerch: setMerch,
    changeStatus: (show) => setStatus((current) => ({ show, open: true, session: (current?.session ?? 0) + 1 })),
    dialogs,
  }
}
