'use client'

// The artist page (/artists/[uuid], Phase 6, DEC-137; refreshed in MAINT-13B): identity, artwork/monogram,
// Spotify link, edit/delete actions, community and personal figures, recent releases, and upcoming/past shows.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ListChecks, Music, Pencil, Share2, Trash2 } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import { EntityActions } from '@/components/detail/EntityActions'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { SoundCloudIcon } from '@/components/SoundCloudIcon'
import { ArtistEditDialog } from '@/components/EntityDialogs'
import {
  EntityError, EntityFigures, EntityLoading, EntityMissing, EntityPageFrame, EntityShowSections, SEEN_BY_ME, useEntityPage,
  type EntityStatsPayload, type LoadedShow,
} from '@/components/EntityPage'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ArtistReleases } from '@/components/ArtistReleases'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { useBucketEntry } from '@/components/bucket-list/useBucketEntry'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useAdminStatus } from '@/lib/hooks/use-admin-status'
import { isAppleMusicArtistUrl } from '@/lib/apple-music'
import { isSoundCloudProfileUrl } from '@/lib/soundcloud'
import { recentOf, useRecordRecentlyViewed } from '@/components/search/RecentlyViewed'
import { useShareLink } from '@/lib/hooks/use-share-link'
import { artistPath, artistShowBilling, isSpotifyArtistUrl, isTrustedArtworkUrl, type ArtistIdentity } from '@/lib/entities'
import type { Release } from '@/lib/types'

interface ArtistPayload {
  artist: ArtistIdentity
  stats: EntityStatsPayload
  billing: { Headliner: number; Support: number; Local: number; Unspecified: number }
  shows: LoadedShow[]
  releases: Release[]
  releasesUnavailable?: boolean
}

export function ArtistDetail({ artistId }: { artistId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const { showToast } = useToast()
  const share = useShareLink()
  const { profile, loadFailed, retry: retryProfile } = useAdminStatus()
  const page = useEntityPage<ArtistPayload>(`/api/artists/${artistId}`)
  const bucket = useBucketEntry(artistId)
  const [editing, setEditing] = useState(false)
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
      setDeleteError(error instanceof Error ? error.message : 'Could not delete the artist')
    } finally {
      setDeleteBusy(false)
    }
  }

  const { state } = page
  let content
  let dialogs = null
  if (!mounted || state.phase === 'loading') content = <EntityLoading label="Loading artist" />
  else if (state.phase === 'missing') content = <EntityMissing icon={Music} noun="artist" />
  else if (state.phase === 'error') content = <EntityError noun="artist" onRetry={page.retry} />
  else {
    const { artist, stats, billing, shows, releases, releasesUnavailable } = state.data
    const trustedArt = artist.image_url && isTrustedArtworkUrl(artist.image_url) ? artist.image_url : null
    const billingNote = `Past: headlined ${billing.Headliner} · support ${billing.Support} · local support ${billing.Local}`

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
              {bucket.entry && <Badge variant="info">{bucket.entry.completed_at ? 'Seen · bucket list' : 'On your bucket list'}</Badge>}
            </>
          )}
          actions={(
            <EntityActions
              label="Artist actions"
              promote={false}
              primary={(isSpotifyArtistUrl(artist.spotify_url) || isAppleMusicArtistUrl(artist.apple_music_url) || isSoundCloudProfileUrl(artist.soundcloud_url)) && (
                <>
                  {isSpotifyArtistUrl(artist.spotify_url) && (
                    <ActionButton asChild className="platform-action" data-platform="spotify">
                      <a href={artist.spotify_url} target="_blank" rel="noopener noreferrer" aria-label="Open on Spotify" title="Open this artist on Spotify">
                        <SpotifyIcon /><span className="platform-action-label">Spotify</span>
                      </a>
                    </ActionButton>
                  )}
                  {isAppleMusicArtistUrl(artist.apple_music_url) && (
                    <ActionButton asChild className="platform-action" data-platform="apple-music">
                      <a href={artist.apple_music_url} target="_blank" rel="noopener noreferrer" aria-label="Open on Apple Music" title="Open this artist on Apple Music">
                        <AppleMusicIcon /><span className="platform-action-label">Apple Music</span>
                      </a>
                    </ActionButton>
                  )}
                  {isSoundCloudProfileUrl(artist.soundcloud_url) && (
                    <ActionButton asChild className="platform-action" data-platform="soundcloud">
                      <a href={artist.soundcloud_url} target="_blank" rel="noopener noreferrer" aria-label="Open on SoundCloud" title="Open this artist on SoundCloud">
                        <SoundCloudIcon /><span className="platform-action-label">SoundCloud</span>
                      </a>
                    </ActionButton>
                  )}
                </>
              )}
              menu={[
                { label: 'Share artist', icon: <Share2 aria-hidden="true" />, onSelect: () => void share({ title: artist.artist_name, path: artistPath(artist) }) },
                bucket.ready && {
                  label: bucket.entry ? 'Remove from bucket list' : 'Add to bucket list',
                  icon: <ListChecks aria-hidden="true" />,
                  onSelect: () => void bucket.toggle().then((problem) => showToast(problem
                    ? { title: 'Bucket list', description: problem, type: 'error', duration: 5000 }
                    : { title: bucket.entry ? 'Removed from your bucket list' : 'Added to your bucket list', description: bucket.entry ? undefined : 'Only you can see it. It is in your Profile, under Goals, where you can turn on alerts.', type: 'success', duration: 3500 })),
                },
                { label: 'Edit artist', icon: <Pencil aria-hidden="true" />, onSelect: () => setEditing(true) },
                profile?.is_admin && {
                  label: 'Delete artist',
                  icon: <Trash2 aria-hidden="true" />,
                  danger: true,
                  onSelect: () => { setDeleteError(''); setDeleting(true) },
                },
              ]}
            />
          )}
          figures={<EntityFigures stats={stats} includeHistorical communityNote={billingNote} />}
        />

        <EntityShowSections
          shows={shows}
          isAdmin={profile?.is_admin ?? false}
          patchShow={page.patchShow}
          onChanged={page.reload}
          emptyText="No shows list this artist yet."
          billingFor={(show) => artistShowBilling(show, artist.id)}
          personal={SEEN_BY_ME}
          onPersonalChange={() => void page.refresh()}
          between={<ArtistReleases releases={releases} unavailable={releasesUnavailable} artistId={artist.id} />}
        />
      </>
    )
    dialogs = (
      <>
        <ArtistEditDialog open={editing} onOpenChange={setEditing} value={artist} isAdmin={profile?.is_admin ?? false}
          onSaved={(saved) => {
            page.setData((data) => ({ ...data, artist: saved }))
            showToast({ title: 'Artist saved', description: `“${saved.artist_name}” was updated.`, type: 'success', duration: 3000 })
          }} />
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
