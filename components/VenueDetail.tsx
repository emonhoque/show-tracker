'use client'

// The venue page (/venues/[uuid], Phase 6, DEC-137): name, city, optional address and artwork, an Open in Maps link (a
// Google Maps search URL built from the venue's own text; no embedded map, geocoding or key), community and personal
// statistics, and the upcoming and past shows at the venue. Any member edits a venue; deleting is administrator-only
// and only when no show uses it (decided by the database). There is no venue directory.

import { useState } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { ExternalLink, MapPin, Pencil, Trash2 } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import { VenueEditDialog } from '@/components/EntityDialogs'
import {
  EntityError, EntityLoading, EntityMissing, EntityPageFrame, EntityShowSections, EntityStats, useEntityPage,
  type EntityStatsPayload, type LoadedShow,
} from '@/components/EntityPage'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { isTrustedArtworkUrl, type VenueIdentity } from '@/lib/entities'
import { mapsSearchUrl } from '@/lib/maps'

interface VenuePayload { venue: VenueIdentity; stats: EntityStatsPayload; shows: LoadedShow[] }

export function VenueDetail({ venueId }: { venueId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const { showToast } = useToast()
  const { profile, loadFailed, retry: retryProfile } = useOwnProfile<{ is_admin: boolean }>({ noCache: true })
  const page = useEntityPage<VenuePayload>(`/api/venues/${venueId}?view=page`)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  if (loadFailed) return <ProfileLoadError onRetry={retryProfile} />

  const deleteVenue = async () => {
    setDeleteError('')
    setDeleteBusy(true)
    try {
      const response = await fetch(`/api/venues/${venueId}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not delete the venue')
      showToast({ title: 'Venue deleted', description: 'No show used this venue.', type: 'success', duration: 4000 })
      router.replace('/shows')
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : 'Could not delete the venue')
    } finally {
      setDeleteBusy(false)
    }
  }

  const { state } = page
  let content
  let dialogs = null
  if (!mounted || state.phase === 'loading') content = <EntityLoading label="Loading venue" />
  else if (state.phase === 'missing') content = <EntityMissing icon={MapPin} noun="venue" />
  else if (state.phase === 'error') content = <EntityError noun="venue" onRetry={page.retry} />
  else {
    const { venue, stats, shows } = state.data
    content = (
      <>
        <header className="entity-header">
          {venue.image_url && isTrustedArtworkUrl(venue.image_url) ? (
            <Image src={venue.image_url} alt="" width={112} height={112} className="entity-art" />
          ) : (
            <div className="entity-art" aria-hidden="true"><MapPin className="size-8" /></div>
          )}
          <div className="min-w-0">
            <p className="entity-kind">Venue</p>
            <h1 className="series-title">{venue.name}</h1>
            <p className="series-facts">{[venue.address, venue.city].filter(Boolean).join(' · ')}</p>
          </div>
        </header>
        <div className="series-actions" role="group" aria-label="Venue actions">
          <ActionButton asChild>
            <a href={mapsSearchUrl(venue)} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" />Open in Maps<span className="sr-only"> (opens Google Maps in a new tab)</span>
            </a>
          </ActionButton>
          <ActionButton type="button" onClick={() => setEditing(true)}><Pencil aria-hidden="true" />Edit venue</ActionButton>
          {profile?.is_admin && (
            <ActionButton type="button" variant="outline" className="text-danger hover:bg-danger/10" onClick={() => { setDeleteError(''); setDeleting(true) }}>
              <Trash2 aria-hidden="true" />Delete venue
            </ActionButton>
          )}
        </div>

        <EntityStats stats={stats} />

        <EntityShowSections shows={shows} isAdmin={profile?.is_admin ?? false}
          patchShow={page.patchShow} refreshAttendance={page.refreshAttendance} onChanged={page.reload}
          emptyText="No shows are linked to this venue yet." />
      </>
    )
    dialogs = (
      <>
        <VenueEditDialog open={editing} onOpenChange={setEditing} value={venue}
          onSaved={(saved) => {
            page.setData((data) => ({ ...data, venue: saved }))
            showToast({ title: 'Venue saved', description: `“${saved.name}” was updated.`, type: 'success', duration: 3000 })
          }} />
        <ConfirmDialog open={deleting} onOpenChange={setDeleting}
          title="Delete this venue?"
          description={`“${venue.name}” can be deleted only when no show uses it.`}
          confirmLabel="Delete venue" loadingLabel="Deleting…" loading={deleteBusy} error={deleteError}
          onConfirm={() => void deleteVenue()} />
      </>
    )
  }

  return <EntityPageFrame dialogs={dialogs} onRefresh={page.reload}>{content}</EntityPageFrame>
}
