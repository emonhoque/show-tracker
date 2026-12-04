'use client'

import { useState } from 'react'
import Image from 'next/image'
import { format, parseISO } from 'date-fns'
import { Music } from 'lucide-react'
import { ActionButton } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { ImageModal } from '@/components/ImageModal'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { getReleaseArtistNames } from '@/lib/release-catalog'
import type { Release } from '@/lib/types'

export function ReleaseCard({ release }: { release: Release }) {
  const [imageModalOpen, setImageModalOpen] = useState(false)
  const artists = getReleaseArtistNames(release.artists)
  const releaseType = release.release_type === 'ep' ? 'EP' : release.release_type

  return (
    <article className="release-card">
      <div className="release-art">
        {release.image_url ? (
          <ImageModal
            open={imageModalOpen}
            onOpenChange={setImageModalOpen}
            src={release.image_url}
            alt={`${release.name} album art`}
            trigger={
              <button type="button" aria-label={`View ${release.name} artwork`}>
                <Image
                  src={release.image_url}
                  alt=""
                  fill
                  sizes="(min-width: 1240px) 84px, (min-width: 760px) 80px, (max-width: 359px) 56px, 64px"
                  className="rounded-control object-cover"
                />
              </button>
            }
          />
        ) : (
          <div className="release-art-missing" role="img" aria-label="Artwork unavailable">
            <Music aria-hidden="true" className="size-6" />
          </div>
        )}
      </div>

      <div className="release-body">
        <h3 className="release-title">{release.name}</h3>
        <p className="release-artist">{artists.join(', ') || 'Unknown Artist'}</p>
        <div className="release-meta">
          {releaseType && <Badge className="capitalize">{releaseType}</Badge>}
          <time dateTime={release.release_date}>{format(parseISO(release.release_date), 'MMM d')}</time>
          {release.total_tracks != null && (
            <span>{release.total_tracks} {release.total_tracks === 1 ? 'track' : 'tracks'}</span>
          )}
        </div>
      </div>

      {release.spotify_url && (
        <ActionButton asChild iconOnly className="music-icon-action music-spotify-action">
          <a href={release.spotify_url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${release.name} on Spotify`}>
            <SpotifyIcon />
          </a>
        </ActionButton>
      )}
    </article>
  )
}
