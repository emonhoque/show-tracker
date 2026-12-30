'use client'

// The venue page (/venues/[uuid], Phase 6, DEC-137; redesigned in FT-0377): a compact header with the venue's picture or the viewer's
// Passport stamp, its address and actions, the viewer's own visits in one sentence with their first, latest and next show, upcoming
// shows, community facts, the artists they saw here, and past shows.

import { useState } from 'react'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { ExternalLink, MapPin, Navigation, Pencil, Share2, Trash2 } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { CopyButton } from '@/components/ui/copy-button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import { EntityActions } from '@/components/detail/EntityActions'
import { ArtistsSeenHere } from '@/components/detail/ArtistsSeenHere'
import { CommunityFacts } from '@/components/detail/CommunityFacts'
import { EntityHeader } from '@/components/detail/EntityHeader'
import { PAST_SHOWS_ID, PersonalHistory } from '@/components/detail/PersonalHistory'
import { VenueArt } from '@/components/detail/VenueArt'
import { useAvailable } from '@/components/features/FeatureVisibility'
import { CorrectionDialog, reportItem } from '@/components/corrections/ReportCorrection'
import { VenueEditDialog } from '@/components/EntityDialogs'
import { mayWith, profileAccess } from '@/lib/permissions'
import { useLinkServices } from '@/components/links/LinkServices'
import { VenueWays } from '@/components/venue/VenueWays'
import {
  EntityError, EntityLoading, EntityMissing, EntityPageFrame, EntityShowSections, I_WENT, useEntityPage,
  type EntityStatsPayload, type LoadedShow,
} from '@/components/EntityPage'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { failureText } from '@/lib/failure-text'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { useOpensDrawn } from '@/lib/page-answers'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { isTrustedArtworkUrl, type VenueIdentity } from '@/lib/entities'
import { mapsUrl, placeText } from '@/lib/maps'
import { placeLabel } from '@/lib/place-label'
import { hasGuide, pointOf } from '@/lib/venue-guide'
import { recentOf, useRecordRecentlyViewed } from '@/components/search/RecentlyViewed'
import { useShareLink } from '@/lib/hooks/use-share-link'
import { venuePath } from '@/lib/entities'
import type { ArtistSeenHere } from '@/lib/artists-seen-here'
import { communityFacts, personalHistory } from '@/lib/entity-history'
import type { VenueStamp } from '@/lib/passport-venues'

// Only an administrator who edits the guide needs its form.
const VenueGuideDialog = dynamic(() => import('@/components/admin/VenueGuideDialog').then((module) => module.VenueGuideDialog), { ssr: false })

interface VenuePayload {
  venue: VenueIdentity
  stats: EntityStatsPayload
  shows: LoadedShow[]
  /** The artists the viewer saw here; null when they could not be read. */
  seenHere?: ArtistSeenHere[] | null
  /** The viewer's own Passport stamp: inked, or an outline for a plan. */
  stamp?: VenueStamp | null
}

