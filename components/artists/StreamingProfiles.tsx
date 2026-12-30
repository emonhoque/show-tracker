'use client'

// One "Streaming profiles" section (WS-G, FT-0349): Spotify, Apple Music and SoundCloud in one place, inside Edit Artist and, on its
// own, in Artist Management (FT-0363), so linked and unlinked platforms are managed the same way in both.
// Each service keeps its own saved-at-once behaviour (FT-0323, FT-0324); nothing here changes how a link is found, validated or
// saved. Choosing a service replaces what is in the surrounding dialog, so there is never a window on a window (DR-493). Spotify is open to any member as it was; Apple Music and SoundCloud are for whoever manages artists.

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { ArtistAppleMusicPanel } from '@/components/ArtistAppleMusicDialog'
import { ArtistSoundCloudPanel } from '@/components/ArtistSoundCloudDialog'
import { ArtistSpotifyPanel } from '@/components/ArtistSpotifyDialog'
import type { ServicePanelProps } from '@/components/artists/ServiceWindow'
import { STREAMING_PLATFORMS, type StreamingPlatform as Platform } from '@/components/artists/PlatformLinks'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { ArtistIdentity } from '@/lib/entities'
import '@/components/detail/detail.css'

export function StreamingProfiles({ artist, mayManage, disabled, spotifyName, titled = true, returnedFrom, onOpen }: {
  artist: ArtistIdentity
  mayManage: boolean
  disabled?: boolean
  /** The name Spotify gives the linked profile, when known. */
  spotifyName?: string | null
  /** false where the surrounding dialog already carries the title. */
  titled?: boolean
  /** The service just come back from: its button takes the keyboard again. */
  returnedFrom?: Platform | null
  /** The surrounding dialog shows that service's panel in place of what it holds. */
  onOpen: (platform: Platform) => void
}) {
  const root = useRef<HTMLFieldSetElement>(null)
  useEffect(() => {
    if (returnedFrom) root.current?.querySelector<HTMLButtonElement>(`button[data-platform="${returnedFrom}"]`)?.focus()
  }, [returnedFrom])

  // Spotify is open to every member; the other two are for administrators.
  const rows = STREAMING_PLATFORMS.filter((platform) => platform.id === 'spotify' || mayManage).map(({ id, label, icon, linked: isLinked, href }) => {
    const linked = isLinked(artist)
    const absent = !linked && Boolean(id === 'spotify' ? artist.spotify_absent : id === 'apple' ? artist.apple_music_absent : id === 'soundcloud' && artist.soundcloud_absent)
    return {
      id, label, icon, linked, href: href(artist),
      status: linked ? (id === 'spotify' && spotifyName) || 'Linked' : absent ? `Not on ${label}` : 'Not linked',
      action: linked || absent ? 'Change' : 'Link',
    }
  })

  return (
    <fieldset ref={root} className="streaming-profiles" data-testid="streaming-profiles">
      <legend className={titled ? 'streaming-profiles-title' : 'sr-only'}>Streaming profiles</legend>
      {titled && <p className="streaming-profiles-note">Link, change or remove this artist’s profiles. Each change is saved on its own, at once.</p>}
      <ul className="streaming-profiles-list">
        {rows.map((row) => (
          <li key={row.id} className="streaming-profiles-row">
            <span className="streaming-profiles-name">{row.icon}<span>{row.label}</span></span>
            <span className="streaming-profiles-status" data-linked={row.linked}>{row.status}</span>
            <span className="streaming-profiles-actions">
              {row.href && (
                <Button asChild variant="ghost" size="sm"><a href={row.href} target="_blank" rel="noopener noreferrer">Open<span className="sr-only"> {row.label} (opens in a new tab)</span></a></Button>
              )}
              <Button type="button" variant="outline" size="sm" data-platform={row.id} disabled={disabled} onClick={() => onOpen(row.id)}>
                {row.action}<span className="sr-only"> {row.label} profile</span>
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </fieldset>
  )
}

/** One service's panel, as the content of a dialog that is already open. */
export function StreamingServicePanel({ platform, mayManage, ...panel }: ServicePanelProps<ArtistIdentity, ArtistIdentity> & { platform: Platform; mayManage: boolean }) {
  return (
    <>
      {platform === 'spotify' && <ArtistSpotifyPanel key={panel.artist.id} {...panel} />}
      {platform === 'apple' && mayManage && <ArtistAppleMusicPanel key={panel.artist.id} {...panel} />}
      {platform === 'soundcloud' && mayManage && <ArtistSoundCloudPanel key={panel.artist.id} {...panel} />}
    </>
  )
}

/** The section on its own, for a list row (FT-0363). The caller passes the current artist back after each change. */
export function StreamingProfilesDialog({ artist, onClose, onChanged }: {
  artist: ArtistIdentity
  onClose: () => void
  onChanged: (artist: ArtistIdentity, message: string) => void
}) {
  const [step, setStep] = useState<Platform | null>(null)
  const [last, setLast] = useState<Platform | null>(null)
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onOpenChange={(next) => { if (!next && !busy) onClose() }}>
      <DialogContent size={step ? 'complex' : 'form'} busy={busy}>
        {step ? (
          <StreamingServicePanel platform={step} mayManage artist={artist} stepped onDone={onChanged} onClose={() => setStep(null)} onBusy={setBusy} />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Streaming profiles</DialogTitle>
              <DialogDescription>{artist.artist_name}</DialogDescription>
            </DialogHeader>
            <DialogBody>
              <StreamingProfiles artist={artist} mayManage titled={false} returnedFrom={last} onOpen={(platform) => { setLast(platform); setStep(platform) }} />
            </DialogBody>
            <DialogFooter>
              <Button type="button" onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
