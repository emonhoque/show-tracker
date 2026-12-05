'use client'

// Edit, delete and add-merch for a show: the three dialogs and the calls behind them, shared by the Shows list,
// the dedicated show page and the series page so none of them re-implements show management (DEC-130). The host
// supplies what to refresh afterwards. Authorization is unchanged: any member edits, only administrators see
// Delete (and the route and database enforce it).

import { useState, type ReactNode } from 'react'
import { AddMerchModal } from '@/components/AddMerchModal'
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
  const [deleting, setDeleting] = useState<Pick<Show, 'id' | 'title'> | null>(null)
  const [merch, setMerch] = useState<Show | null>(null)

  const confirmDelete = async () => {
    if (!deleting) return
    try {
      const response = await fetch(`/api/shows/${deleting.id}`, { method: 'DELETE' })
      if (!response.ok) {
        const errorData = await response.json()
        showToast({ title: 'Delete Failed', description: errorData.error || 'Failed to delete show', type: 'error', duration: 5000 })
        return
      }
      showToast({ title: 'Show Deleted', description: 'The show has been deleted successfully!', type: 'success', duration: 4000 })
      const id = deleting.id
      setDeleting(null)
      if (onDeleted) onDeleted(id)
      else onChanged()
    } catch (error) {
      console.error('Error deleting show:', error)
      showToast({ title: 'Delete Failed', description: 'Failed to delete show', type: 'error', duration: 5000 })
    }
  }

  // Pre-fill with the headliner (or first artist) when adding merchandise from a show.
  const headliner = merch?.show_artists?.find(artist => artist.position === 'Headliner') || merch?.show_artists?.[0]

  const dialogs = (
    <>
      <EditShowModal
        open={editOpen}
        onOpenChange={setEditOpen}
        show={editing}
        onShowUpdated={() => {
          showToast({ title: 'Show Updated', description: 'Your show has been updated successfully!', type: 'success', duration: 4000 })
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
      <AddMerchModal
        open={merch !== null}
        onOpenChange={(open) => { if (!open) setMerch(null) }}
        onItemAdded={() => setMerch(null)}
        prefillShowId={merch?.id}
        prefillShowTitle={merch?.title}
        prefillArtist={headliner?.artist || undefined}
        prefillArtistSpotifyId={headliner?.spotify_id || undefined}
      />
    </>
  )

  return {
    editShow: (show) => { setEditing(show); setEditOpen(true) },
    requestDelete: setDeleting,
    addMerch: setMerch,
    dialogs,
  }
}
