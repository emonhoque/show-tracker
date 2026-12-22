'use client'

// The artist profile's Recent releases section: the five latest tracked releases, expandable to ten, whatever their
// age (lib/artist-releases.ts). Read from the stored release records; opening this section asks no music service.

import { useId, useState } from 'react'
import { ActionButton } from '@/components/ui/button'
import { ReleaseCard } from '@/components/ReleaseCard'
import { ARTIST_RELEASES_PREVIEW, canExpandArtistReleases, visibleArtistReleases } from '@/lib/artist-releases'
import type { Release } from '@/lib/types'

export function ArtistReleases({ releases, unavailable, artistId, spotifyId, hideEmpty = false }: {
  releases: Release[]
  unavailable?: boolean
  artistId?: string
  spotifyId?: string
  /** Leave the section out when there is nothing in it (never when the read failed). */
  hideEmpty?: boolean
}) {
  const [expanded, setExpanded] = useState(false)
  const listId = useId()
  // An artist nobody tracks has no releases to wait for, so there is no empty section either (FT-0377).
  if (releases.length === 0 && !unavailable && hideEmpty) return null
  const shown = visibleArtistReleases(releases, expanded)
  const hidden = releases.length - ARTIST_RELEASES_PREVIEW

  return (
    <section aria-labelledby="artist-releases" className="detail-section">
      <div className="detail-section-head">
        <h2 id="artist-releases">Recent releases</h2>
        {!unavailable && releases.length > 0 && <span className="detail-count">{releases.length} {releases.length === 1 ? 'release' : 'releases'} tracked</span>}
      </div>
      {unavailable
        ? <p className="detail-quiet">Releases could not be loaded right now.</p>
        : releases.length === 0
          ? <p className="detail-quiet">No tracked releases yet.</p>
          : (
            <>
              <div id={listId} className="entity-releases">
                {shown.map((release) => <ReleaseCard key={release.id} release={release} currentArtistId={artistId} currentSpotifyId={spotifyId} showTracklist />)}
              </div>
              {canExpandArtistReleases(releases) && (
                <ActionButton
                  type="button"
                  className="detail-more"
                  aria-expanded={expanded}
                  aria-controls={listId}
                  onClick={() => setExpanded((current) => !current)}
                >
                  {expanded ? 'Show fewer' : `Show ${Math.min(hidden, 5)} more`}
                </ActionButton>
              )}
            </>
          )}
    </section>
  )
}
