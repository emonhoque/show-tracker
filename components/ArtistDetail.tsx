'use client'

// The artist page (/artists/[uuid], Phase 6, DEC-137; redesigned in FT-0377): a compact header with the platform links and actions,
// the viewer's own history in one sentence with their first, latest and next show, upcoming shows, community facts, recent
// releases, and past shows.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ListChecks, ListPlus, Music, Pencil, Share2, Trash2 } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useAvailable, useFeature } from '@/components/features/FeatureVisibility'
import { useLinkServices } from '@/components/links/LinkServices'
import { preferredFirst } from '@/lib/link-services'
import { useToast } from '@/components/ui/toast'
import { EntityActions } from '@/components/detail/EntityActions'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { AppleMusicLogo } from '@/components/AppleMusicLogo'
import { CorrectionDialog, reportItem } from '@/components/corrections/ReportCorrection'
import { SoundCloudIcon } from '@/components/SoundCloudIcon'
import { CommunityFacts } from '@/components/detail/CommunityFacts'
import { PAST_SHOWS_ID, PersonalHistory } from '@/components/detail/PersonalHistory'
import { ArtistEditDialog } from '@/components/EntityDialogs'
import {
  EntityError, EntityLoading, EntityMissing, EntityPageFrame, EntityShowSections, SEEN_BY_ME, useEntityPage,
  type EntityStatsPayload, type LoadedShow,
} from '@/components/EntityPage'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ArtistReleases } from '@/components/ArtistReleases'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { useBucketEntry } from '@/components/bucket-list/useBucketEntry'
import { failureText } from '@/lib/failure-text'
import { useMediaQuery } from '@/lib/hooks/browser-state'
import { useOpensDrawn } from '@/lib/page-answers'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { mayWith, profileAccess } from '@/lib/permissions'
import { isAppleMusicArtistUrl } from '@/lib/apple-music'
import { isSoundCloudProfileUrl } from '@/lib/soundcloud'
import { recentOf, useRecordRecentlyViewed } from '@/components/search/RecentlyViewed'
import { useShareLink } from '@/lib/hooks/use-share-link'
import { artistPath, artistShowBilling, isSpotifyArtistUrl, isTrustedArtworkUrl, type ArtistIdentity } from '@/lib/entities'
import { communityFacts, personalHistory, type ArtistGoal, type Billing } from '@/lib/entity-history'
import type { Release } from '@/lib/types'

interface ArtistPayload {
  artist: ArtistIdentity
  stats: EntityStatsPayload
  billing: Billing
  shows: LoadedShow[]
  /** The viewer's running goals for this artist. */
  goals?: ArtistGoal[]
  releases: Release[]
  releasesUnavailable?: boolean
}

