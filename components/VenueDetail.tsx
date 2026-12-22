'use client'

// The venue page (/venues/[uuid], Phase 6, DEC-137; refreshed in MAINT-13B): name, city, optional address and
// artwork/monogram, Open in Maps link, edit/delete actions, community and personal figures, and upcoming/past shows.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ExternalLink, MapPin, Pencil, Share2, Trash2 } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/copy-button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import { EntityActions } from '@/components/detail/EntityActions'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { VenueEditDialog } from '@/components/EntityDialogs'
import {
  EntityError, EntityFigures, EntityLoading, EntityMissing, EntityPageFrame, EntityShowSections, I_WENT, useEntityPage,
  type EntityStatsPayload, type LoadedShow,
} from '@/components/EntityPage'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { isTrustedArtworkUrl, type VenueIdentity } from '@/lib/entities'
import { mapsSearchUrl, placeText } from '@/lib/maps'
import { placeLabel } from '@/lib/place-label'
import { recentOf, useRecordRecentlyViewed } from '@/components/search/RecentlyViewed'
import { useShareLink } from '@/lib/hooks/use-share-link'
import { venuePath } from '@/lib/entities'

interface VenuePayload { venue: VenueIdentity; stats: EntityStatsPayload; shows: LoadedShow[] }

export function VenueDetail({ venueId }: { venueId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const { showToast } = useToast()
  const share = useShareLink()
  const { profile, loadFailed, retry: retryProfile } = useAdminStatus()
  const page = useEntityPage<VenuePayload>(`/api/venues/${venueId}?view=page`)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useRecordRecentlyViewed(page.state.phase === 'ready' ? recentOf.venue(page.state.data.venue) : null)

  if (loadFailed) return <ProfileLoadError page="This venue" onRetry={retryProfile} />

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
    const trustedArt = venue.image_url && isTrustedArtworkUrl(venue.image_url) ? venue.image_url : null

    content = (
      <>
        <EntityHeader
          variant="venue"
          art={<EntityArt src={trustedArt} name={venue.name} shape="square" />}
          title={venue.name}
          accentSrc={trustedArt}
          accentSeed={venue.id}
          meta={<span>Venue · {placeLabel(venue)}</span>}
          description={venue.address}
          actions={(
            <EntityActions
              label="Venue actions"
              primary={(
                <>
                  <ActionButton asChild>
                    <a href={mapsSearchUrl(venue)} target="_blank" rel="noopener noreferrer">
                      <ExternalLink aria-hidden="true" />Open in Maps
                      <span className="sr-only"> (opens Google Maps in a new tab)</span>
                    </a>
                  </ActionButton>
                  {!!venue.address && <CopyButton what="Address" text={placeText(venue)} variant="outline">Copy address</CopyButton>}
                </>
              )}
              menu={[
                { label: 'Share venue', icon: <Share2 aria-hidden="true" />, onSelect: () => void share({ title: venue.name, text: `${venue.name} · ${placeLabel(venue)}`, path: venuePath(venue) }) },
                { label: 'Edit venue', icon: <Pencil aria-hidden="true" />, onSelect: () => setEditing(true) },
                profile?.is_admin && {
                  label: 'Delete venue',
                  icon: <Trash2 aria-hidden="true" />,
                  danger: true,
                  onSelect: () => { setDeleteError(''); setDeleting(true) },
                },
              ]}
            />
          )}
          figures={<EntityFigures stats={stats} />}
        />

        <EntityShowSections
          shows={shows}
          isAdmin={profile?.is_admin ?? false}
          patchShow={page.patchShow}
          onChanged={page.reload}
          emptyText="No shows are linked to this venue yet."
          personal={I_WENT}
        />
      </>
    )
    dialogs = (
      <>
        <VenueEditDialog open={editing} onOpenChange={setEditing} value={venue}
          onSaved={(saved) => {
            // The shows below write their place from the same record, so they follow a changed region or country at once.
            const venue_place = { region: saved.region ?? null, country: saved.country ?? null }
            page.setData((data) => ({ ...data, venue: saved, shows: data.shows.map((show) => ({ ...show, venue_place })) }))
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

  return <EntityPageFrame memory={page.memory} dialogs={dialogs} onRefresh={page.reload}>{content}</EntityPageFrame>
}
