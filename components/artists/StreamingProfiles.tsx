'use client'

// One "Streaming profiles" section for Edit Artist (WS-G, FT-0349): Spotify, Apple Music and SoundCloud in one place.
// Each row keeps its own dialog and its own saved-at-once behaviour (FT-0323, FT-0324); nothing here changes how a link is
// found, validated or saved. Spotify is open to any member as it was; Apple Music and SoundCloud stay administrators only.

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { AppleMusicIcon } from '@/components/AppleMusicIcon'
import { SoundCloudIcon } from '@/components/SoundCloudIcon'
import { SpotifyIcon } from '@/components/SpotifyIcon'
import { ArtistAppleMusicDialog } from '@/components/ArtistAppleMusicDialog'
import { ArtistSoundCloudDialog } from '@/components/ArtistSoundCloudDialog'
import { ArtistSpotifyDialog } from '@/components/ArtistSpotifyDialog'
import { isAppleMusicArtistUrl } from '@/lib/apple-music'
import { isSoundCloudProfileUrl } from '@/lib/soundcloud'
import { isSpotifyArtistUrl, type ArtistIdentity } from '@/lib/entities'

type Platform = 'spotify' | 'apple' | 'soundcloud'

export function StreamingProfiles({ artist, isAdmin, disabled, spotifyName, onChanged }: {
  artist: ArtistIdentity
  isAdmin: boolean
  disabled?: boolean
  /** The name Spotify gives the linked profile, when known. */
  spotifyName?: string | null
  onChanged: (artist: ArtistIdentity, message: string) => void
}) {
  const [open, setOpen] = useState<Platform | null>(null)
  const close = (platform: Platform) => (next: boolean) => setOpen(next ? platform : null)

  const rows: Array<{ id: Platform; label: string; icon: React.ReactNode; linked: boolean; status: string; href: string | null; action: string }> = [
    {
      id: 'spotify', label: 'Spotify', icon: <SpotifyIcon />, linked: !!artist.spotify_id,
      status: artist.spotify_id ? spotifyName ?? 'Linked' : 'Not linked',
      href: isSpotifyArtistUrl(artist.spotify_url) ? artist.spotify_url : null,
      action: artist.spotify_id ? 'Change' : 'Link',
    },
    ...(isAdmin ? [
      {
        id: 'apple' as const, label: 'Apple Music', icon: <AppleMusicIcon />, linked: !!artist.apple_music_artist_id,
        status: artist.apple_music_artist_id ? 'Linked' : 'Not linked',
        href: isAppleMusicArtistUrl(artist.apple_music_url) ? artist.apple_music_url : null,
        action: artist.apple_music_artist_id ? 'Change' : 'Link',
      },
      {
        id: 'soundcloud' as const, label: 'SoundCloud', icon: <SoundCloudIcon />, linked: !!artist.soundcloud_url,
        status: artist.soundcloud_url ? 'Linked' : 'Not linked',
        href: isSoundCloudProfileUrl(artist.soundcloud_url) ? artist.soundcloud_url : null,
        action: artist.soundcloud_url ? 'Change' : 'Add',
      },
    ] : []),
  ]

  return (
    <fieldset className="streaming-profiles" data-testid="streaming-profiles">
      <legend className="streaming-profiles-title">Streaming profiles</legend>
      <p className="streaming-profiles-note">Link, change or remove this artist’s profiles. Each change is saved on its own, at once.</p>
      <ul className="streaming-profiles-list">
        {rows.map((row) => (
          <li key={row.id} className="streaming-profiles-row">
            <span className="streaming-profiles-name">{row.icon}<span>{row.label}</span></span>
            <span className="streaming-profiles-status" data-linked={row.linked}>{row.status}</span>
            <span className="streaming-profiles-actions">
              {row.href && (
                <a className="spotify-link" href={row.href} target="_blank" rel="noopener noreferrer">Open<span className="sr-only"> {row.label} (opens in a new tab)</span></a>
              )}
              <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={() => setOpen(row.id)}>
                {row.action}<span className="sr-only"> {row.label} profile</span>
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <ArtistSpotifyDialog open={open === 'spotify'} onOpenChange={close('spotify')} artist={artist} onDone={onChanged} />
      {isAdmin && <ArtistAppleMusicDialog open={open === 'apple'} onOpenChange={close('apple')} artist={artist} onDone={onChanged} />}
      {isAdmin && <ArtistSoundCloudDialog open={open === 'soundcloud'} onOpenChange={close('soundcloud')} artist={artist} onDone={onChanged} />}
    </fieldset>
  )
}
