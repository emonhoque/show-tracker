'use client'

// The artist profile's Recent releases section: the five latest tracked releases, expandable to ten, whatever their
// age (lib/artist-releases.ts). Read from the stored release records; opening this section asks no music service. For a tracked
// artist, Check for new asks Spotify for this artist alone (FT-0152), at most once per cooldown (FT-0151).

import { useId, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { ReleaseCard } from '@/components/ReleaseCard'
import { useToast } from '@/components/ui/toast'
import { checkArtistReleases } from '@/lib/artist-release-check'
import { ARTIST_RELEASES_PREVIEW, canExpandArtistReleases, visibleArtistReleases } from '@/lib/artist-releases'
import type { Release } from '@/lib/types'

export function ArtistReleases({ releases, unavailable, artistId, spotifyId, hideEmpty = false, onChecked }: {
  releases: Release[]
  unavailable?: boolean
  artistId?: string
  spotifyId?: string
  /** Leave the section out when there is nothing in it (never when the read failed). */
  hideEmpty?: boolean
  /** The artist is tracked, so its releases can be checked; called when new ones were stored. */
  onChecked?: () => Promise<unknown> | void
}) {
  const [expanded, setExpanded] = useState(false)
  const [checking, setChecking] = useState(false)
  const { showToast } = useToast()
  const listId = useId()
  // An artist nobody tracks has no releases to wait for, so there is no empty section either (FT-0377).
  if (releases.length === 0 && !unavailable && hideEmpty) return null
  const shown = visibleArtistReleases(releases, expanded)
  const hidden = releases.length - ARTIST_RELEASES_PREVIEW

  const check = async () => {
    if (!artistId || checking) return
    setChecking(true)
    const { found, toast } = await checkArtistReleases(artistId)
    // The list is read again before the message, so what it announces is on the page.
    if (found) await onChecked?.()
    setChecking(false)
    showToast(toast)
  }

  return (
    <section aria-labelledby="artist-releases" className="detail-section">
      <div className="detail-section-head">
        <h2 id="artist-releases">Recent releases</h2>
        {!unavailable && releases.length > 0 && <span className="detail-count">{releases.length} {releases.length === 1 ? 'release' : 'releases'} tracked</span>}
        {artistId && onChecked && (
          <ActionButton type="button" className="artist-releases-check" loading={checking} onClick={() => void check()}>
            {!checking && <RefreshCw aria-hidden="true" />}Check for new<span className="sr-only"> releases</span>
          </ActionButton>
        )}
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
