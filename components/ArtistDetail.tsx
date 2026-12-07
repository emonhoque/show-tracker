'use client'

// The artist page (/artists/[uuid], Phase 6, DEC-137): the identity (name, artwork, Spotify link), community and
// personal statistics over the shows it is billed on, those shows, and its releases from the last 13 weeks with
// tracklists from Spotify. Any member edits the identity; deleting is administrator-only and only when nothing uses it
// (decided by the database). There is no artist directory: pages are reached from lineups, Music and statistics.

import { useState } from 'react'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { Music, Pencil, Trash2 } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast'
import { ArtistEditDialog } from '@/components/EntityDialogs'
import {
  EntityError, EntityLoading, EntityMissing, EntityPageFrame, EntityShowSections, EntityStats, useEntityPage,
  type EntityStatsPayload, type LoadedShow,
} from '@/components/EntityPage'
import { ProfileLoadError } from '@/components/ProfileLoadError'
import { ReleaseCard } from '@/components/ReleaseCard'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { useIsClient } from '@/lib/hooks/browser-state'
import { useOwnProfile } from '@/lib/hooks/use-own-profile'
import { isSpotifyArtistUrl, isTrustedArtworkUrl, type ArtistIdentity } from '@/lib/entities'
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
  const { profile, loadFailed, retry: retryProfile } = useOwnProfile<{ is_admin: boolean }>({ noCache: true })
  const page = useEntityPage<ArtistPayload>(`/api/artists/${artistId}`)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  if (loadFailed) return <ProfileLoadError onRetry={retryProfile} />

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
    const billingRows: Array<[string, string]> = [
      ['Headlined', String(billing.Headliner)],
      ['Support', String(billing.Support)],
      ['Local support', String(billing.Local)],
    ]
    content = (
      <>
        <header className="entity-header">
          {artist.image_url && isTrustedArtworkUrl(artist.image_url) ? (
            <Image src={artist.image_url} alt="" width={112} height={112} className="entity-art entity-art-round" />
          ) : (
            <div className="entity-art entity-art-round" aria-hidden="true"><Music className="size-8" /></div>
          )}
          <div className="min-w-0">
            <p className="entity-kind">Artist</p>
            <h1 className="series-title">{artist.artist_name}</h1>
            <div className="entity-meta">
              {artist.disambiguation && <span>{artist.disambiguation}</span>}
              {artist.is_active && <Badge variant="info">Tracked on Music</Badge>}
            </div>
          </div>
        </header>
        <div className="series-actions" role="group" aria-label="Artist actions">
          {isSpotifyArtistUrl(artist.spotify_url) && (
            <ActionButton asChild>
              <a href={artist.spotify_url} target="_blank" rel="noopener noreferrer"><SpotifyIcon />Open in Spotify</a>
            </ActionButton>
          )}
          <ActionButton type="button" onClick={() => setEditing(true)}><Pencil aria-hidden="true" />Edit artist</ActionButton>
          {profile?.is_admin && (
            <ActionButton type="button" variant="outline" className="text-danger hover:bg-danger/10" onClick={() => { setDeleteError(''); setDeleting(true) }}>
              <Trash2 aria-hidden="true" />Delete artist
            </ActionButton>
          )}
        </div>

        <EntityStats stats={stats} extra={billingRows} includeHistorical />

        <section aria-labelledby="artist-releases" className="series-section">
          <h2 id="artist-releases" className="series-section-title">Recent releases</h2>
          {releasesUnavailable
            ? <p className="text-sm text-muted-foreground">Releases could not be loaded right now.</p>
            : releases.length === 0
              ? <p className="text-sm text-muted-foreground">
                  {artist.is_active ? 'No releases in the last 13 weeks.' : 'Releases appear here for artists tracked on the Music page.'}
                </p>
              : <div className="entity-releases">{releases.map((release) => <ReleaseCard key={release.id} release={release} showTracklist />)}</div>}
        </section>

        <EntityShowSections shows={shows} isAdmin={profile?.is_admin ?? false}
          patchShow={page.patchShow} refreshAttendance={page.refreshAttendance} onChanged={page.reload}
          emptyText="No shows list this artist yet." />
      </>
    )
    dialogs = (
      <>
        <ArtistEditDialog open={editing} onOpenChange={setEditing} value={artist}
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

  return <EntityPageFrame dialogs={dialogs} onRefresh={page.reload}>{content}</EntityPageFrame>
}
