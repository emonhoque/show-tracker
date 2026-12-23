'use client'

// One "Streaming profiles" section (WS-G, FT-0349): Spotify, Apple Music and SoundCloud in one place, inside Edit Artist and, on its
// own, in Artist Management (FT-0363), so linked and unlinked platforms are managed the same way in both.
// Each row keeps its own dialog and its own saved-at-once behaviour (FT-0323, FT-0324); nothing here changes how a link is
// found, validated or saved. Spotify is open to any member as it was; Apple Music and SoundCloud stay administrators only.

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ArtistAppleMusicDialog } from '@/components/ArtistAppleMusicDialog'
import { ArtistSoundCloudDialog } from '@/components/ArtistSoundCloudDialog'
import { ArtistSpotifyDialog } from '@/components/ArtistSpotifyDialog'
import { STREAMING_PLATFORMS, type StreamingPlatform as Platform } from '@/components/artists/PlatformLinks'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { ArtistIdentity } from '@/lib/entities'
import '@/components/detail/detail.css'

export function StreamingProfiles({ artist, isAdmin, disabled, spotifyName, titled = true, onChanged }: {
  artist: ArtistIdentity
  isAdmin: boolean
  disabled?: boolean
  /** The name Spotify gives the linked profile, when known. */
  spotifyName?: string | null
  /** false where the surrounding dialog already carries the title. */
  titled?: boolean
  onChanged: (artist: ArtistIdentity, message: string) => void
}) {
  const [open, setOpen] = useState<Platform | null>(null)
  const close = (platform: Platform) => (next: boolean) => setOpen(next ? platform : null)

  // Spotify is open to every member; the other two are for administrators.
  const rows = STREAMING_PLATFORMS.filter((platform) => platform.id === 'spotify' || isAdmin).map(({ id, label, icon, linked: isLinked, href }) => {
    const linked = isLinked(artist)
    return {
      id, label, icon, linked, href: href(artist),
      status: linked ? (id === 'spotify' && spotifyName) || 'Linked' : 'Not linked',
      action: linked ? 'Change' : 'Link',
    }
  })

  return (
    <fieldset className="streaming-profiles" data-testid="streaming-profiles">
      <legend className={titled ? 'streaming-profiles-title' : 'sr-only'}>Streaming profiles</legend>
      <p className="streaming-profiles-note">Link, change or remove this artist’s profiles. Each change is saved on its own, at once.</p>
      <ul className="streaming-profiles-list">
        {rows.map((row) => (
          <li key={row.id} className="streaming-profiles-row">
            <span className="streaming-profiles-name">{row.icon}<span>{row.label}</span></span>
            <span className="streaming-profiles-status" data-linked={row.linked}>{row.status}</span>
            <span className="streaming-profiles-actions">
              {row.href && (
                <Button asChild variant="ghost" size="sm"><a href={row.href} target="_blank" rel="noopener noreferrer">Open<span className="sr-only"> {row.label} (opens in a new tab)</span></a></Button>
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

/** The same section on its own, for a list row (FT-0363). The caller passes the current artist back after each change. */
export function StreamingProfilesDialog({ artist, onClose, onChanged }: {
  artist: ArtistIdentity
  onClose: () => void
  onChanged: (artist: ArtistIdentity, message: string) => void
}) {
  return (
    <Dialog open onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent size="form">
        <DialogHeader>
          <DialogTitle>Streaming profiles</DialogTitle>
          <DialogDescription>{artist.artist_name}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <StreamingProfiles artist={artist} isAdmin titled={false} onChanged={onChanged} />
        </DialogBody>
        <DialogFooter>
          <Button type="button" onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
