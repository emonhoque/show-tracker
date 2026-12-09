'use client'

// A credited artist with no artist record (/artists/spotify/[id], MAINT-15, DEC-272): the artist page's header and
// release list, from verified Spotify identity only. There is no show history, so there are no figures. Opening it
// writes nothing; "Track artist" is the same explicit action as adding an artist on the Music page.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Music, Plus } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { useToast } from '@/components/ui/toast'
import { EntityActions } from '@/components/detail/EntityActions'
import { EntityArt, EntityHeader } from '@/components/detail/EntityHeader'
import { EntityError, EntityLoading, EntityMissing, EntityPageFrame, useEntityPage } from '@/components/EntityPage'
import { ReleaseCard } from '@/components/ReleaseCard'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { useIsClient } from '@/lib/hooks/browser-state'
import { artistPath, spotifyArtistUrl } from '@/lib/entities'
import type { Release } from '@/lib/types'
import { PossibleExistingNote } from '@/components/PossibleExistingNote'
import type { LookalikeArtist } from '@/lib/unlinked-lookalikes'

type SpotifyArtistPayload =
  | { record: { id: string; slug: string | null }; shows?: never }
  | {
    record?: undefined
    shows?: never
    artist: { spotifyId: string; name: string; imageUrl: string | null; genres: string[] }
    detailsUnavailable: boolean
    possibleExisting?: LookalikeArtist[]
    releases: Release[]
    releasesUnavailable: boolean
  }

export function SpotifyArtistDetail({ spotifyId }: { spotifyId: string }) {
  const mounted = useIsClient()
  const router = useRouter()
  const { showToast } = useToast()
  const page = useEntityPage<SpotifyArtistPayload>(`/api/artists/spotify/${spotifyId}`)
  const [tracking, setTracking] = useState(false)
  const [trackError, setTrackError] = useState('')
  const { state } = page
  const record = state.phase === 'ready' ? state.data.record : undefined

  // The artist got a record since the link was made: its profile replaces this page.
  useEffect(() => {
    if (record) router.replace(artistPath(record))
  }, [record, router])

  const track = async () => {
    setTrackError('')
    setTracking(true)
    try {
      const response = await fetch('/api/artists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ spotifyId }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok || typeof body.id !== 'string') throw new Error(body.error || 'Could not track the artist')
      showToast({ title: 'Artist tracked', description: `“${body.artist_name}” is now on the Music page.`, type: 'success', duration: 4000 })
      router.replace(artistPath(body))
    } catch (error) {
      setTrackError(error instanceof Error ? error.message : 'Could not track the artist')
      setTracking(false)
    }
  }

  let content
  if (!mounted || state.phase === 'loading' || record) content = <EntityLoading label="Loading artist" />
  else if (state.phase === 'missing') content = <EntityMissing icon={Music} noun="artist" />
  else if (state.phase === 'error' || state.data.record) content = <EntityError noun="artist" onRetry={page.retry} />
  else {
    const { artist, detailsUnavailable, possibleExisting, releases, releasesUnavailable } = state.data
    content = (
      <>
        <EntityHeader
          art={<EntityArt src={artist.imageUrl} name={artist.name} shape="round" />}
          title={artist.name}
          meta={<span>{['Artist', artist.genres.join(', ')].filter(Boolean).join(' · ')}</span>}
          actions={(
            <EntityActions
              label="Artist actions"
              primary={(
                <>
                  <ActionButton asChild>
                    <a href={spotifyArtistUrl(artist.spotifyId)} target="_blank" rel="noopener noreferrer">
                      <SpotifyIcon />Open in Spotify
                    </a>
                  </ActionButton>
                  {/* Tracking needs Spotify to confirm the artist, so it is offered only when it just did. */}
                  {!detailsUnavailable && (
                    <ActionButton type="button" variant="outline" loading={tracking} onClick={() => void track()}>
                      {!tracking && <Plus aria-hidden="true" />}Track artist
                    </ActionButton>
                  )}
                </>
              )}
              menu={[]}
            />
          )}
        />

        {trackError && <p role="alert" className="detail-quiet">{trackError}</p>}
        {!detailsUnavailable && possibleExisting && possibleExisting.length > 0 && <p className="detail-quiet"><PossibleExistingNote artists={possibleExisting} /></p>}
        <p className="detail-quiet">
          This artist has no Show Tracker profile yet, so there is no show history here.
          {detailsUnavailable
            ? ' Spotify artwork and details are unavailable right now.'
            : ' Tracking adds the artist to the Music page for everyone.'}
        </p>

        <section aria-labelledby="artist-releases" className="detail-section">
          <div className="detail-section-head">
            <h2 id="artist-releases">Recent releases</h2>
          </div>
          {releasesUnavailable
            ? <p className="detail-quiet">Releases could not be loaded right now.</p>
            : releases.length === 0
              ? <p className="detail-quiet">No releases from the last 13 weeks include this artist.</p>
              : <div className="entity-releases">{releases.map((release) => <ReleaseCard key={release.id} release={release} currentSpotifyId={artist.spotifyId} showTracklist />)}</div>}
        </section>
      </>
    )
  }

  return <EntityPageFrame onRefresh={page.reload}>{content}</EntityPageFrame>
}
