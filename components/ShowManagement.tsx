'use client'

// Edit, delete and add-merch for a show: the three dialogs and the calls behind them, shared by the Shows list,
// the dedicated show page and the series page so none of them re-implements show management (DEC-130). The host
// supplies what to refresh afterwards. Authorization is unchanged: any member edits, only administrators see
// Delete (and the route and database enforce it).

import { useRef, useState, type ReactNode } from 'react'
import { AddMerchModal } from '@/components/AddMerchModal'
import { FinancialPrivacyProvider } from '@/components/FinancialPrivacy'
import { DeleteConfirmDialog } from '@/components/DeleteConfirmDialog'
import { EditShowModal } from '@/components/EditShowModal'
import { useToast } from '@/components/ui/toast'
import { hasShowStarted } from '@/lib/attendance'
import type { Show } from '@/lib/types'

export interface ShowManagement {
  editShow: (show: Show) => void
  requestDelete: (show: Pick<Show, 'id' | 'title'>) => void
  addMerch: (show: Show) => void
  /** Render once, anywhere in the page. */
  dialogs: ReactNode
}

export function useShowManagement({ onChanged, onDeleted }: {
  /** A show was edited: the host reloads what it shows. */
  onChanged: () => void
  /** A show was deleted. Defaults to `onChanged`. */
  onDeleted?: (showId: string) => void
}): ShowManagement {
  const { showToast } = useToast()
  const [editing, setEditing] = useState<Show | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  /** Each opening is a new form, so nothing left unsaved in an earlier one survives it. */
  const [editSession, setEditSession] = useState(0)
  /** The latest request to edit, so a slower, earlier one never opens over it. */
  const editRequest = useRef(0)
  const [deleting, setDeleting] = useState<Pick<Show, 'id' | 'title'> | null>(null)
  const [merch, setMerch] = useState<Show | null>(null)

  // The editor starts from the show as it is saved now: the host's copy can predate another member's change, or a
  // lineup this member reloaded after a conflict and then cancelled.
  const editShow = async (show: Show) => {
    const request = ++editRequest.current
    let saved: Show | null = null
    try {
      const response = await fetch(`/api/shows/${show.id}`, { cache: 'no-store' })
      if (response.ok) saved = await response.json() as Show
    } catch (error) {
      console.error('Error loading show:', error)
    }
    if (request !== editRequest.current) return
    if (!saved) {
      showToast({ title: 'Could not open the show', description: 'Check your connection and try again.', type: 'error', duration: 5000 })
      return
    }
    setEditing(saved)
    setEditSession(request)
    setEditOpen(true)
  }

  const confirmDelete = async () => {
    if (!deleting) return
    try {
      const response = await fetch(`/api/shows/${deleting.id}`, { method: 'DELETE' })
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        showToast({ title: 'Could not move the show', description: errorData.error || 'Could not delete show', type: 'error', duration: 5000 })
        return
      }
      showToast({ title: 'Moved to the recycling bin', description: 'You can restore it from Settings → Administration → Recycling bin.', type: 'success', duration: 5000 })
      const id = deleting.id
      setDeleting(null)
      if (onDeleted) onDeleted(id)
      else onChanged()
    } catch (error) {
      console.error('Error deleting show:', error)
      showToast({ title: 'Could not move the show', description: 'Could not delete show', type: 'error', duration: 5000 })
    }
  }

  // Pre-fill with the headliner (or first artist) when adding merchandise from a show.
  const headliner = merch?.show_artists?.find(artist => artist.position === 'Headliner') || merch?.show_artists?.[0]

  const dialogs = (
    <>
      <EditShowModal
        key={editSession}
        open={editOpen}
        onOpenChange={setEditOpen}
        show={editing}
        onShowUpdated={() => {
          showToast({ title: 'Show updated', type: 'success', duration: 4000 })
          setEditOpen(false)
          setEditing(null)
          onChanged()
        }}
        isPast={editing ? hasShowStarted(editing.date_time) : false}
      />
      <DeleteConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => { if (!open) setDeleting(null) }}
        showTitle={deleting?.title ?? ''}
        onConfirm={confirmDelete}
      />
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
    requestDelete: setDeleting,
    addMerch: setMerch,
    dialogs,
  }
}