export function ArtistDetail({ artistId }: { artistId: string }) {
  const drawn = useOpensDrawn()
  const roomBeside = useMediaQuery('(min-width: 1000px)')
  const router = useRouter()
  const { showToast } = useToast()
  const share = useShareLink()
  const { profile, loadFailed, retry: retryProfile } = useAdminStatus()
  const access = profileAccess(profile), mayManage = mayWith(access, 'artists.manage'), mayMerge = mayWith(access, 'artists.merge')
  const page = useEntityPage<ArtistPayload>(`/api/artists/${artistId}`)
  const listing = useFeature('bucket_list')
  const withGoals = useFeature('goals')
  const { music } = useLinkServices().services
  const bucket = useBucketEntry(artistId, listing)
  const [editing, setEditing] = useState(false)
  const [reporting, setReporting] = useState(false)
  const corrections = useAvailable('corrections')
  const [deleting, setDeleting] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useRecordRecentlyViewed(page.state.phase === 'ready' ? recentOf.artist(page.state.data.artist) : null)

  if (loadFailed) return <ProfileLoadError page="This artist" onRetry={retryProfile} />

  const deleteArtist = async () => {
    setDeleteError('')
    setDeleteBusy(true)
    try {
      const response = await fetch(`/api/artists/${artistId}`, { method: 'DELETE' })
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error || 'Could not delete the artist')
      showToast({ title: 'Artist deleted', description: 'Nothing referenced this artist.', type: 'success', duration: 4000 })
      router.replace('/shows')
    } catch (error) {
      setDeleteError(failureText(error, 'Could not delete the artist'))
    } finally {
      setDeleteBusy(false)
    }
  }

  const toggleBucket = () => void bucket.toggle().then((problem) => showToast(problem
    ? { title: 'Bucket list', description: problem, type: 'error', duration: 5000 }
    : { title: bucket.listed ? 'Removed from your bucket list' : 'Added to your bucket list', description: bucket.listed ? undefined : 'Only you can see it. It is in your Profile, where you can turn on alerts.', type: 'success', duration: 3500 }))

  const { state } = page
  let content
  let dialogs = null
  if (!drawn || state.phase === 'loading') content = <EntityLoading label="Loading artist" variant="artist" />
  else if (state.phase === 'missing') content = <EntityMissing icon={Music} noun="artist" />
  else if (state.phase === 'error') content = <EntityError noun="artist" onRetry={page.retry} />
  else {
    const { artist, stats, billing, shows, goals, releases, releasesUnavailable } = state.data
    const trustedArt = artist.image_url && isTrustedArtworkUrl(artist.image_url) ? artist.image_url : null
    const history = personalHistory('artist', shows)
    const community = <CommunityFacts facts={communityFacts('artist', stats.community, billing)} />
    // An artist not seen yet: the bucket list is an action beside the links. Once seen, the entry is a note and the action is in the menu.
    const unseen = history.seen.length === 0
    const onPlatform = isSpotifyArtistUrl(artist.spotify_url) || isAppleMusicArtistUrl(artist.apple_music_url) || isSoundCloudProfileUrl(artist.soundcloud_url)

    content = (
      <>
        <EntityHeader
          variant="artist"
          art={<EntityArt src={trustedArt} name={artist.artist_name} shape="round" />}
          title={artist.artist_name}
          accentSrc={trustedArt}
          accentSeed={artist.id}
          meta={(
            <>
              <span>{['Artist', artist.disambiguation].filter(Boolean).join(' · ')}</span>
              {artist.is_active && <Badge variant="info">Tracked on Music</Badge>}
              {bucket.entry && !unseen && <Badge variant="info">{bucket.entry.completed_at ? 'Seen · bucket list' : 'On your bucket list'}</Badge>}
            </>
          )}
          actions={(
            <EntityActions
              label="Artist actions"
              promote={false}
              primary={(onPlatform || (unseen && listing)) && (
                <>
                  {preferredFirst(['spotify', 'apple_music'] as const, (id) => id === music).map((id) => (id === 'spotify' ? isSpotifyArtistUrl(artist.spotify_url) && (
                    <ActionButton key={id} asChild className="platform-action" data-platform="spotify">
                      <a href={artist.spotify_url} target="_blank" rel="noopener noreferrer" aria-label="Open on Spotify" title="Open this artist on Spotify">
                        <SpotifyIcon />
                      </a>
                    </ActionButton>
                  ) : isAppleMusicArtistUrl(artist.apple_music_url) && (
                    <ActionButton key={id} asChild className="platform-action" data-platform="apple-music">
                      <a href={artist.apple_music_url} target="_blank" rel="noopener noreferrer" aria-label="Open on Apple Music" title="Open this artist on Apple Music">
                        <AppleMusicLogo />
                      </a>
                    </ActionButton>
                  )))}
                  {isSoundCloudProfileUrl(artist.soundcloud_url) && (
                    <ActionButton asChild className="platform-action" data-platform="soundcloud">
                      <a href={artist.soundcloud_url} target="_blank" rel="noopener noreferrer" aria-label="Open on SoundCloud" title="Open this artist on SoundCloud">
                        <SoundCloudIcon />
                      </a>
                    </ActionButton>
                  )}
                  {/* Its room is there before the answer, so the page does not move when it comes. */}
                  {listing && unseen && !bucket.ready && <ActionButton type="button" disabled className="invisible"><ListPlus aria-hidden="true" />Add to bucket list</ActionButton>}
                  {unseen && bucket.ready && (
                    <ActionButton type="button" loading={bucket.busy} onClick={toggleBucket}>
                      {!bucket.busy && (bucket.entry ? <ListChecks aria-hidden="true" /> : <ListPlus aria-hidden="true" />)}
                      {bucket.entry ? <>On your bucket list<span className="sr-only">. Remove</span></> : 'Add to bucket list'}
                    </ActionButton>
                  )}
                </>
              )}
              menu={[
                { label: 'Share artist', icon: <Share2 aria-hidden="true" />, onSelect: () => void share({ title: artist.artist_name, path: artistPath(artist) }) },
                bucket.ready && !unseen && {
                  label: bucket.listed ? 'Remove from bucket list' : 'Add to bucket list',
                  icon: <ListChecks aria-hidden="true" />,
                  onSelect: toggleBucket,
                },
                { label: 'Edit artist', icon: <Pencil aria-hidden="true" />, onSelect: () => setEditing(true) },
                ...(corrections ? [reportItem(() => setReporting(true))] : []),
                mayMerge && {
                  label: 'Delete artist',
                  icon: <Trash2 aria-hidden="true" />,
                  danger: true,
                  onSelect: () => { setDeleteError(''); setDeleting(true) },
                },
              ]}
            />
          )}
          aside={roomBeside && community}
        />

        <PersonalHistory kind="artist" id={artist.id} name={artist.artist_name} history={history} goals={withGoals ? goals : []} sets={stats.personal.sets} />

        <EntityShowSections
          shows={shows}
          access={access}
          patchShow={page.patchShow}
          onChanged={page.reload}
          emptyText="No shows list this artist yet."
          historyId={PAST_SHOWS_ID}
          // Only what is worth saying: most artists are most often the headliner.
          billingFor={(show) => { const billed = artistShowBilling(show, artist.id); return billed === 'Headliner' ? null : billed }}
          personal={SEEN_BY_ME}
          onPersonalChange={() => { void page.refresh(); if (bucket.entry) void bucket.refresh() }}
          between={(
            <>
              {!roomBeside && community}
              <ArtistReleases releases={releases} unavailable={releasesUnavailable} artistId={artist.id} hideEmpty={!artist.is_active}
                onChecked={artist.is_active && artist.spotify_id ? page.refresh : undefined} />
            </>
          )}
        />
      </>
    )
    dialogs = (
      <>
        <ArtistEditDialog open={editing} onOpenChange={setEditing} value={artist} mayManage={mayManage}
          onSaved={(saved) => {
            page.setData((data) => ({ ...data, artist: saved }))
            showToast({ title: 'Artist saved', description: `“${saved.artist_name}” was updated.`, type: 'success', duration: 3000 })
          }} />
        {reporting && <CorrectionDialog kind="artist" id={artist.id} name={artist.artist_name} releases={releases} onClose={() => setReporting(false)} />}
        <ConfirmDialog open={deleting} onOpenChange={setDeleting}
          title="Delete this artist?"
          description={`“${artist.artist_name}” can be deleted only when no show, release, tracking, follow, merchandise or badge uses it.`}
          confirmLabel="Delete artist" loadingLabel="Deleting…" loading={deleteBusy} error={deleteError}
          onConfirm={() => void deleteArtist()} />
      </>
    )
  }

  return <EntityPageFrame memory={page.memory} dialogs={dialogs} onRefresh={page.reload}>{content}</EntityPageFrame>
}