export function VenueDetail({ venueId }: { venueId: string }) {
  const drawn = useOpensDrawn()
  const roomBeside = useMediaQuery('(min-width: 1000px)')
  const router = useRouter()
  const { showToast } = useToast()
  const share = useShareLink()
  const { maps } = useLinkServices().services
  const { profile, loadFailed, retry: retryProfile } = useAdminStatus()
  const page = useEntityPage<VenuePayload>(`/api/venues/${venueId}?view=page`)
  const [editing, setEditing] = useState(false)
  const [guiding, setGuiding] = useState(false)
  const [reporting, setReporting] = useState(false)
  const corrections = useAvailable('corrections')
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
      setDeleteError(failureText(error, 'Could not delete the venue'))
    } finally {
      setDeleteBusy(false)
    }
  }

  const access = profileAccess(profile), mayManage = mayWith(access, 'venues.manage')
  const { state } = page
  let content
  let dialogs = null
  if (!drawn || state.phase === 'loading') content = <EntityLoading label="Loading venue" variant="venue" />
  else if (state.phase === 'missing') content = <EntityMissing icon={MapPin} noun="venue" />
  else if (state.phase === 'error') content = <EntityError noun="venue" onRetry={page.retry} />
  else {
    const { venue, stats, shows, seenHere = [], stamp } = state.data
    const trustedArt = venue.image_url && isTrustedArtworkUrl(venue.image_url) ? venue.image_url : null

    const community = <CommunityFacts facts={communityFacts('venue', stats.community)} />
    const refresh = () => void page.refresh()

    content = (
      <>
        <EntityHeader
          variant="venue"
          art={<VenueArt image={trustedArt} name={venue.name} stamp={stamp} />}
          title={venue.name}
          accentSrc={trustedArt}
          accentSeed={venue.id}
          meta={<span>{[venue.address, placeLabel(venue)].filter(Boolean).join(', ')}</span>}
          actions={(
            <EntityActions
              label="Venue actions"
              primary={(
                <>
                  <ActionButton asChild>
                    <a href={mapsUrl(maps, venue)} target="_blank" rel="noopener noreferrer">
                      <ExternalLink aria-hidden="true" />Open in Maps
                      <span className="sr-only"> (opens {maps === 'apple' ? 'Apple' : 'Google'} Maps in a new tab)</span>
                    </a>
                  </ActionButton>
                  {!!venue.address && <CopyButton what="Address" text={placeText(venue)} variant="outline">Copy address</CopyButton>}
                </>
              )}
              menu={[
                { label: 'Share venue', icon: <Share2 aria-hidden="true" />, onSelect: () => void share({ title: venue.name, text: `${venue.name} · ${placeLabel(venue)}`, path: venuePath(venue) }) },
                { label: 'Edit venue', icon: <Pencil aria-hidden="true" />, onSelect: () => setEditing(true) },
                mayManage && { label: 'Edit getting there', icon: <Navigation aria-hidden="true" />, onSelect: () => setGuiding(true) },
                ...(corrections ? [reportItem(() => setReporting(true))] : []),
                mayWith(access, 'venues.merge') && {
                  label: 'Delete venue',
                  icon: <Trash2 aria-hidden="true" />,
                  danger: true,
                  onSelect: () => { setDeleteError(''); setDeleting(true) },
                },
              ]}
            />
          )}
          aside={roomBeside && community}
        />

        {(!!venue.address || pointOf(venue) || hasGuide(venue)) && (
          <section className="detail-section" aria-labelledby="venue-ways-title">
            <div className="detail-section-head"><h2 id="venue-ways-title">Getting there</h2></div>
            <VenueWays venue={venue} />
          </section>
        )}

        <PersonalHistory kind="venue" id={venue.id} name={venue.name} history={personalHistory('venue', shows)} />

        <EntityShowSections
          shows={shows}
          access={access}
          patchShow={page.patchShow}
          onChanged={page.reload}
          emptyText="No shows are linked to this venue yet."
          personal={I_WENT}
          hideVenue
          historyId={PAST_SHOWS_ID}
          onPersonalChange={refresh}
          // Only a first visit's outline depends on plans; an inked stamp does not.
          onPlanChange={stamp && !stamp.planned ? undefined : refresh}
          between={<>{!roomBeside && community}<ArtistsSeenHere artists={seenHere} /></>}
        />
      </>
    )
    dialogs = (
      <>
        <VenueEditDialog mayManage={mayManage} canSetTimeZone={profile?.is_admin ?? false} open={editing} onOpenChange={setEditing} value={venue}
          onSaved={(saved) => {
            // The shows below write their place from the same record, so they follow a changed region or country at once.
            const venue_place = { region: saved.region ?? null, country: saved.country ?? null }
            page.setData((data) => ({ ...data, venue: { ...data.venue, ...saved }, shows: data.shows.map((show) => ({ ...show, venue_place })) }))
            if (saved.stamp_design !== undefined) refresh()
            showToast({ title: 'Venue saved', description: `“${saved.name}” was updated.`, type: 'success', duration: 3000 })
          }} />
        {guiding && (
          <VenueGuideDialog venue={venue} onClose={() => setGuiding(false)}
            onSaved={() => {
              setGuiding(false)
              // Read again: whether the guide is shown here is the server's answer.
              refresh()
              showToast({ title: 'Guide saved', type: 'success', duration: 3000 })
            }} />
        )}
        {reporting && <CorrectionDialog kind="venue" id={venue.id} name={venue.name} onClose={() => setReporting(false)} />}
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
