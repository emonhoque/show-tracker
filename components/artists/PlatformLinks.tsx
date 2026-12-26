// The three streaming platforms an artist can have a profile on, in the one order used everywhere (Spotify, Apple Music,
// SoundCloud), and the compact logos that open the linked ones (FT-0363). Display only: how a link is found, checked, saved and
// who may do it stays with each platform's own dialog and route, because the three really differ.

'use client'

import type { ReactNode } from 'react'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { SoundCloudIcon } from '@/components/SoundCloudIcon'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { useLinkServices } from '@/components/links/LinkServices'
import { IconButton } from '@/components/ui/button'
import { isAppleMusicArtistUrl } from '@/lib/apple-music'
import { isSpotifyArtistUrl } from '@/lib/entities'
import { preferredFirst } from '@/lib/link-services'
import { isSoundCloudProfileUrl } from '@/lib/soundcloud'
import { cn } from '@/lib/utils'
import './platform-links.css'

export type StreamingPlatform = 'spotify' | 'apple' | 'soundcloud'

/** The streaming fields of an artist record; a page that did not read one of them simply shows no logo for it. */
export interface StreamingArtist {
  artist_name: string
  spotify_id?: string | null
  spotify_url?: string | null
  apple_music_artist_id?: string | null
  apple_music_url?: string | null
  soundcloud_url?: string | null
}

export const STREAMING_PLATFORMS: ReadonlyArray<{ id: StreamingPlatform; label: string; icon: ReactNode; linked: (artist: StreamingArtist) => boolean; href: (artist: StreamingArtist) => string | null }> = [
  { id: 'spotify', label: 'Spotify', icon: <SpotifyIcon />, linked: (artist) => !!artist.spotify_id, href: (artist) => (isSpotifyArtistUrl(artist.spotify_url) ? artist.spotify_url : null) },
  { id: 'apple', label: 'Apple Music', icon: <AppleMusicIcon />, linked: (artist) => !!artist.apple_music_artist_id, href: (artist) => (isAppleMusicArtistUrl(artist.apple_music_url) ? artist.apple_music_url : null) },
  { id: 'soundcloud', label: 'SoundCloud', icon: <SoundCloudIcon />, linked: (artist) => !!artist.soundcloud_url, href: (artist) => (isSoundCloudProfileUrl(artist.soundcloud_url) ? artist.soundcloud_url : null) },
]

/**
 * One logo per linked profile, each opening it in a new tab. Nothing is drawn for a platform that is not linked. `status` (management
 * pages) also draws a plain logo for a link whose address is missing or not a valid one, so the row never hides that it is linked.
 */
export function PlatformLinks({ artist, status = false, only, className }: { artist: StreamingArtist; status?: boolean; only?: StreamingPlatform; className?: string }) {
  const { music } = useLinkServices().services
  // The preferred service first where the logos are there to be tapped; a management row keeps its one order, so a column can be read down.
  const linked = (status ? STREAMING_PLATFORMS : preferredFirst(STREAMING_PLATFORMS, ({ id }) => id === (music === 'apple_music' ? 'apple' : 'spotify')))
    .map(({ id, label, icon, linked: isLinked, href }) => ({ id, label, icon, isLinked: isLinked(artist), url: href(artist) }))
    .filter((platform) => (!only || platform.id === only) && (platform.url || (status && platform.isLinked)))
  if (linked.length === 0) return null
  return (
    <span className={cn('platform-links', className)} role="group" aria-label={`${artist.artist_name} on streaming platforms`}>
      {linked.map(({ id, label, icon, url }) => (url ? (
        <IconButton key={id} asChild variant="ghost" className="platform-link" data-platform={id} label={`Open ${artist.artist_name} on ${label}`}>
          <a href={url} target="_blank" rel="noopener noreferrer" title={`Open on ${label}`}>{icon}</a>
        </IconButton>
      ) : (
        <span key={id} className="platform-link platform-link-plain" data-platform={id} role="img" aria-label={`Linked to ${label}`} title={`Linked to ${label}`}>{icon}</span>
      )))}
    </span>
  )
}
